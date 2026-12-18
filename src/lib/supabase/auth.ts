import { createClient } from './server'
import { redirect } from 'next/navigation'

export interface UserLocation {
  id: string
  code: string
  name: string
  type: 'central' | 'pdv'
  city: string | null
  active: boolean
}

export interface UserProfile {
  id: string
  email: string
  username?: string | null
  full_name: string
  role: 'admin' | 'pdv'
  active: boolean
  must_change_password?: boolean
  password_updated_at?: string | null
}

export interface AuthContext {
  userId: string
  profile: UserProfile
  locations: UserLocation[]
  isAdmin: boolean
  hasActiveAccess: boolean
}

export async function getAuthContext(): Promise<AuthContext | null> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) return null

  const { data: profile } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', user.id)
    .single()

  if (!profile) return null

  const normalizedProfile: UserProfile = {
    id: profile.id,
    email: profile.email,
    username: profile.username ?? (user.user_metadata?.username as string | undefined) ?? null,
    full_name: profile.full_name,
    role: profile.role,
    active: profile.active,
    must_change_password:
      typeof profile.must_change_password === 'boolean'
        ? profile.must_change_password
        : Boolean(user.user_metadata?.must_change_password),
    password_updated_at: profile.password_updated_at ?? null,
  }

  const isAdmin = profile.active && profile.role === 'admin'

  let locations: UserLocation[] = []
  if (isAdmin) {
    const { data: allLocs } = await supabase
      .from('locations')
      .select('id, code, name, type, city, active')
      .order('type', { ascending: true })
      .order('name', { ascending: true })
    locations = (allLocs ?? []) as UserLocation[]
  } else if (profile.active) {
    const { data: links } = await supabase
      .from('user_locations')
      .select('active, locations(id, code, name, type, city, active)')
      .eq('user_id', user.id)
      .eq('active', true)

    locations = (links ?? [])
      .map((row) => (row as unknown as { locations: UserLocation | null }).locations)
      .filter((loc): loc is UserLocation => Boolean(loc && loc.active))
  }

  const hasActiveAccess = profile.active && (isAdmin || locations.length > 0)

  return {
    userId: user.id,
    profile: normalizedProfile,
    locations,
    isAdmin,
    hasActiveAccess,
  }
}

export async function requireAuth(): Promise<AuthContext> {
  const ctx = await getAuthContext()
  if (!ctx) redirect('/login')
  if (!ctx.hasActiveAccess) redirect('/sem-acesso')
  return ctx
}

export async function requireAdmin(): Promise<AuthContext> {
  const ctx = await requireAuth()
  if (!ctx.isAdmin) redirect('/pdv')
  return ctx
}
