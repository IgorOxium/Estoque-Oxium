import { assertQueriesSucceeded } from '@/lib/query-errors'
import { createClient } from '@/lib/supabase/server'
import { requireAdmin } from '@/lib/supabase/auth'
import { AdminDashboardClient } from './AdminDashboardClient'

export default async function AdminDashboardPage() {
  const ctx = await requireAdmin()
  const supabase = await createClient()

  const locations = ctx.locations
    .filter((l) => l.active)
    .map(({ id, code, name, type }) => ({ id, code, name, type }))

  const [
    variantsRes,
    costsRes,
    balancesRes,
    thresholdsRes,
    activeTransfersRes,
    openingsRes,
    pendingCountsRes,
    priceStatsRes,
  ] = await Promise.all([
    supabase
      .from('product_variants')
      .select('id, product_id, sku, flavor, presentation, default_min_qty, active, products(name, category)')
      .eq('active', true)
      .order('sku'),
    supabase.from('product_variant_costs').select('variant_id, unit_cost_cents'),
    supabase
      .from('inventory_balances')
      .select('location_id, variant_id, lot_id, available_qty, blocked_qty, lots(lot_code, expiration_date)')
      .or('available_qty.gt.0,blocked_qty.gt.0'),
    supabase.from('location_sku_thresholds').select('location_id, variant_id, min_qty'),
    supabase
      .from('transfers')
      .select('id, status, from_location_id, to_location_id, transfer_lines(variant_id, lot_id, dispatched_qty, received_qty, returned_qty, written_off_qty)')
      .in('status', ['in_transit', 'partial_receipt']),
    supabase.from('opening_inventories').select('location_id, variant_id, status'),
    supabase
      .from('inventory_counts')
      .select('id', { count: 'exact', head: true })
      .in('status', ['pending_approval', 'recount_required']),
    supabase.rpc('rpc_admin_transfer_price_stats'),
  ])

  assertQueriesSucceeded([
    variantsRes,
    costsRes,
    balancesRes,
    thresholdsRes,
    activeTransfersRes,
    openingsRes,
    pendingCountsRes,
  ])

  const variants = variantsRes.data
  const costs = costsRes.data
  const balances = balancesRes.data
  const thresholds = thresholdsRes.data
  const activeTransfers = activeTransfersRes.data
  const openings = openingsRes.data
  const pendingCountsCount = pendingCountsRes.count ?? 0

  const transferPriceEntries: Array<{
    variant_id: string
    location_id: string
    qty: number
    unit_price_cents?: number
    total_cents?: number
  }> = []

  if (!priceStatsRes.error && Array.isArray(priceStatsRes.data)) {
    for (const row of priceStatsRes.data as Array<{
      variant_id: string
      location_id: string
      total_qty: number
      total_cents: number
    }>) {
      if (row.total_qty > 0) {
        transferPriceEntries.push({
          variant_id: row.variant_id,
          location_id: row.location_id,
          qty: Number(row.total_qty),
          total_cents: Number(row.total_cents),
        })
      }
    }
  } else {
    // Fallback suave para bancos antes da migration 202612210001
    const { data: pricedTransfers, error: pricedErr } = await supabase
      .from('transfers')
      .select('id, to_location_id, transfer_lines(variant_id, dispatched_qty, returned_qty, written_off_qty, transfer_unit_price_cents)')
      .eq('direction', 'central_to_pdv')
      .in('status', ['in_transit', 'partial_receipt', 'received', 'closed_with_issue'])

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
      locations={locations}
      variants={normalizedVariants}
      balances={normalizedBalances}
      thresholds={thresholds ?? []}
      transitLines={transitLines}
      openings={openings ?? []}
      pendingCountsCount={pendingCountsCount}
      transferPriceEntries={transferPriceEntries}
    />
  )
}
