import { assertQueriesSucceeded } from '@/lib/query-errors'
import { createClient } from '@/lib/supabase/server'
import { requireAuth } from '@/lib/supabase/auth'
import { MeuEstoqueClient } from './MeuEstoqueClient'

export default async function PdvHomePage() {
  const ctx = await requireAuth()
  const supabase = await createClient()
  const pdvLocations = ctx.locations.filter((l) => l.type === 'pdv')
  const locIds = pdvLocations.map((l) => l.id)

  const queryResults = await Promise.all([
    supabase
      .from('inventory_balances')
      .select('location_id, variant_id, lot_id, available_qty, blocked_qty, lots(lot_code, expiration_date)')
      .in('location_id', locIds)
      .or('available_qty.gt.0,blocked_qty.gt.0'),
    supabase
      .from('product_variants')
      .select('id, sku, flavor, products(name)')
      .eq('active', true)
      .order('sku'),
    supabase
      .from('opening_inventories')
      .select('location_id, variant_id, status')
      .in('location_id', locIds),
    supabase
      .from('transfers')
      .select('id, from_location_id, to_location_id')
      .or(`to_location_id.in.(${locIds.join(',')}),from_location_id.in.(${locIds.join(',')})`)
      .in('status', ['awaiting_acceptance', 'in_transit', 'partial_receipt']),
  ])
  assertQueriesSucceeded(queryResults)

  const [{ data: balances }, { data: variants }, { data: openings }, { data: pendingTransfers }] = queryResults

  const norm = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? v[0] ?? null : v)

  const mappedVariants = (variants ?? []).map((v) => {
    const prod = norm(v.products as { name: string } | Array<{ name: string }> | null)
    return {
      id: v.id,
      sku: v.sku,
      flavor: v.flavor,
      productName: prod?.name ?? v.flavor,
    }
  })

  const mappedBalances = (balances ?? []).map((b) => {
    const lot = norm(
      b.lots as { lot_code: string; expiration_date: string } | Array<{ lot_code: string; expiration_date: string }> | null
    )
    return {
      location_id: b.location_id,
      variant_id: b.variant_id,
      lot_id: b.lot_id,
      available_qty: b.available_qty,
      blocked_qty: b.blocked_qty,
      lot_code: lot?.lot_code ?? null,
      expiration_date: lot?.expiration_date ?? null,
    }
  })

  return (
    <MeuEstoqueClient
      actorId={ctx.userId}
      locations={pdvLocations}
      variants={mappedVariants}
      balances={mappedBalances}
      openings={openings ?? []}
      pendingTransfers={pendingTransfers ?? []}
    />
  )
}
