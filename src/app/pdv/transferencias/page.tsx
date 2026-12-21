import { assertQueriesSucceeded } from '@/lib/query-errors'
import { createClient } from '@/lib/supabase/server'
import { requireAuth } from '@/lib/supabase/auth'
import { PaginationBar } from '@/components/PaginationBar'
import { TransferenciasPdvClient } from './TransferenciasPdvClient'

const PAGE_SIZE = 20

export default async function TransferenciasPdvPage({
  searchParams,
}: {
  searchParams: Promise<{ rpage?: string; tpage?: string }>
}) {
  const ctx = await requireAuth()
  const supabase = await createClient()
  const locIds = ctx.locations.map((l) => l.id)
  const sp = await searchParams
  const rpage = Math.max(1, Number.parseInt(sp.rpage ?? '1', 10) || 1)
  const tpage = Math.max(1, Number.parseInt(sp.tpage ?? '1', 10) || 1)
  const rFrom = (rpage - 1) * PAGE_SIZE
  const tFrom = (tpage - 1) * PAGE_SIZE

  const queryResults = await Promise.all([
    supabase.from('product_variants').select('id, sku, flavor, presentation, products(name)').eq('active', true).order('sku'),
    supabase
      .from('replenishment_requests')
      .select('id, requested_qty, notes, status, admin_response, created_at, locations(code, name), product_variants(sku, flavor, products(name))')
      .in('pdv_location_id', locIds)
      .order('created_at', { ascending: false })
      .range(rFrom, rFrom + PAGE_SIZE),
    supabase
      .from('transfers')
      .select(`
        id, code, direction, from_location_id, to_location_id, status, version, notes,
        from_loc:locations!transfers_from_location_id_fkey(code, name),
        to_loc:locations!transfers_to_location_id_fkey(code, name),
        transfer_lines(id, proposed_qty, dispatched_qty, received_qty, returned_qty, written_off_qty, product_variants(sku, flavor, products(name)), lots(lot_code, expiration_date)),
        transfer_divergences(id, divergence_type, reported_qty, reason, status)
      `)
      .or(`to_location_id.in.(${locIds.join(',')}),from_location_id.in.(${locIds.join(',')})`)
      .order('created_at', { ascending: false })
      .range(tFrom, tFrom + PAGE_SIZE),
  ])
  assertQueriesSucceeded(queryResults)
  const [{ data: variants }, { data: rawRequests }, { data: rawTransfers }] = queryResults

  const hasNextRequests = (rawRequests?.length ?? 0) > PAGE_SIZE
  const requests = (rawRequests ?? []).slice(0, PAGE_SIZE)
  const hasNextTransfers = (rawTransfers?.length ?? 0) > PAGE_SIZE
  const transfers = (rawTransfers ?? []).slice(0, PAGE_SIZE)

  const norm = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? v[0] ?? null : v)

  return (
    <TransferenciasPdvClient
      actorId={ctx.userId}
      myLocations={ctx.locations}
      variants={variants ?? []}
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
      transfersPagination={
        <PaginationBar
          basePath="/pdv/transferencias"
          pageParam="tpage"
          page={tpage}
          hasNext={hasNextTransfers}
          otherParams={{ rpage }}
          label="Remessas"
        />
      }
      requestsPagination={
        <PaginationBar
          basePath="/pdv/transferencias"
          pageParam="rpage"
          page={rpage}
          hasNext={hasNextRequests}
          otherParams={{ tpage }}
          label="Solicitações"
        />
      }
    />
  )
}
