import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'

export default async function SemAcessoPage() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) redirect('/login')

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-[#09090b]">
      <div className="max-w-md w-full rounded-2xl border border-zinc-800 bg-[#121216] p-8 text-center space-y-4">
        <span className="inline-block px-3 py-1 rounded-full text-xs font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/40">
          Acesso operacional pendente
        </span>
        <h1 className="text-xl font-bold text-zinc-100">Usuário sem vínculo ativo</h1>
        <p className="text-sm text-zinc-400">
          Sua conta ({user.email}) está autenticada, mas não possui perfil ativo ou vínculo ativo com um PDV.
          Solicite à administração OXIUM a ativação do seu vínculo.
        </p>
        <div className="pt-2">
          <Link
            href="/login"
            className="inline-block px-4 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-sm font-medium text-zinc-200"
          >
            Voltar ao login
          </Link>
        </div>
      </div>
    </div>
  )
}
