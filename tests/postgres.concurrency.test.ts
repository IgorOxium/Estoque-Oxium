import { beforeAll, afterAll, describe, it, expect } from 'vitest'
import EmbeddedPostgres from 'embedded-postgres'
import { Client } from 'pg'
import net from 'node:net'
import fs from 'node:fs/promises'
import path from 'node:path'
import { seedTestDb, asUser, ADMIN_ID, PARTNER_A_ID, type TestDatabase } from './helpers/db'

// Não aceita URL externa: cada execução cria seu próprio PostgreSQL no loopback.
describe('Concorrência real no PostgreSQL 15 local', () => {
  const root = path.resolve('.test-postgres')
  const clients = new Set<Client>()
  let dataDir: string
  let server: EmbeddedPostgres
  let admin: Client
  let config: { host: string; port: number; user: string; password: string; database: string }
  let central: string
  let pdv: string
  let variant: string
  let started = false

  const adapter = (client: Client): TestDatabase => ({
    exec: (sql) => client.query(sql),
    query: async <T,>(sql: string, args?: unknown[]) => ({ rows: (await client.query(sql, args)).rows as T[] }),
  })
  async function connect() {
    const client = new Client(config)
    await client.connect()
    clients.add(client)
    return client
  }
  async function freePort(): Promise<number> {
    return new Promise((resolve, reject) => {
      const socket = net.createServer()
      socket.on('error', reject)
      socket.listen(0, '127.0.0.1', () => {
        const address = socket.address() as net.AddressInfo
        socket.close(() => resolve(address.port))
      })
    })
  }
  const call = <T,>(client: Client, actor: string, sql: string, args: unknown[]) =>
    asUser(adapter(client), actor, () => adapter(client).query<T>(sql, args))

  beforeAll(async () => {
    await fs.mkdir(root, { recursive: true })
    dataDir = await fs.mkdtemp(path.join(root, 'run-'))
    config = { host: '127.0.0.1', port: await freePort(), user: 'postgres', password: crypto.randomUUID(), database: 'postgres' }
    server = new EmbeddedPostgres({ databaseDir: dataDir, port: config.port, user: config.user, password: config.password,
      persistent: true, initdbFlags: ['--encoding=UTF8', '--locale=C'],
      postgresFlags: ['-h', '127.0.0.1'], onLog: () => {}, onError: () => {},
    })
    await server.initialise()
    await server.start()
    started = true
    admin = await connect()
    await seedTestDb(adapter(admin))
    const locations = (await admin.query('SELECT id,code FROM locations')).rows
    central = locations.find((l) => l.code === 'CENTRAL').id
    pdv = locations.find((l) => l.code === 'PDV-PILOTO').id
    variant = (await admin.query("SELECT id FROM product_variants WHERE sku='OX-NEX'")).rows[0].id
  }, 60000)

  afterAll(async () => {
    await Promise.all(Array.from(clients, (client) => client.end()))
    if (started) await server.stop()
    // Remover exclusivamente o diretório temporário criado por esta execução.
    if (dataDir && path.dirname(path.resolve(dataDir)) === root && path.basename(dataDir).startsWith('run-')) {
      await fs.rm(dataDir, { recursive: true, force: true })
    }
  }, 30000)

  async function stockedLot(location: string, qty: number) {
    const lot = (await admin.query("INSERT INTO lots(variant_id,lot_code,expiration_date) VALUES($1,gen_random_uuid()::text,oxium_today()+180) RETURNING id", [variant])).rows[0].id
    const opening = (await call<{ id: string }>(admin, ADMIN_ID, 'SELECT rpc_upsert_opening_inventory($1,$2,$3,false,false,null,null,$4,null,null,$5) AS id', [location, variant, lot, qty, crypto.randomUUID()])).rows[0].id
    await call(admin, ADMIN_ID, 'SELECT rpc_approve_opening_inventory($1,$2)', [opening, crypto.randomUUID()])
    return lot
  }

  it('duas vendas disputando a última unidade geram uma única baixa', async () => {
    const lot = await stockedLot(pdv, 1)
    const a = await connect(), b = await connect()
    const results = await Promise.allSettled([a, b].map((client) => call(client, PARTNER_A_ID,
      'SELECT rpc_record_sale($1,$2,$3,1,null,null,$4)', [pdv, variant, lot, crypto.randomUUID()])))
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect((await admin.query('SELECT available_qty FROM inventory_balances WHERE location_id=$1 AND lot_id=$2', [pdv, lot])).rows[0].available_qty).toBe(0)
    expect((await admin.query("SELECT count(*)::int AS n FROM inventory_movements WHERE lot_id=$1 AND movement_type='sale'", [lot])).rows[0].n).toBe(1)
  })

  it('reenvios simultâneos da mesma chave retornam o mesmo resultado sem duplicar a venda', async () => {
    const lot = await stockedLot(pdv, 10)
    const a = await connect(), b = await connect(), gate = await connect()
    await gate.query('BEGIN')
    await gate.query('SELECT id FROM inventory_balances WHERE location_id=$1 AND lot_id=$2 FOR UPDATE', [pdv, lot])
    const key = crypto.randomUUID()
    const sql = 'SELECT rpc_record_sale($1,$2,$3,1,null,null,$4) AS result'
    const first = call<{ result: { movement_id: string } }>(a, PARTNER_A_ID, sql, [pdv, variant, lot, key])
    const retry = call<{ result: { movement_id: string } }>(b, PARTNER_A_ID, sql, [pdv, variant, lot, key])
    // Forçar a sobreposição: uma sessão espera o saldo e a outra a chave.
    try {
      const deadline = Date.now() + 5000
      let waiting = 0
      while (Date.now() < deadline) {
        waiting = (await admin.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE pid IN ($1,$2) AND wait_event_type='Lock'", [(a as Client & { processID: number }).processID, (b as Client & { processID: number }).processID])).rows[0].n
        if (waiting === 2) break
        await new Promise((resolve) => setTimeout(resolve, 40))
      }
      expect(waiting).toBe(2)
    } finally { await gate.query('ROLLBACK') }
    const [one, two] = await Promise.all([first, retry])
    expect(two.rows).toEqual(one.rows)
    expect((await admin.query('SELECT available_qty FROM inventory_balances WHERE location_id=$1 AND lot_id=$2', [pdv, lot])).rows[0].available_qty).toBe(9)
  })

  it('duas confirmações simultâneas não consomem duas vezes a pendência da remessa', async () => {
    const lot = await stockedLot(central, 5)
    const transfer = (await call<{ result: { transfer_id: string } }>(admin, ADMIN_ID, `SELECT rpc_propose_transfer('central_to_pdv',$1,$2,null,null,$3::jsonb,true,null,$4) AS result`, [central, pdv, JSON.stringify([{ lot_id: lot, qty: 1 }]), crypto.randomUUID()])).rows[0].result.transfer_id
    await call(admin, PARTNER_A_ID, 'SELECT rpc_decide_transfer($1,true,null,$2)', [transfer, crypto.randomUUID()])
    await call(admin, ADMIN_ID, 'SELECT rpc_dispatch_transfer($1,$2)', [transfer, crypto.randomUUID()])
    const line = (await admin.query('SELECT id FROM transfer_lines WHERE transfer_id=$1', [transfer])).rows[0].id
    const a = await connect(), b = await connect()
    const results = await Promise.allSettled([a, b].map((client) => call(client, PARTNER_A_ID,
      'SELECT rpc_receive_transfer($1,$2::jsonb,false,$3)', [transfer, JSON.stringify([{ transfer_line_id: line, qty: 1 }]), crypto.randomUUID()])))
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const row = (await admin.query('SELECT dispatched_qty,received_qty FROM transfer_lines WHERE id=$1', [line])).rows[0]
    expect(row).toEqual({ dispatched_qty: 1, received_qty: 1 })
    expect((await admin.query('SELECT available_qty FROM inventory_balances WHERE location_id=$1 AND lot_id=$2', [pdv, lot])).rows[0].available_qty).toBe(1)
  })
})
