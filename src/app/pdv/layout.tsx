import { requireAuth } from '@/lib/supabase/auth'
import { AppShell } from '@/components/AppShell'
import { redirect } from 'next/navigation'

export default async function PdvLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireAuth()
  if (ctx.isAdmin) redirect('/admin')

  const pdvNames = ctx.locations.map((l) => l.name).join(', ') || 'Sem vínculo'

  return (
    <AppShell
      userName={ctx.profile.full_name}
      roleLabel={pdvNames}
      mode="pdv"
      mustChangePassword={Boolean(ctx.profile.must_change_password)}
    >
      {children}
    </AppShell>
  )
}
