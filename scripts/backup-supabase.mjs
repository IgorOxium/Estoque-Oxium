import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createClient } from '@supabase/supabase-js'

// Reexecuta com --use-system-ca no Windows quando suportado e ainda não habilitado
if (
  process.allowedNodeEnvironmentFlags.has('--use-system-ca') &&
  !process.execArgv.includes('--use-system-ca') &&
  !(process.env.NODE_OPTIONS ?? '').includes('--use-system-ca')
) {
  const res = spawnSync(process.execPath, ['--use-system-ca', ...process.argv.slice(1)], {
    stdio: 'inherit',
    env: process.env,
  })
  process.exit(res.status ?? 1)
}

function loadEnvLocal() {
  const envPath = path.resolve(process.cwd(), '.env.local')
  if (!fs.existsSync(envPath)) return
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const idx = trimmed.indexOf('=')
    if (idx === -1) continue
    const key = trimmed.slice(0, idx).trim()
    const val = trimmed.slice(idx + 1).trim().replace(/^['"]|['"]$/g, '')
    if (!process.env[key]) {
      process.env[key] = val
    }
  }
}

loadEnvLocal()

const SUPABASE_URL = process.env.OXIUM_DB_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
const ANON_KEY = process.env.OXIUM_PUBLICDB_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
const SERVICE_KEY = process.env.OXIUM_DB_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY
const ADMIN_EMAIL = process.env.OXIUM_BACKUP_ADMIN_EMAIL
const ADMIN_PASSWORD = process.env.OXIUM_BACKUP_ADMIN_PASSWORD

if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error('Erro: defina NEXT_PUBLIC_SUPABASE_URL (ou OXIUM_DB_URL) e SUPABASE_SERVICE_ROLE_KEY (ou OXIUM_DB_SERVICE_ROLE_KEY) em .env.local.')
  process.exit(1)
}

const TABLES = [
  'profiles',
  'locations',
  'user_locations',
  'products',
  'product_variants',
  'product_variant_costs',
  'location_sku_thresholds',
  'location_sku_prices',
  'lots',
  'inventory_balances',
  'replenishment_requests',
  'transfers',
  'transfer_lines',
  'transfer_divergences',
  'transfer_events',
  'inventory_movements',
  'opening_inventories',
  'inventory_counts',
  'idempotency_keys',
]

async function fetchAllRows(client, table) {
  const pageSize = 1000
  const all = []
  let from = 0

  while (true) {
    const { data, error } = await client
      .from(table)
      .select('*')
      .range(from, from + pageSize - 1)

    if (error) {
      return { rows: null, error: error.message }
    }
    const batch = data ?? []
    all.push(...batch)
    if (batch.length < pageSize) break
    from += pageSize
  }

  return { rows: all, error: null }
}

async function fetchAllAuthUsers(adminClient) {
  const users = []
  let page = 1
  const perPage = 1000

  while (true) {
    const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage })
    if (error) {
      return { users: null, error: error.message }
    }
    const batch = data?.users ?? []
    users.push(
      ...batch.map((u) => ({
        id: u.id,
        email: u.email ?? null,
        phone: u.phone ?? null,
        email_confirmed_at: u.email_confirmed_at ?? null,
        last_sign_in_at: u.last_sign_in_at ?? null,
        created_at: u.created_at,
        user_metadata: u.user_metadata ?? {},
        app_metadata: u.app_metadata ?? {},
      }))
    )
    if (batch.length < perPage) break
    page += 1
  }

  return { users, error: null }
}

function timestampSP() {
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(new Date())
  const get = (t) => parts.find((p) => p.type === t)?.value ?? '00'
  return `${get('year')}${get('month')}${get('day')}-${get('hour')}${get('minute')}${get('second')}`
}

async function main() {
  const adminClient = createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  })

  // Por segurança da migration 006, service_role lê apenas profiles/user_locations e auth.users.
  // Para exportar todas as tabelas de negócio via Data API com RLS is_admin(), autenticamos como admin.
  let dataClient = adminClient
  let authMode = 'service_role_only'

  if (ANON_KEY && ADMIN_EMAIL && ADMIN_PASSWORD) {
    const authed = createClient(SUPABASE_URL, ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    })
    const { error: loginErr } = await authed.auth.signInWithPassword({
      email: ADMIN_EMAIL,
      password: ADMIN_PASSWORD,
    })
    if (loginErr) {
      console.error('Erro ao autenticar administrador para backup:', loginErr.message)
      process.exit(1)
    }
    dataClient = authed
    authMode = 'authenticated_admin_plus_service_role'
  }

  const backupsDir = path.resolve(process.cwd(), 'backups')
  fs.mkdirSync(backupsDir, { recursive: true })

  const stamp = timestampSP()
  const outFile = path.join(backupsDir, `oxium-db-backup-${stamp}.json`)

  const snapshot = {
    meta: {
      created_at: new Date().toISOString(),
      timezone: 'America/Sao_Paulo',
      supabase_url: SUPABASE_URL,
      auth_mode: authMode,
      tables_count: TABLES.length,
    },
    auth_users: null,
    tables: {},
    warnings: [],
  }

  const authRes = await fetchAllAuthUsers(adminClient)
  if (authRes.error) {
    snapshot.warnings.push(`auth.users: ${authRes.error}`)
  } else {
    snapshot.auth_users = authRes.users
  }

  for (const table of TABLES) {
    const client =
      authMode === 'authenticated_admin_plus_service_role' || table === 'profiles' || table === 'user_locations'
        ? dataClient
        : adminClient
    const res = await fetchAllRows(client, table)
    if (res.error) {
      snapshot.warnings.push(`${table}: ${res.error}`)
      snapshot.tables[table] = null
    } else {
      snapshot.tables[table] = res.rows
    }
  }

  fs.writeFileSync(outFile, JSON.stringify(snapshot, null, 2), 'utf8')

  const totalRows = Object.values(snapshot.tables).reduce(
    (acc, rows) => acc + (Array.isArray(rows) ? rows.length : 0),
    0
  )

  console.log(`Backup salvo em: ${outFile}`)
  console.log(`Modo: ${authMode} | Auth users: ${snapshot.auth_users?.length ?? 0} | Registros em tabelas public: ${totalRows}`)
  if (snapshot.warnings.length > 0) {
    console.warn('Avisos:', snapshot.warnings)
  }
}

main().catch((err) => {
  console.error('Falha ao gerar backup:', err)
  process.exit(1)
})
