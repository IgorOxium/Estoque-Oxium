import { requireAdmin } from '@/lib/supabase/auth'
import { ProfilePanel } from '@/components/ProfilePanel'

export default async function AdminPerfilPage() {
  const ctx = await requireAdmin()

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
      locations={[]}
    />
  )
}
