import { assertQueriesSucceeded } from '@/lib/query-errors'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { requireAdmin } from '@/lib/supabase/auth'
import { UsuariosClient } from './UsuariosClient'

export default async function UsuariosPage() {
  await requireAdmin()
  const supabase = await createClient()
  const admin = createAdminClient()

  const queryResults = await Promise.all([
    supabase.from('profiles').select('*').order('created_at', { ascending: false }),
    supabase.from('locations').select('id, code, name, type').eq('active', true).eq('type', 'pdv').order('name'),
    supabase
      .from('user_locations')
      .select('id, user_id, location_id, active, locations(code, name)'),
  ])
  assertQueriesSucceeded(queryResults)
  const [{ data: profiles }, { data: locations }, { data: links }] = queryResults

  const { data: authUsersData } = await admin.auth.admin.listUsers({ perPage: 1000 })
  const authMap = new Map((authUsersData?.users ?? []).map((u) => [u.id, u]))

  const enrichedProfiles = (profiles ?? []).map((p) => {
    const authUser = authMap.get(p.id)
    return {
      ...p,
      username: p.username ?? (authUser?.user_metadata?.username as string | undefined) ?? null,
      must_change_password:
        typeof p.must_change_password === 'boolean'
          ? p.must_change_password
          : Boolean(authUser?.user_metadata?.must_change_password),
      password_updated_at: p.password_updated_at ?? null,
    }
  })

  const enrichedLinks = (links ?? []).map((l) => ({
    ...l,
    locations: (Array.isArray(l.locations) ? l.locations[0] : l.locations) as { code: string; name: string } | null,
  }))

  return (
    <UsuariosClient
      profiles={enrichedProfiles}
      pdvs={locations ?? []}
      links={enrichedLinks}
    />
  )
}
