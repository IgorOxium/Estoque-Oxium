'use client'

import { useActionState } from 'react'
import { loginAction } from '@/app/actions/auth'

export default function LoginPage() {
  const [state, formAction, pending] = useActionState(loginAction, null)

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-[#09090b]">
      <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-[#121216] p-8 shadow-2xl">
        <div className="text-center mb-8">
          <h1 className="text-3xl font-bold tracking-widest text-[#d4af37]">OXIUM</h1>
          <p className="text-sm text-zinc-400 mt-1">Sistema de Controle de Estoque</p>
        </div>

        <form action={formAction} className="space-y-5">
          <div>
            <label htmlFor="identifier" className="block text-sm font-medium text-zinc-200 mb-1.5">
              Usuário ou e-mail
            </label>
            <input
              id="identifier"
              name="identifier"
              type="text"
              autoCapitalize="none"
              autoCorrect="off"
              autoComplete="username"
              required
              placeholder="ex: marcus ou nexxus"
              className="w-full px-3.5 py-2.5 rounded-lg border text-sm"
            />
          </div>

          <div>
            <label htmlFor="password" className="block text-sm font-medium text-zinc-200 mb-1.5">
              Senha
            </label>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              placeholder="••••••••"
              className="w-full px-3.5 py-2.5 rounded-lg border text-sm"
            />
          </div>

          {state?.error && (
            <div className="p-3 rounded-lg bg-red-500/15 border border-red-500/40 text-red-200 text-sm">
              {state.error}
            </div>
          )}

          <button
            type="submit"
            disabled={pending}
            className="w-full py-2.5 px-4 rounded-lg bg-[#d4af37] hover:bg-[#e5c158] disabled:opacity-60 text-zinc-950 font-semibold text-sm transition cursor-pointer"
          >
            {pending ? 'Entrando...' : 'Entrar'}
          </button>
        </form>

        <p className="mt-6 text-xs text-center text-zinc-500">
          Acesso exclusivo para contas criadas pela administração OXIUM. Sem cadastro público.
        </p>
      </div>
    </div>
  )
}
