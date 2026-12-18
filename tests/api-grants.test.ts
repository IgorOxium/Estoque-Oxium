import { beforeAll, afterAll, describe, it, expect } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import fs from 'node:fs'
import path from 'node:path'
import { createTestDb, asUser, PARTNER_A_ID, UNLINKED_ID, ADMIN_ID } from './helpers/db'

const migration = fs.readFileSync(path.resolve('supabase/migrations/202612110006_api_table_grants.sql'), 'utf8')

describe('Privilégios explícitos da Data API', () => {
  let db: PGlite
  beforeAll(async () => { db = await createTestDb() })
  afterAll(async () => { await db?.close() })

  it('as migrations concedem leitura autenticada e mantêm escrita de estoque e acesso anônimo bloqueados', async () => {
    const checks = await db.query<{ profile_read: boolean; stock_write: boolean; anonymous_read: boolean; service_profile: boolean; service_stock: boolean }>(`SELECT
      has_table_privilege('authenticated','public.profiles','SELECT') AS profile_read,
      has_table_privilege('authenticated','public.inventory_balances','INSERT') AS stock_write,
      has_table_privilege('anon','public.profiles','SELECT') AS anonymous_read,
      has_table_privilege('service_role','public.profiles','SELECT,INSERT,UPDATE') AS service_profile,
      has_table_privilege('service_role','public.inventory_balances','INSERT') AS service_stock`)
    expect(checks.rows[0]).toEqual({ profile_read: true, stock_write: false, anonymous_read: false, service_profile: true, service_stock: false })
    const profile = await asUser(db, PARTNER_A_ID, () => db.query('SELECT id FROM profiles WHERE id=$1', [PARTNER_A_ID]))
    expect(profile.rows).toHaveLength(1)
  })

  it('a chave de servidor pode provisionar perfis sem receber escrita de estoque', async () => {
    await db.exec('BEGIN; SET LOCAL ROLE service_role')
    try {
      const profile = await db.query('UPDATE profiles SET full_name=$1 WHERE id=$2 RETURNING id', ['Provisionado pelo servidor', UNLINKED_ID])
      expect(profile.rows).toHaveLength(1)
    } finally { await db.exec('ROLLBACK') }
    const allowed = await db.query<{ allowed: boolean }>("SELECT has_table_privilege('service_role','public.user_locations','INSERT,UPDATE') AS allowed")
    expect(allowed.rows[0].allowed).toBe(true)
  })

  it('os grants de cadastro continuam sujeitos à RLS administrativa', async () => {
    await expect(asUser(db, PARTNER_A_ID, () => db.query("INSERT INTO products(name,category) VALUES('Tentativa indevida','Teste')"))).rejects.toThrow(/row-level security/)
    const ownProfile = await asUser(db, PARTNER_A_ID, () => db.query("UPDATE profiles SET role='admin' WHERE id=$1 RETURNING id", [PARTNER_A_ID]))
    expect(ownProfile.rows).toHaveLength(0)
    const product = await asUser(db, ADMIN_ID, () => db.query("INSERT INTO products(name,category) VALUES('Cadastro administrativo','Teste') RETURNING id"))
    expect(product.rows).toHaveLength(1)
  })

  it('normaliza grants amplos de uma instalação anterior sem reabrir funções internas', async () => {
    await db.exec('GRANT ALL ON public.profiles,public.inventory_balances TO anon,authenticated,service_role')
    await db.exec(migration)
    const result = await db.query<{ anonymous_read: boolean; stock_write: boolean; internal_execute: boolean }>(`SELECT
      has_table_privilege('anon','public.profiles','SELECT') AS anonymous_read,
      has_table_privilege('authenticated','public.inventory_balances','UPDATE') AS stock_write,
      has_function_privilege('authenticated','public.internal_apply_balance_delta(uuid,uuid,uuid,integer,integer)','EXECUTE') AS internal_execute`)
    expect(result.rows[0]).toEqual({ anonymous_read: false, stock_write: false, internal_execute: false })
  })

  it('recusa expor tabelas com RLS desabilitada', async () => {
    await db.exec('ALTER TABLE public.profiles DISABLE ROW LEVEL SECURITY')
    try {
      await expect(db.exec(migration)).rejects.toThrow(/sem RLS/)
    } finally { await db.exec('ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY') }
  })
})
