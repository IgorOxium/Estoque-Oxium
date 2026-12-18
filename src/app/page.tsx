import { redirect } from 'next/navigation'
import { getAuthContext } from '@/lib/supabase/auth'

export default async function HomePage() {
  const ctx = await getAuthContext()

  if (!ctx) redirect('/login')
  if (!ctx.hasActiveAccess) redirect('/sem-acesso')
  if (ctx.isAdmin) redirect('/admin')
  redirect('/pdv')
}
