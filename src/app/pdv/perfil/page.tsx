import { createClient } from '@/lib/supabase/server'
import { requireAuth } from '@/lib/supabase/auth'
import { ProfilePanel, type ProfilePdvLocation } from '@/components/ProfilePanel'

export default async function PdvPerfilPage() {
  const ctx = await requireAuth()
  const supabase = await createClient()
  const locIds = ctx.locations.map((l) => l.id)

  let pdvLocations: ProfilePdvLocation[] = []
  if (locIds.length > 0) {
    const { data } = await supabase
      .from('locations')
      .select('*')
      .in('id', locIds)
      .order('name')
    pdvLocations = (data ?? []) as ProfilePdvLocation[]
  }

  return (
    <ProfilePanel
      profile={{
        id: ctx.profile.id,
        full_name: ctx.profile.full_name,
        email: ctx.profile.email,
        username: ctx.profile.username,
        role: ctx.profile.role,
        must_change_password: ctx.profile.must_change_password,
      }}
      locations={pdvLocations}
    />
  )
}
