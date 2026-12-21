'use server'

import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'

export interface LoginResult {
  error?: string
}

async function resolveEmailByIdentifier(identifier: string): Promise<string | null> {
  const normalized = identifier.trim().toLowerCase()
  if (!normalized) return null
  if (normalized.includes('@')) return normalized

  const admin = createAdminClient()

  // 1. Consulta direta na coluna profiles.username (quando migration 202612180001 estiver aplicada)
  const { data: profileRow, error: profErr } = await admin
    .from('profiles')
    .select('email, active')
    .eq('username', normalized)
    .maybeSingle()

  if (!profErr) {
    if (!profileRow || !profileRow.active) return null
    return profileRow.email
  }

  // 2. Fallback seguro via user_metadata.username (antes da migration de coluna)
  const { data: listed } = await admin.auth.admin.listUsers({ perPage: 1000 })
  const matched = listed?.users?.find(
    (u) => String(u.user_metadata?.username ?? '').trim().toLowerCase() === normalized
  )
  return matched?.email ?? null
}

export async function loginAction(
  _prevState: LoginResult | null,
  formData: FormData
): Promise<LoginResult> {
  const identifier = String(formData.get('identifier') ?? '').trim()
  const password = String(formData.get('password') ?? '')

  if (!identifier || !password) {
    return { error: 'Informe seu usuário e senha.' }
  }

  let email: string | null = null
  try {
    email = await resolveEmailByIdentifier(identifier)
  } catch (err) {
    console.error('[OXIUM loginAction] Erro ao localizar usuário:', err)
    return { error: 'Erro interno ao localizar usuário.' }
  }

  if (!email) {
    return { error: 'Usuário ou senha inválidos.' }
  }

  const supabase = await createClient()
  const { error } = await supabase.auth.signInWithPassword({
    email,
    password,
  })

  if (error) {
    return { error: 'Usuário ou senha inválidos.' }
  }

  redirect('/')
}

export async function logoutAction(): Promise<void> {
  const supabase = await createClient()
  await supabase.auth.signOut()
  redirect('/login')
}
