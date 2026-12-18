'use client'

import { useRef, useState } from 'react'
import { createMutationRunner, formPayload } from './mutations'

export function useMutation(actorId: string) {
  const runner = useRef<ReturnType<typeof createMutationRunner> | null>(null)
  const [pending, setPending] = useState(false)

  async function run<T extends { ok: boolean; error?: string }>(
    operation: string, payload: unknown, action: (key: string) => Promise<T>,
  ) {
    try {
      runner.current ??= createMutationRunner(window.sessionStorage, actorId)
      return await runner.current(operation, JSON.stringify(payload), async (key) => {
        setPending(true)
        try { return await action(key) } finally { setPending(false) }
      })
    } catch {
      return { ok: false as const, error: 'Habilite o armazenamento da sessão para registrar a operação com segurança.' }
    }
  }

  function runForm<T extends { ok: boolean; error?: string }>(
    operation: string, data: FormData, action: (data: FormData) => Promise<T>,
  ) {
    return run(operation, formPayload(data), (key) => {
      data.set('idempotencyKey', key)
      return action(data)
    })
  }

  return { pending, run, runForm }
}
