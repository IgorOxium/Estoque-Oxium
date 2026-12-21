// Helpers server-side para ler variáveis do Supabase e da aplicação.
// Aceita tanto os nomes OXIUM_* (compatível com Sensitive Env Vars na Vercel)
// quanto os nomes padrão NEXT_PUBLIC_* / SUPABASE_SERVICE_ROLE_KEY.

export function getSupabaseUrl(): string | undefined {
  return process.env.OXIUM_DB_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
}

export function getSupabaseAnonKey(): string | undefined {
  return process.env.OXIUM_PUBLICDB_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
}

export function getSupabaseServiceRoleKey(): string | undefined {
  return process.env.OXIUM_DB_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY
}

export function getAppUrl(): string {
  return process.env.OXIUM_APP_URL || process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'
}
