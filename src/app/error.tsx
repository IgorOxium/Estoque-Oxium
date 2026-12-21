'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useTransition } from 'react'

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()

  function handleRetry() {
    startTransition(() => {
      router.refresh()
      reset()
    })
  }

  return (
    <div className="min-h-screen flex-1 w-full flex items-center justify-center p-6 bg-[#09090b]">
      <div className="max-w-md w-full rounded-2xl border border-zinc-800 bg-[#121216] p-8 text-center space-y-5 shadow-2xl">
        <div className="space-y-2">
          <span className="inline-block px-3 py-1 rounded-full text-xs font-semibold bg-red-500/15 text-red-300 border border-red-500/40">
            Falha ao carregar
          </span>
          <h1 className="text-xl font-bold text-zinc-100">Não foi possível carregar os dados</h1>
          <p className="text-sm text-zinc-400">
            Confira sua conexão e tente novamente. Se o problema continuar, contate a administração OXIUM.
          </p>
          {error?.digest && (
            <p className="text-[11px] font-mono text-zinc-500">Código: {error.digest}</p>
          )}
        </div>

        <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-1">
          <button
            type="button"
            onClick={handleRetry}
            disabled={isPending}
            className="w-full sm:w-auto px-5 py-2.5 rounded-lg bg-[#d4af37] hover:bg-[#e5c158] disabled:opacity-60 text-zinc-950 font-semibold text-sm transition cursor-pointer"
          >
            {isPending ? 'Tentando novamente...' : 'Tentar novamente'}
          </button>
          <Link
            href="/login"
            className="w-full sm:w-auto px-5 py-2.5 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-zinc-200 text-sm font-medium transition"
          >
            Ir para o login
          </Link>
        </div>
      </div>
    </div>
  )
}
