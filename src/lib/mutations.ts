type Result = { ok: boolean; error?: string }
type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

// A resposta pode se perder depois do commit. A mesma operação e os mesmos
// dados conservam a chave até o servidor confirmar o sucesso, inclusive após reload.
export function createMutationRunner(storage: StorageLike, actorId: string) {
  let busy = false
  return async function run<T extends Result>(
    operation: string,
    payload: string,
    invoke: (key: string) => Promise<T>,
  ): Promise<T | { ok: false; error: string }> {
    if (busy) return { ok: false, error: 'Aguarde a conclusão da operação em andamento.' }
    busy = true
    try {
      const storageKey = `oxium:mutation:${actorId}:${operation}`
      const raw = storage.getItem(storageKey)
      let records: Array<{ payload: string; key: string }> = []
      try {
        const parsed = raw ? JSON.parse(raw) : []
        records = Array.isArray(parsed) ? parsed : [parsed]
        records = records.filter((record) => typeof record?.payload === 'string' && typeof record?.key === 'string')
      } catch { /* substituir registro inválido */ }
      const saved = records.find((record) => record.payload === payload)
      const key = saved?.key ?? crypto.randomUUID()
      if (!saved) records.push({ payload, key })
      storage.setItem(storageKey, JSON.stringify(records))
      const result = await invoke(key)
      if (result.ok) {
        const remaining = records.filter((record) => record.key !== key)
        if (remaining.length) storage.setItem(storageKey, JSON.stringify(remaining))
        else storage.removeItem(storageKey)
      }
      return result
    } catch {
      return { ok: false, error: 'Não foi possível confirmar o resultado. Tente novamente com os mesmos dados. Verifique se o armazenamento da sessão está habilitado.' }
    } finally {
      busy = false
    }
  }
}

export function formPayload(data: FormData): string {
  return JSON.stringify(Array.from(data.entries())
    .filter(([name]) => name !== 'idempotencyKey')
    .sort(([a], [b]) => a.localeCompare(b)))
}
