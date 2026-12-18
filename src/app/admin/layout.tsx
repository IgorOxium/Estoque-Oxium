import { requireAdmin } from '@/lib/supabase/auth'
import { AppShell } from '@/components/AppShell'

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireAdmin()

  return (
    <AppShell
      userName={ctx.profile.full_name}
      roleLabel="Administração OXIUM"
      mode="admin"
      mustChangePassword={Boolean(ctx.profile.must_change_password)}
    >
      {children}
    </AppShell>
  )
}
