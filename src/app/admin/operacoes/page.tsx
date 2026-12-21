import { assertQueriesSucceeded } from '@/lib/query-errors'
import { createClient } from '@/lib/supabase/server'
import { requireAdmin } from '@/lib/supabase/auth'
import { OperacoesPdvClient } from '@/app/pdv/operacoes/OperacoesPdvClient'

export default async function OperacoesCentralPage() {
  const ctx = await requireAdmin()
  const supabase = await createClient()
  const centralLocations = ctx.locations.filter((l) => l.type === 'central' && l.active)
  const locIds = centralLocations.map((l) => l.id)

  const queryResults = await Promise.all([
    supabase
      .from('inventory_balances')
      .select('location_id, variant_id, lot_id, available_qty, blocked_qty, lots(id, lot_code, expiration_date), product_variants(id, sku, flavor, products(name))')
      .in('location_id', locIds)
      .or('available_qty.gt.0,blocked_qty.gt.0'),
    supabase.from('product_variants').select('id, sku, flavor, products(name)').eq('active', true).order('sku'),
    supabase.from('lots').select('id, variant_id, lot_code, expiration_date').order('expiration_date', { ascending: true }),
  ])
  assertQueriesSucceeded(queryResults)
  const [{ data: balances }, { data: variants }, { data: lots }] = queryResults

  const norm = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? v[0] ?? null : v)

  return (
    <OperacoesPdvClient
      actorId={ctx.userId}
      myLocations={centralLocations}
      centralMode
      balances={(balances ?? []).map((b) => ({
        ...b,
        lots: norm(b.lots),
        product_variants: norm(b.product_variants),
      }))}
      variants={variants ?? []}
      lots={lots ?? []}
    />
  )
}
