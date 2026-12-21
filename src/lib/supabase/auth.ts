import { cache } from 'react'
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

export interface SessionContext {
  userId: string
  profile: UserProfile
  isAdmin: boolean
  hasActiveAccess: boolean
}

export interface AuthContext extends SessionContext {
  locations: UserLocation[]
}

interface InternalSessionContext extends SessionContext {
  linkedPdvLocations: UserLocation[]
}

const loadSessionContext = cache(async (): Promise<InternalSessionContext | null> => {
  const supabase = await createClient()
  const { data: claimsData, error: claimsError } = await supabase.auth.getClaims()
  const userId = claimsData?.claims?.sub

  if (claimsError || !userId) return null

  const { data: profileRow } = await supabase
    .from('profiles')
    .select(
      'id, email, username, full_name, role, active, must_change_password, password_updated_at, user_locations(active, locations(id, code, name, type, city, active))'
    )
    .eq('id', userId)
    .single()

  if (!profileRow) return null

  const rawLinks = (profileRow as unknown as {
    user_locations?: Array<{ active: boolean; locations: UserLocation | UserLocation[] | null }> | null
  }).user_locations

  const linkedPdvLocations: UserLocation[] = (rawLinks ?? [])
    .filter((link) => link.active)
    .map((link) => (Array.isArray(link.locations) ? link.locations[0] ?? null : link.locations))
    .filter((loc): loc is UserLocation => Boolean(loc && loc.active && loc.type === 'pdv'))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))

  const typedProfile: UserProfile = {
    id: profileRow.id,
    email: profileRow.email,
    username: profileRow.username ?? null,
    full_name: profileRow.full_name,
    role: profileRow.role as 'admin' | 'pdv',
    active: profileRow.active,
    must_change_password: Boolean(profileRow.must_change_password),
    password_updated_at: profileRow.password_updated_at ?? null,
  }

  const isAdmin = typedProfile.active && typedProfile.role === 'admin'
  const hasActiveAccess = typedProfile.active && (isAdmin || linkedPdvLocations.length > 0)

  return {
    userId,
    profile: typedProfile,
    isAdmin,
    hasActiveAccess,
    linkedPdvLocations,
  }
})

const loadAuthContext = cache(async (): Promise<AuthContext | null> => {
  const session = await loadSessionContext()
  if (!session) return null

  let locations: UserLocation[] = session.linkedPdvLocations
  if (session.isAdmin) {
    const supabase = await createClient()
    const { data: allLocs } = await supabase
      .from('locations')
      .select('id, code, name, type, city, active')
      .order('type', { ascending: true })
      .order('name', { ascending: true })
    locations = (allLocs ?? []) as UserLocation[]
  }

  return {
    userId: session.userId,
    profile: session.profile,
    locations,
    isAdmin: session.isAdmin,
    hasActiveAccess: session.hasActiveAccess,
  }
})

export async function getSessionContext(): Promise<SessionContext | null> {
  const session = await loadSessionContext()
  if (!session) return null
  return {
    userId: session.userId,
    profile: session.profile,
    isAdmin: session.isAdmin,
    hasActiveAccess: session.hasActiveAccess,
  }
}

export async function requireSession(): Promise<SessionContext> {
  const ctx = await getSessionContext()
  if (!ctx) redirect('/login')
  if (!ctx.hasActiveAccess) redirect('/sem-acesso')
  return ctx
}

export async function requireAdminSession(): Promise<SessionContext> {
  const ctx = await requireSession()
  if (!ctx.isAdmin) redirect('/pdv')
  return ctx
}

export async function getAuthContext(): Promise<AuthContext | null> {
  return loadAuthContext()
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
