import { assertQueriesSucceeded } from '@/lib/query-errors'
import { createClient } from '@/lib/supabase/server'
import { requireAdmin } from '@/lib/supabase/auth'
import { UsuariosClient } from './UsuariosClient'

export default async function UsuariosPage() {
  const ctx = await requireAdmin()
  const supabase = await createClient()

  const locations = ctx.locations
    .filter((l) => l.active && l.type === 'pdv')
    .map(({ id, code, name }) => ({ id, code, name }))

  const queryResults = await Promise.all([
    supabase
      .from('profiles')
      .select('id, email, username, full_name, role, active, must_change_password, password_updated_at')
      .order('created_at', { ascending: false }),
    supabase
      .from('user_locations')
      .select('id, user_id, location_id, active, locations(code, name)'),
  ])
  assertQueriesSucceeded(queryResults)
  const [{ data: profiles }, { data: links }] = queryResults

  const norm = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? v[0] ?? null : v)

  const mergedProfiles = (profiles ?? []).map((p) => ({
    ...p,
    username: p.username ?? null,
    must_change_password: Boolean(p.must_change_password),
    password_updated_at: p.password_updated_at ?? null,
  }))

  return (
    <UsuariosClient
      profiles={mergedProfiles}
      pdvs={locations}
      links={(links ?? []).map((l) => ({ ...l, locations: norm(l.locations) }))}
    />
  )
}
