import { describe, it, expect, vi } from 'vitest'
import { createMutationRunner, formPayload } from '../src/lib/mutations'
import { isSkuCountComplete, locationCoverage } from '../src/lib/inventory-coverage'

function sessionStore() {
  const values = new Map<string, string>()
  return { getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) } }
}

describe('Reenvio de operações no navegador', () => {
  it('conserva a chave após perda de resposta, inclusive com um novo formulário após reload', async () => {
    const storage = sessionStore()
    const keys: string[] = []
    const first = createMutationRunner(storage, 'partner-a')
    await first('sale', 'same-data', async (key) => { keys.push(key); throw new Error('response lost') })
    const reloaded = createMutationRunner(storage, 'partner-a')
    await reloaded('sale', 'same-data', async (key) => { keys.push(key); return { ok: true } })
    expect(keys[1]).toBe(keys[0])
    await reloaded('sale', 'same-data', async (key) => { keys.push(key); return { ok: true } })
    expect(keys[2]).not.toBe(keys[0])
  })
  it('impede duplo clique enquanto a primeira gravação não terminou', async () => {
    const run = createMutationRunner(sessionStore(), 'partner-a')
    let finish!: (result: { ok: boolean }) => void
    const action = vi.fn(() => new Promise<{ ok: boolean }>((resolve) => { finish = resolve }))
    const first = run('sale', 'same-data', action)
    const duplicate = await run('sale', 'same-data', action)
    expect(duplicate.ok).toBe(false)
    expect(action).toHaveBeenCalledTimes(1)
    finish({ ok: true })
    await first
  })
  it('separa contas e cria outra chave quando os dados da tentativa mudam', async () => {
    const storage = sessionStore()
    const keys: string[] = []
    const fail = async (key: string) => { keys.push(key); return { ok: false } }
    await createMutationRunner(storage, 'a')('sale', 'data1', fail)
    await createMutationRunner(storage, 'b')('sale', 'data1', fail)
    await createMutationRunner(storage, 'a')('sale', 'data2', fail)
    expect(new Set(keys).size).toBe(3)
  })
  it('não perde a chave de uma tentativa incerta quando outro payload é enviado', async () => {
    const storage = sessionStore()
    const keys: string[] = []
    const run = createMutationRunner(storage, 'a')
    const fail = async (key: string) => { keys.push(key); return { ok: false } }
    await run('sale', 'original', fail)
    await run('sale', 'changed', fail)
    await run('sale', 'original', fail)
    expect(keys[2]).toBe(keys[0])
  })
  it('falha sem chamar a ação quando a chave não pode ser armazenada', async () => {
    const storage = sessionStore()
    storage.setItem = () => { throw new Error('storage unavailable') }
    const action = vi.fn(async () => ({ ok: true }))
    expect((await createMutationRunner(storage, 'a')('sale', 'data', action)).ok).toBe(false)
    expect(action).not.toHaveBeenCalled()
  })
  it('compara dados do formulário independentemente da ordem e da chave anterior', () => {
    const first = new FormData(); first.set('qty', '2'); first.set('lot', 'abc')
    const second = new FormData(); second.set('lot', 'abc'); second.set('qty', '2'); second.set('idempotencyKey', 'old')
    expect(formPayload(first)).toBe(formPayload(second))
  })
})

describe('Inventário confirmado por SKU e local', () => {
  it('mantém o local parcial quando apenas um dos SKUs foi contado', () => {
    const rows = [{ location_id: 'central', variant_id: 'nexus', status: 'approved' }]
    expect(locationCoverage(rows, 'central', ['nexus', 'frv'])).toEqual({ confirmed: 1, total: 2, complete: false })
    expect(isSkuCountComplete(rows, 'central', 'frv')).toBe(false)
  })
  it('reconhece zero explícito aprovado sem depender de saldo ou lote', () => {
    expect(isSkuCountComplete([{ location_id: 'a', variant_id: 'nexus', status: 'approved' }], 'a', 'nexus')).toBe(true)
  })
  it('mantém pendência de outro lote do mesmo SKU mesmo após aprovação parcial', () => {
    expect(isSkuCountComplete([
      { location_id: 'a', variant_id: 'nexus', status: 'approved' },
      { location_id: 'a', variant_id: 'nexus', status: 'pending_lot_regularization' },
    ], 'a', 'nexus')).toBe(false)
  })
})
