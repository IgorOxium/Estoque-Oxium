import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { getSupabaseAnonKey, getSupabaseUrl } from './env'

export async function createClient() {
  const cookieStore = await cookies()
  const url = getSupabaseUrl()
  const key = getSupabaseAnonKey()

  if (!url || !key) {
    throw new Error('Variáveis OXIUM_DB_URL/NEXT_PUBLIC_SUPABASE_URL e OXIUM_PUBLICDB_SUPABASE_ANON_KEY/NEXT_PUBLIC_SUPABASE_ANON_KEY são obrigatórias no servidor.')
  }

  return createServerClient(url, key, {
    cookies: {
      getAll() {
        return cookieStore.getAll()
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, options)
          )
        } catch {
          // Chamado em Server Component; Proxy cuida da renovação de sessão.
        }
      },
    },
  })
}
