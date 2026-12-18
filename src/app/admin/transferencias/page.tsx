import { assertQueriesSucceeded } from '@/lib/query-errors'
import { createClient } from '@/lib/supabase/server'
import { requireAdmin } from '@/lib/supabase/auth'
import { TransferenciasAdminClient } from './TransferenciasAdminClient'

export default async function TransferenciasAdminPage() {
  const ctx = await requireAdmin()
  const supabase = await createClient()

  const queryResults = await Promise.all([
    supabase.from('locations').select('id, code, name, type').eq('active', true).order('type').order('name'),
    supabase
      .from('inventory_balances')
      .select('location_id, lot_id, available_qty, blocked_qty, product_variants(id, sku, flavor, products(name)), lots(id, lot_code, expiration_date)')
      .gt('available_qty', 0),
    supabase
      .from('replenishment_requests')
      .select('*, locations(code, name), product_variants(sku, flavor, products(name))')
      .order('created_at', { ascending: false }),
    supabase
      .from('transfers')
      .select(`
        *,
        from_loc:locations!transfers_from_location_id_fkey(code, name),
        to_loc:locations!transfers_to_location_id_fkey(code, name),
        transfer_lines(*, product_variants(sku, flavor, products(name)), lots(lot_code, expiration_date)),
        transfer_divergences(*),
        transfer_events(*)
      `)
      .order('created_at', { ascending: false })
      .limit(40),
  ])
  assertQueriesSucceeded(queryResults)
  const [
    { data: locations },
    { data: balances },
    { data: requests },
    { data: transfers },
  ] = queryResults

  const norm = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? v[0] ?? null : v)

  return (
    <TransferenciasAdminClient
      actorId={ctx.userId}
      locations={locations ?? []}
      balances={(balances ?? []).map((b) => ({
        ...b,
        product_variants: norm(b.product_variants),
        lots: norm(b.lots),
      }))}
      requests={(requests ?? []).map((r) => ({
        ...r,
        locations: norm(r.locations),
        product_variants: norm(r.product_variants),
      }))}
      transfers={(transfers ?? []).map((t) => ({
        ...t,
        from_loc: norm(t.from_loc),
        to_loc: norm(t.to_loc),
        transfer_lines: (t.transfer_lines ?? []).map((l: Record<string, unknown>) => ({
          ...l,
          product_variants: norm(l.product_variants as { sku: string; flavor: string } | null),
          lots: norm(l.lots as { lot_code: string; expiration_date: string } | null),
        })),
      }))}
    />
  )
}
