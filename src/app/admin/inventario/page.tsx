import { assertQueriesSucceeded } from '@/lib/query-errors'
import { createClient } from '@/lib/supabase/server'
import { requireAdmin } from '@/lib/supabase/auth'
import { InventarioClient } from './InventarioClient'

export default async function InventarioPage() {
  const ctx = await requireAdmin()
  const supabase = await createClient()

  const queryResults = await Promise.all([
    supabase.from('locations').select('id, code, name, type').eq('active', true).order('type').order('name'),
    supabase.from('product_variants').select('id, sku, flavor, presentation, products(name)').eq('active', true).order('sku'),
    supabase.from('lots').select('id, variant_id, lot_code, expiration_date').order('expiration_date'),
    supabase
      .from('opening_inventories')
      .select('*, locations(code, name), product_variants(sku, flavor), lots(lot_code, expiration_date)')
      .order('created_at', { ascending: false }),
    supabase
      .from('inventory_counts')
      .select('*, locations(code, name), product_variants(sku, flavor), lots(lot_code, expiration_date)')
      .order('created_at', { ascending: false }),
    supabase
      .from('inventory_balances')
      .select('*, locations(code, name), product_variants(sku, flavor), lots(lot_code, expiration_date)')
      .gt('blocked_qty', 0),
    supabase
      .from('inventory_movements')
      .select('id, movement_type, qty, available_delta, blocked_delta, reference_code, reason, created_at, locations(code, name), product_variants(sku), lots(lot_code)')
      .order('created_at', { ascending: false })
      .limit(30),
  ])
  assertQueriesSucceeded(queryResults)
  const [
    { data: locations },
    { data: variants },
    { data: lots },
    { data: openings },
    { data: counts },
    { data: blockedBalances },
    { data: movements },
  ] = queryResults

  const normalizeRel = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? v[0] ?? null : v)

  return (
    <InventarioClient
      actorId={ctx.userId}
      locations={locations ?? []}
      variants={variants ?? []}
      lots={lots ?? []}
      openings={(openings ?? []).map((o) => ({
        ...o,
        locations: normalizeRel(o.locations),
        product_variants: normalizeRel(o.product_variants),
        lots: normalizeRel(o.lots),
      }))}
      counts={(counts ?? []).map((c) => ({
        ...c,
        locations: normalizeRel(c.locations),
        product_variants: normalizeRel(c.product_variants),
        lots: normalizeRel(c.lots),
      }))}
      blockedBalances={(blockedBalances ?? []).map((b) => ({
        ...b,
        locations: normalizeRel(b.locations),
        product_variants: normalizeRel(b.product_variants),
        lots: normalizeRel(b.lots),
      }))}
      movements={(movements ?? []).map((m) => ({
        ...m,
        locations: normalizeRel(m.locations),
        product_variants: normalizeRel(m.product_variants),
        lots: normalizeRel(m.lots),
      }))}
    />
  )
}
