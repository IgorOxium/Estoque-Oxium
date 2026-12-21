import { assertQueriesSucceeded } from '@/lib/query-errors'
import { createClient } from '@/lib/supabase/server'
import { requireAdmin } from '@/lib/supabase/auth'
import { PaginationBar } from '@/components/PaginationBar'
import { InventarioClient } from './InventarioClient'

const PAGE_SIZE = 25

export default async function InventarioPage({
  searchParams,
}: {
  searchParams: Promise<{ opage?: string; cpage?: string; mpage?: string }>
}) {
  const ctx = await requireAdmin()
  const supabase = await createClient()
  const sp = await searchParams

  const opage = Math.max(1, Number.parseInt(sp.opage ?? '1', 10) || 1)
  const cpage = Math.max(1, Number.parseInt(sp.cpage ?? '1', 10) || 1)
  const mpage = Math.max(1, Number.parseInt(sp.mpage ?? '1', 10) || 1)

  const oFrom = (opage - 1) * PAGE_SIZE
  const cFrom = (cpage - 1) * PAGE_SIZE
  const mFrom = (mpage - 1) * PAGE_SIZE

  const locations = ctx.locations
    .filter((l) => l.active)
    .map(({ id, code, name, type }) => ({ id, code, name, type }))

  const queryResults = await Promise.all([
    supabase.from('product_variants').select('id, sku, flavor, presentation, products(name)').eq('active', true).order('sku'),
    supabase.from('lots').select('id, variant_id, lot_code, expiration_date').order('expiration_date'),
    supabase.from('opening_inventories').select('location_id, variant_id, status'),
    supabase
      .from('opening_inventories')
      .select('id, location_id, variant_id, lot_id, is_unidentified_lot, is_blocked, block_reason, estimated_qty, counted_qty, status, notes, locations(code, name), product_variants(sku, flavor), lots(lot_code, expiration_date)')
      .order('created_at', { ascending: false })
      .range(oFrom, oFrom + PAGE_SIZE),
    supabase
      .from('inventory_counts')
      .select('id, location_id, variant_id, lot_id, is_unidentified_lot, exception_type, reference_available_qty, reference_blocked_qty, counted_available_qty, counted_blocked_qty, status, reason, counted_at, locations(code, name), product_variants(sku, flavor), lots(lot_code, expiration_date)')
      .order('created_at', { ascending: false })
      .range(cFrom, cFrom + PAGE_SIZE),
    supabase
      .from('inventory_balances')
      .select('id, location_id, lot_id, blocked_qty, locations(code, name), product_variants(sku, flavor), lots(lot_code, expiration_date)')
      .gt('blocked_qty', 0),
    supabase
      .from('inventory_movements')
      .select('id, movement_type, qty, available_delta, blocked_delta, reference_code, reason, created_at, locations(code, name), product_variants(sku), lots(lot_code)')
      .order('created_at', { ascending: false })
      .range(mFrom, mFrom + PAGE_SIZE),
  ])
  assertQueriesSucceeded(queryResults)
  const [
    { data: variants },
    { data: lots },
    { data: openingCoverageRows },
    { data: rawOpenings },
    { data: rawCounts },
    { data: blockedBalances },
    { data: rawMovements },
  ] = queryResults

  const hasNextOpenings = (rawOpenings?.length ?? 0) > PAGE_SIZE
  const openings = (rawOpenings ?? []).slice(0, PAGE_SIZE)
  const hasNextCounts = (rawCounts?.length ?? 0) > PAGE_SIZE
  const counts = (rawCounts ?? []).slice(0, PAGE_SIZE)
  const hasNextMovements = (rawMovements?.length ?? 0) > PAGE_SIZE
  const movements = (rawMovements ?? []).slice(0, PAGE_SIZE)

  const normalizeRel = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? v[0] ?? null : v)

  return (
    <InventarioClient
      actorId={ctx.userId}
      locations={locations}
      variants={variants ?? []}
      lots={lots ?? []}
      openingCoverageRows={openingCoverageRows ?? []}
      openings={openings.map((o) => ({
        ...o,
        locations: normalizeRel(o.locations),
        product_variants: normalizeRel(o.product_variants),
        lots: normalizeRel(o.lots),
      }))}
      counts={counts.map((c) => ({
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
      movements={movements.map((m) => ({
        ...m,
        locations: normalizeRel(m.locations),
        product_variants: normalizeRel(m.product_variants),
        lots: normalizeRel(m.lots),
      }))}
      openingsPagination={
        <PaginationBar
          basePath="/admin/inventario"
          pageParam="opage"
          page={opage}
          hasNext={hasNextOpenings}
          otherParams={{ cpage, mpage }}
          label="Aberturas"
        />
      }
      countsPagination={
        <PaginationBar
          basePath="/admin/inventario"
          pageParam="cpage"
          page={cpage}
          hasNext={hasNextCounts}
          otherParams={{ opage, mpage }}
          label="Contagens"
        />
      }
      movementsPagination={
        <PaginationBar
          basePath="/admin/inventario"
          pageParam="mpage"
          page={mpage}
          hasNext={hasNextMovements}
          otherParams={{ opage, cpage }}
          label="Movimentações"
        />
      }
    />
  )
}
