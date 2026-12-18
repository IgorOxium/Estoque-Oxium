import { assertQueriesSucceeded } from '@/lib/query-errors'
import { createClient } from '@/lib/supabase/server'
import { requireAdmin } from '@/lib/supabase/auth'
import { AdminDashboardClient } from './AdminDashboardClient'

export default async function AdminDashboardPage() {
  await requireAdmin()
  const supabase = await createClient()

  const queryResults = await Promise.all([
    supabase.from('locations').select('id, code, name, type, active').eq('active', true).order('type').order('name'),
    supabase
      .from('product_variants')
      .select('id, product_id, sku, flavor, presentation, default_min_qty, active, products(name, category)')
      .eq('active', true)
      .order('sku'),
    supabase.from('product_variant_costs').select('variant_id, unit_cost_cents'),
    supabase
      .from('inventory_balances')
      .select('location_id, variant_id, lot_id, available_qty, blocked_qty, lots(lot_code, expiration_date)'),
    supabase.from('location_sku_thresholds').select('location_id, variant_id, min_qty'),
    supabase
      .from('transfers')
      .select('id, status, from_location_id, to_location_id, transfer_lines(variant_id, lot_id, dispatched_qty, received_qty, returned_qty, written_off_qty)')
      .in('status', ['in_transit', 'partial_receipt']),
    supabase.from('opening_inventories').select('location_id, variant_id, status'),
    supabase.from('inventory_counts').select('id, status').in('status', ['pending_approval', 'recount_required']),
  ])
  assertQueriesSucceeded(queryResults)
  const [
    { data: locations },
    { data: variants },
    { data: costs },
    { data: balances },
    { data: thresholds },
    { data: activeTransfers },
    { data: openings },
    { data: pendingCounts },
  ] = queryResults

  // Consulta separada para suportar suavemente bancos antes da migration 202612180003
  const { data: pricedTransfers, error: pricedErr } = await supabase
    .from('transfers')
    .select('id, to_location_id, transfer_lines(variant_id, dispatched_qty, returned_qty, written_off_qty, transfer_unit_price_cents)')
    .eq('direction', 'central_to_pdv')
    .in('status', ['in_transit', 'partial_receipt', 'received', 'closed_with_issue'])

  const transferPriceEntries: Array<{ variant_id: string; location_id: string; qty: number; unit_price_cents: number }> = []
  if (!pricedErr && pricedTransfers) {
    for (const t of pricedTransfers) {
      for (const l of (t.transfer_lines ?? []) as Array<{
        variant_id: string
        dispatched_qty: number
        returned_qty: number
        written_off_qty: number
        transfer_unit_price_cents: number | null
      }>) {
        if (l.transfer_unit_price_cents === null || l.transfer_unit_price_cents === undefined) continue
        const netQty = Math.max(0, l.dispatched_qty - l.returned_qty - l.written_off_qty)
        if (netQty > 0) {
          transferPriceEntries.push({
            variant_id: l.variant_id,
            location_id: t.to_location_id,
            qty: netQty,
            unit_price_cents: l.transfer_unit_price_cents,
          })
        }
      }
    }
  }

  const costMap = new Map<string, number>()
  for (const c of costs ?? []) costMap.set(c.variant_id, c.unit_cost_cents)

  const norm = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? v[0] ?? null : v)

  const normalizedVariants = (variants ?? []).map((v) => ({
    ...v,
    unit_cost_cents: costMap.get(v.id) ?? 0,
    products: norm(v.products) as { name: string; category: string } | null,
  }))

  const normalizedBalances = (balances ?? []).map((b) => ({
    ...b,
    lots: norm(b.lots) as { lot_code: string; expiration_date: string } | null,
  }))

  const transitLines: Array<{ variant_id: string; lot_id: string; pending_qty: number }> = []
  for (const t of activeTransfers ?? []) {
    for (const l of (t.transfer_lines ?? []) as Array<{
      variant_id: string
      lot_id: string
      dispatched_qty: number
      received_qty: number
      returned_qty: number
      written_off_qty: number
    }>) {
      const pending = l.dispatched_qty - l.received_qty - l.returned_qty - l.written_off_qty
      if (pending > 0) {
        transitLines.push({ variant_id: l.variant_id, lot_id: l.lot_id, pending_qty: pending })
      }
    }
  }

  return (
    <AdminDashboardClient
      locations={locations ?? []}
      variants={normalizedVariants}
      balances={normalizedBalances}
      thresholds={thresholds ?? []}
      transitLines={transitLines}
      openings={openings ?? []}
      pendingCountsCount={(pendingCounts ?? []).length}
      transferPriceEntries={transferPriceEntries}
    />
  )
}
