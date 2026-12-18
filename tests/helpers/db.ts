import { PGlite } from '@electric-sql/pglite'
import fs from 'node:fs'
import path from 'node:path'

export interface TestDatabase {
  exec(sql: string): Promise<unknown>
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>
}

export const ADMIN_ID = '11111111-1111-1111-1111-111111111111'
export const PARTNER_A_ID = '22222222-2222-2222-2222-222222222222'
export const PARTNER_B_ID = '33333333-3333-3333-3333-333333333333'
export const UNLINKED_ID = '44444444-4444-4444-4444-444444444444'

export async function seedTestDb(db: TestDatabase) {

  // Emular schema auth e role authenticated do Supabase
  await db.exec(`
    CREATE SCHEMA IF NOT EXISTS auth;
    CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
    $$;
    CREATE TABLE auth.users (
      id uuid PRIMARY KEY,
      email text UNIQUE NOT NULL
    );
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        CREATE ROLE authenticated NOLOGIN;
        CREATE ROLE anon NOLOGIN;
        CREATE ROLE service_role NOLOGIN BYPASSRLS;
      END IF;
    END $$;
    GRANT USAGE ON SCHEMA auth TO authenticated;
  `)

  const migrationsDir = path.resolve(process.cwd(), 'supabase/migrations')
  const files = fs.readdirSync(migrationsDir).sort()
  for (const file of files) {
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8')
    await db.exec(sql)
  }

  // Privilégios da API vêm exclusivamente das migrations, sem grants extras no teste.

  const seedSql = fs.readFileSync(path.resolve(process.cwd(), 'supabase/seed.sql'), 'utf8')
  await db.exec(seedSql)

  // Criar usuários de teste
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES
      ('${ADMIN_ID}', 'admin@oxium.com.br'),
      ('${PARTNER_A_ID}', 'parceiro.a@oxium.com.br'),
      ('${PARTNER_B_ID}', 'parceiro.b@oxium.com.br'),
      ('${UNLINKED_ID}', 'semvinculo@oxium.com.br');

    INSERT INTO public.profiles (id, email, full_name, role) VALUES
      ('${ADMIN_ID}', 'admin@oxium.com.br', 'Admin OXIUM', 'admin'),
      ('${PARTNER_A_ID}', 'parceiro.a@oxium.com.br', 'Parceiro A', 'pdv'),
      ('${PARTNER_B_ID}', 'parceiro.b@oxium.com.br', 'Parceiro B', 'pdv'),
      ('${UNLINKED_ID}', 'semvinculo@oxium.com.br', 'Sem Vínculo', 'pdv');

    INSERT INTO public.user_locations (user_id, location_id, active)
    SELECT '${PARTNER_A_ID}', id, true FROM public.locations WHERE code = 'PDV-PILOTO';

    INSERT INTO public.user_locations (user_id, location_id, active)
    SELECT '${PARTNER_B_ID}', id, true FROM public.locations WHERE code = 'PDV-TESTE-B';
  `)

  return db
}

export async function asUser<T>(db: TestDatabase, userId: string, fn: () => Promise<T>): Promise<T> {
  await db.exec('BEGIN')
  try {
    await db.exec(`SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub', '${userId}', true);`)
    const res = await fn()
    await db.exec('COMMIT')
    return res
  } catch (err) {
    await db.exec('ROLLBACK')
    throw err
  }
}


export async function createTestDb() {
  const db = new PGlite()
  await seedTestDb(db)
  return db
}
