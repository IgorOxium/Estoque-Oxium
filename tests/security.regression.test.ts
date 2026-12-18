import { beforeAll, afterAll, describe, it, expect } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createTestDb, asUser, ADMIN_ID, PARTNER_A_ID, PARTNER_B_ID, UNLINKED_ID } from './helpers/db'

describe('Regressões de segurança e consistência', () => {
  let db: PGlite
  let central: string
  let pdvA: string
  let pdvB: string
  let variant: string
  let otherLot: string
  const call = <T = Record<string, unknown>>(actor: string, sql: string, args: unknown[] = []) =>
    asUser(db, actor, () => db.query<T>(sql, args))

  beforeAll(async () => {
    db = await createTestDb()
    const locations = (await db.query<{ id: string; code: string }>('SELECT id,code FROM locations')).rows
    central = locations.find((l) => l.code === 'CENTRAL')!.id
    pdvA = locations.find((l) => l.code === 'PDV-PILOTO')!.id
    pdvB = locations.find((l) => l.code === 'PDV-TESTE-B')!.id
    variant = (await db.query<{ id: string }>("SELECT id FROM product_variants WHERE sku='OX-NEX'")).rows[0].id
    otherLot = (await db.query<{ id: string }>("SELECT id FROM lots WHERE lot_code='LOTE-FRV-01'")).rows[0].id
  })
  afterAll(async () => { await db?.close() })

  async function stockedLot(location: string, qty = 10) {
    const lot = (await db.query<{ id: string }>("INSERT INTO lots(variant_id,lot_code,expiration_date) VALUES($1,gen_random_uuid()::text,oxium_today()+180) RETURNING id", [variant])).rows[0].id
    const opening = (await call<{ id: string }>(ADMIN_ID, "SELECT rpc_upsert_opening_inventory($1,$2,$3,false,false,null,null,$4,'regression',null,$5) AS id", [location, variant, lot, qty, crypto.randomUUID()])).rows[0].id
    await call(ADMIN_ID, 'SELECT rpc_approve_opening_inventory($1,$2)', [opening, crypto.randomUUID()])
    return lot
  }
  async function propose(from: string, to: string, lot: string, qty: number, reverse = false) {
    const result = await call<{ r: { transfer_id: string } }>(ADMIN_ID,
      'SELECT rpc_propose_transfer($1,$2,$3,null,null,$4::jsonb,true,null,$5) AS r',
      [reverse ? 'pdv_to_central' : 'central_to_pdv', from, to, JSON.stringify([{ lot_id: lot, qty }]), crypto.randomUUID()])
    const id = result.rows[0].r.transfer_id
    if (!reverse) await call(PARTNER_A_ID, 'SELECT rpc_decide_transfer($1,true,null,$2)', [id, crypto.randomUUID()])
    await call(reverse ? PARTNER_A_ID : ADMIN_ID, 'SELECT rpc_dispatch_transfer($1,$2)', [id, crypto.randomUUID()])
    const line = (await db.query<{ id: string }>('SELECT id FROM transfer_lines WHERE transfer_id=$1', [id])).rows[0].id
    return { id, line }
  }

  it('nega funções internas ao anônimo, parceiro, administrador e usuário sem vínculo', async () => {
    const acl = await db.query<{ allowed: boolean }>("SELECT has_function_privilege('anon',oid,'EXECUTE') OR has_function_privilege('authenticated',oid,'EXECUTE') AS allowed FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname LIKE 'internal_%'")
    expect(acl.rows.length).toBeGreaterThan(0)
    expect(acl.rows.every((r) => !r.allowed)).toBe(true)
    const lot = await stockedLot(central)
    const before = (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM inventory_movements')).rows[0].n
    for (const actor of [ADMIN_ID, PARTNER_A_ID, UNLINKED_ID]) {
      await expect(call(actor, 'SELECT internal_apply_balance_delta($1,$2,$3,7,0)', [central, variant, lot])).rejects.toThrow(/permission denied/)
      await expect(call(actor, "SELECT internal_save_idempotency('fake','sale',$1,'{}','{}')", [actor])).rejects.toThrow(/permission denied/)
    }
    expect((await db.query<{ n: number }>('SELECT count(*)::int AS n FROM inventory_movements')).rows[0].n).toBe(before)
  })

  it('não permite alterar abertura de outro PDV usando um local autorizado como parâmetro', async () => {
    const row = await call<{ id: string }>(PARTNER_B_ID, 'SELECT rpc_upsert_opening_inventory($1,$2,null,true,false,null,null,5,null,null,$3) AS id', [pdvB, variant, crypto.randomUUID()])
    await expect(call(PARTNER_A_ID, 'SELECT rpc_upsert_opening_inventory($1,$2,null,true,false,null,null,99,null,$3,$4)', [pdvA, variant, row.rows[0].id, crypto.randomUUID()])).rejects.toThrow(/permissão/)
    expect((await db.query<{ counted_qty: number }>('SELECT counted_qty FROM opening_inventories WHERE id=$1', [row.rows[0].id])).rows[0].counted_qty).toBe(5)
    await call(PARTNER_B_ID, 'SELECT rpc_upsert_opening_inventory($1,$2,null,true,false,null,null,6,null,$3,$4)', [pdvB, variant, row.rows[0].id, crypto.randomUUID()])
    expect((await db.query<{ counted_qty: number }>('SELECT counted_qty FROM opening_inventories WHERE id=$1', [row.rows[0].id])).rows[0].counted_qty).toBe(6)
  })

  it('rejeita lote de outro SKU na abertura, regularização, contagem e no próprio saldo', async () => {
    await expect(call(ADMIN_ID, 'SELECT rpc_upsert_opening_inventory($1,$2,$3,false,false,null,null,3,null,null,$4)', [pdvA, variant, otherLot, crypto.randomUUID()])).rejects.toThrow(/SKU/)
    const pending = (await call<{ id: string }>(ADMIN_ID, 'SELECT rpc_upsert_opening_inventory($1,$2,null,true,false,null,null,3,null,null,$3) AS id', [pdvA, variant, crypto.randomUUID()])).rows[0].id
    await expect(call(ADMIN_ID, 'SELECT rpc_regularize_opening_lot($1,$2,false,null,$3)', [pending, otherLot, crypto.randomUUID()])).rejects.toThrow(/SKU/)
    await expect(call(PARTNER_A_ID, "SELECT rpc_submit_inventory_count($1,$2,$3,3,0,'none',false,null,$4)", [pdvA, variant, otherLot, crypto.randomUUID()])).rejects.toThrow(/SKU/)
    await expect(db.query('INSERT INTO inventory_balances(location_id,variant_id,lot_id) VALUES($1,$2,$3)', [pdvA, variant, otherLot])).rejects.toThrow(/foreign key/)
  })

  it('bloqueia compensação de despacho sem alterar os 80 físicos + 20 em trânsito', async () => {
    const lot = await stockedLot(central, 100)
    const transfer = await propose(central, pdvA, lot, 20)
    const movement = (await db.query<{ id: string }>("SELECT id FROM inventory_movements WHERE transfer_id=$1 AND movement_type='transfer_dispatch'", [transfer.id])).rows[0].id
    await expect(call(ADMIN_ID, "SELECT rpc_create_compensating_adjustment($1,'correction',$2)", [movement, crypto.randomUUID()])).rejects.toThrow(/remessa/)
    expect((await db.query<{ available_qty: number }>('SELECT available_qty FROM inventory_balances WHERE location_id=$1 AND lot_id=$2', [central, lot])).rows[0].available_qty).toBe(80)
    expect((await db.query<{ pending: number }>('SELECT dispatched_qty-received_qty-returned_qty-written_off_qty AS pending FROM transfer_lines WHERE id=$1', [transfer.line])).rows[0].pending).toBe(20)
  })

  it('compensa uma venda uma única vez e conserva a resposta do reenvio', async () => {
    const lot = await stockedLot(pdvA, 10)
    const sale = (await call<{ r: { movement_id: string } }>(PARTNER_A_ID, 'SELECT rpc_record_sale($1,$2,$3,1,null,null,$4) AS r', [pdvA, variant, lot, crypto.randomUUID()])).rows[0].r
    const key = crypto.randomUUID()
    const first = await call(ADMIN_ID, "SELECT rpc_create_compensating_adjustment($1,'correction',$2) AS r", [sale.movement_id, key])
    const retry = await call(ADMIN_ID, "SELECT rpc_create_compensating_adjustment($1,'correction',$2) AS r", [sale.movement_id, key])
    expect(retry.rows).toEqual(first.rows)
    await expect(call(ADMIN_ID, "SELECT rpc_create_compensating_adjustment($1,'again',$2)", [sale.movement_id, crypto.randomUUID()])).rejects.toThrow(/compensada/)
    expect((await db.query<{ available_qty: number }>('SELECT available_qty FROM inventory_balances WHERE location_id=$1 AND lot_id=$2', [pdvA, lot])).rows[0].available_qty).toBe(10)
  })

  it('recupera venda após perda de resposta e rejeita chave com observações diferentes', async () => {
    const lot = await stockedLot(pdvA)
    const key = crypto.randomUUID()
    const args = [pdvA, variant, lot, key]
    const first = await call(PARTNER_A_ID, "SELECT rpc_record_sale($1,$2,$3,2,'ORDER','same',$4) AS r", args)
    expect((await call(PARTNER_A_ID, "SELECT rpc_record_sale($1,$2,$3,2,'ORDER','same',$4) AS r", args)).rows).toEqual(first.rows)
    await expect(call(PARTNER_A_ID, "SELECT rpc_record_sale($1,$2,$3,2,'ORDER','different',$4)", args)).rejects.toThrow(/dados diferentes/)
    expect((await db.query<{ available_qty: number }>('SELECT available_qty FROM inventory_balances WHERE location_id=$1 AND lot_id=$2', [pdvA, lot])).rows[0].available_qty).toBe(8)
  })

  it('torna a criação de propostas idempotente e exige novo aceite após revisão', async () => {
    const lot = await stockedLot(central)
    const key = crypto.randomUUID()
    const args = [central, pdvA, JSON.stringify([{ lot_id: lot, qty: 2 }]), key]
    const sql = `SELECT rpc_propose_transfer('central_to_pdv',$1,$2,null,null,$3::jsonb,true,null,$4) AS r`
    const first = await call<{ r: { transfer_id: string } }>(ADMIN_ID, sql, args)
    expect((await call(ADMIN_ID, sql, args)).rows).toEqual(first.rows)
    const id = first.rows[0].r.transfer_id
    await call(PARTNER_A_ID, 'SELECT rpc_decide_transfer($1,true,null,$2)', [id, crypto.randomUUID()])
    await call(ADMIN_ID, `SELECT rpc_propose_transfer('central_to_pdv',$1,$2,null,null,$3::jsonb,true,$4,$5)`, [central, pdvA, JSON.stringify([{ lot_id: lot, qty: 3 }]), id, crypto.randomUUID()])
    await expect(call(ADMIN_ID, 'SELECT rpc_dispatch_transfer($1,$2)', [id, crypto.randomUUID()])).rejects.toThrow(/aprovada/)
    expect((await db.query<{ version: number; status: string }>('SELECT version,status FROM transfers WHERE id=$1', [id])).rows[0]).toEqual({ version: 2, status: 'awaiting_acceptance' })
  })

  it('exige recontagem quando o saldo muda e volta ao valor anterior', async () => {
    const lot = await stockedLot(pdvA)
    const count = (await call<{ id: string }>(PARTNER_A_ID, "SELECT rpc_submit_inventory_count($1,$2,$3,9,0,'none',false,null,$4) AS id", [pdvA, variant, lot, crypto.randomUUID()])).rows[0].id
    const sale = (await call<{ r: { movement_id: string } }>(PARTNER_A_ID, 'SELECT rpc_record_sale($1,$2,$3,1,null,null,$4) AS r', [pdvA, variant, lot, crypto.randomUUID()])).rows[0].r.movement_id
    await call(ADMIN_ID, "SELECT rpc_create_compensating_adjustment($1,'correction',$2)", [sale, crypto.randomUUID()])
    const result = await call<{ r: { status: string } }>(ADMIN_ID, 'SELECT rpc_approve_inventory_count($1,$2) AS r', [count, crypto.randomUUID()])
    expect(result.rows[0].r.status).toBe('recount_required')
  })

  it('recebe remessa reversa vencida em várias etapas como bloqueada', async () => {
    const lot = await stockedLot(pdvA, 5)
    const t = await propose(pdvA, central, lot, 3, true)
    await db.query('UPDATE lots SET expiration_date=oxium_today()-1 WHERE id=$1', [lot])
    const items = JSON.stringify([{ transfer_line_id: t.line, qty: 1 }])
    await expect(call(ADMIN_ID, 'SELECT rpc_receive_transfer($1,$2::jsonb,false,$3)', [t.id, items, crypto.randomUUID()])).rejects.toThrow(/venceu/)
    await call(ADMIN_ID, 'SELECT rpc_receive_transfer($1,$2::jsonb,true,$3)', [t.id, items, crypto.randomUUID()])
    expect((await db.query<{ status: string }>('SELECT status FROM transfers WHERE id=$1', [t.id])).rows[0].status).toBe('partial_receipt')
    await call(ADMIN_ID, 'SELECT rpc_receive_transfer($1,$2::jsonb,true,$3)', [t.id, JSON.stringify([{ transfer_line_id: t.line, qty: 2 }]), crypto.randomUUID()])
    expect((await db.query<{ available_qty: number; blocked_qty: number }>('SELECT available_qty,blocked_qty FROM inventory_balances WHERE location_id=$1 AND lot_id=$2', [central, lot])).rows[0]).toEqual({ available_qty: 0, blocked_qty: 3 })
  })
  it('bloqueia desativação com saldo também em UPDATE direto pela API', async () => {
    await stockedLot(central, 1)
    await expect(call(ADMIN_ID, 'UPDATE locations SET active=false WHERE id=$1', [central])).rejects.toThrow(/saldo/)
    await expect(call(ADMIN_ID, 'UPDATE product_variants SET active=false WHERE id=$1', [variant])).rejects.toThrow(/saldo/)
  })

  it('preserva para a administração a leitura das baixas de trânsito sem local físico', async () => {
    const lot = await stockedLot(central, 3)
    const t = await propose(central, pdvA, lot, 2)
    await call(ADMIN_ID, "SELECT rpc_regularize_transit($1,$2,'loss_writeoff',2,false,'perda confirmada',$3)", [t.id, t.line, crypto.randomUUID()])
    const sql = "SELECT id FROM inventory_movements WHERE transfer_id=$1 AND movement_type='transfer_loss'"
    expect((await call(ADMIN_ID, sql, [t.id])).rows).toHaveLength(1)
    expect((await call(PARTNER_A_ID, sql, [t.id])).rows).toHaveLength(0)
  })

  it('administrador vinculado a PDV continua impedido de confirmar em nome do parceiro', async () => {
    const lot = await stockedLot(central, 3)
    const t = await propose(central, pdvA, lot, 2)
    await db.query('INSERT INTO user_locations(user_id,location_id) VALUES($1,$2)', [ADMIN_ID, pdvA])
    await expect(call(ADMIN_ID, 'SELECT rpc_receive_transfer($1,$2::jsonb,false,$3)', [t.id, JSON.stringify([{ transfer_line_id: t.line, qty: 1 }]), crypto.randomUUID()])).rejects.toThrow(/responsável/)
  })

})
