import { assertQueriesSucceeded } from '@/lib/query-errors'
import { createClient } from '@/lib/supabase/server'
import { requireAuth } from '@/lib/supabase/auth'
import { TransferenciasPdvClient } from './TransferenciasPdvClient'

export default async function TransferenciasPdvPage() {
  const ctx = await requireAuth()
  const supabase = await createClient()
  const locIds = ctx.locations.map((l) => l.id)

  const queryResults = await Promise.all([
    supabase.from('product_variants').select('id, sku, flavor, presentation, products(name)').eq('active', true).order('sku'),
    supabase
      .from('replenishment_requests')
      .select('*, locations(code, name), product_variants(sku, flavor, products(name))')
      .in('pdv_location_id', locIds)
      .order('created_at', { ascending: false }),
    supabase
      .from('transfers')
      .select(`
        *,
        from_loc:locations!transfers_from_location_id_fkey(code, name),
        to_loc:locations!transfers_to_location_id_fkey(code, name),
        transfer_lines(*, product_variants(sku, flavor, products(name)), lots(lot_code, expiration_date)),
        transfer_divergences(*)
      `)
      .or(`to_location_id.in.(${locIds.join(',')}),from_location_id.in.(${locIds.join(',')})`)
      .order('created_at', { ascending: false }),
  ])
  assertQueriesSucceeded(queryResults)
  const [{ data: variants }, { data: requests }, { data: transfers }] = queryResults

  const norm = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? v[0] ?? null : v)

  return (
    <TransferenciasPdvClient
      actorId={ctx.userId}
      myLocations={ctx.locations}
      variants={variants ?? []}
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
