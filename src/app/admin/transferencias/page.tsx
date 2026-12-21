import { assertQueriesSucceeded } from '@/lib/query-errors'
import { createClient } from '@/lib/supabase/server'
import { requireAdmin } from '@/lib/supabase/auth'
import { PaginationBar } from '@/components/PaginationBar'
import { TransferenciasAdminClient } from './TransferenciasAdminClient'

const PAGE_SIZE = 20

export default async function TransferenciasAdminPage({
  searchParams,
}: {
  searchParams: Promise<{ tpage?: string; rpage?: string }>
}) {
  const ctx = await requireAdmin()
  const supabase = await createClient()
  const sp = await searchParams
  const tpage = Math.max(1, Number.parseInt(sp.tpage ?? '1', 10) || 1)
  const rpage = Math.max(1, Number.parseInt(sp.rpage ?? '1', 10) || 1)
  const tFrom = (tpage - 1) * PAGE_SIZE
  const rFrom = (rpage - 1) * PAGE_SIZE

  const locations = ctx.locations
    .filter((l) => l.active)
    .map(({ id, code, name, type }) => ({ id, code, name, type }))

  const queryResults = await Promise.all([
    supabase
      .from('inventory_balances')
      .select('location_id, lot_id, available_qty, blocked_qty, product_variants(id, sku, flavor, products(name)), lots(id, lot_code, expiration_date)')
      .gt('available_qty', 0),
    supabase
      .from('replenishment_requests')
      .select('id, pdv_location_id, variant_id, requested_qty, notes, status, admin_response, created_at, locations(code, name), product_variants(sku, flavor, products(name))')
      .order('created_at', { ascending: false })
      .range(rFrom, rFrom + PAGE_SIZE),
    supabase
      .from('transfers')
      .select(`
        id, code, direction, from_location_id, to_location_id, status, version, replenishment_request_id, notes, decision_reason, created_at,
        from_loc:locations!transfers_from_location_id_fkey(code, name),
        to_loc:locations!transfers_to_location_id_fkey(code, name),
        transfer_lines(id, lot_id, proposed_qty, dispatched_qty, received_qty, returned_qty, written_off_qty, transfer_unit_price_cents, product_variants(sku, flavor, products(name)), lots(lot_code, expiration_date)),
        transfer_divergences(id, divergence_type, reported_qty, reason, status),
        transfer_events(id, event_type, actor_id, created_at, version)
      `)
      .order('created_at', { ascending: false })
      .range(tFrom, tFrom + PAGE_SIZE),
  ])
  assertQueriesSucceeded(queryResults)
  const [{ data: balances }, { data: rawRequests }, { data: rawTransfers }] = queryResults

  const hasNextRequests = (rawRequests?.length ?? 0) > PAGE_SIZE
  const requests = (rawRequests ?? []).slice(0, PAGE_SIZE)
  const hasNextTransfers = (rawTransfers?.length ?? 0) > PAGE_SIZE
  const transfers = (rawTransfers ?? []).slice(0, PAGE_SIZE)

  const norm = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? v[0] ?? null : v)

  return (
    <TransferenciasAdminClient
      actorId={ctx.userId}
      locations={locations}
      balances={(balances ?? []).map((b) => ({
        ...b,
        product_variants: norm(b.product_variants),
        lots: norm(b.lots),
      }))}
      requests={requests.map((r) => ({
        ...r,
        locations: norm(r.locations),
        product_variants: norm(r.product_variants),
      }))}
      transfers={transfers.map((t) => ({
        ...t,
        from_loc: norm(t.from_loc),
        to_loc: norm(t.to_loc),
        transfer_lines: (t.transfer_lines ?? []).map((l) => ({
          ...l,
          product_variants: norm(l.product_variants),
          lots: norm(l.lots),
        })),
      }))}
      requestsPagination={
        <PaginationBar
          basePath="/admin/transferencias"
          pageParam="rpage"
          page={rpage}
          hasNext={hasNextRequests}
          otherParams={{ tpage }}
          label="Solicitações"
        />
      }
      transfersPagination={
        <PaginationBar
          basePath="/admin/transferencias"
          pageParam="tpage"
          page={tpage}
          hasNext={hasNextTransfers}
          otherParams={{ rpage }}
          label="Remessas"
        />
      }
    />
  )
}
