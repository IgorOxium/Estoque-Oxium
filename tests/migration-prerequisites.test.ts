import { describe, it, expect } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import fs from 'node:fs'
import path from 'node:path'

const migrations = path.resolve('supabase/migrations')
const correction = fs.readFileSync(path.join(migrations, '202612110005_security_consistency.sql'), 'utf8')

describe('Pré-requisitos da migration 005', () => {
  it('explica a dependência das migrations iniciais em banco vazio, antes de criar ou alterar objetos', async () => {
    const db = new PGlite()
    try {
      await expect(db.exec(correction)).rejects.toThrow(/005 exige as migrations 001–004/)
      const tables = await db.query("SELECT tablename FROM pg_tables WHERE schemaname='public'")
      expect(tables.rows).toHaveLength(0)
      const constraints = await db.query("SELECT conname FROM pg_constraint WHERE conname='lots_id_variant_unique'")
      expect(constraints.rows).toHaveLength(0)
    } finally { await db.close() }
  })

  it('identifica schema inicial sem as funções de permissões e operações, sem alterar as tabelas', async () => {
    const db = new PGlite()
    try {
      await db.exec(`CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY);
        CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT NULL::uuid $$;`)
      await db.exec(fs.readFileSync(path.join(migrations, '202612110001_schema.sql'), 'utf8'))
      await expect(db.exec(correction)).rejects.toThrow(/migrations de permissões e operações/)
      const constraints = await db.query("SELECT conname FROM pg_constraint WHERE conname='lots_id_variant_unique'")
      expect(constraints.rows).toHaveLength(0)
    } finally { await db.close() }
  })
})
