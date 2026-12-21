import { assertQueriesSucceeded } from '@/lib/query-errors'
import { createClient } from '@/lib/supabase/server'
import { requireAuth } from '@/lib/supabase/auth'
import { formatDateTimeBR, MOVEMENT_TYPE_LABELS } from '@/lib/format'
import { PaginationBar } from '@/components/PaginationBar'

const PAGE_SIZE = 30

export default async function PdvHistoricoPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>
}) {
  const ctx = await requireAuth()
  const supabase = await createClient()
  const locIds = ctx.locations.map((l) => l.id)
  const sp = await searchParams
  const page = Math.max(1, Number.parseInt(sp.page ?? '1', 10) || 1)
  const from = (page - 1) * PAGE_SIZE

  const { data: rawMovements, error } = await supabase
    .from('inventory_movements')
    .select('id, movement_type, qty, reference_code, reason, created_at, locations(code), product_variants(sku), lots(lot_code)')
    .in('location_id', locIds)
    .order('created_at', { ascending: false })
    .range(from, from + PAGE_SIZE)

  assertQueriesSucceeded([{ error }])

  const hasNext = (rawMovements?.length ?? 0) > PAGE_SIZE
  const movements = (rawMovements ?? []).slice(0, PAGE_SIZE)

  const norm = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? v[0] ?? null : v)

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-zinc-100">Histórico da Unidade</h1>
        <p className="text-sm text-zinc-400">Movimentações registradas no seu PDV (horário de Brasília).</p>
      </div>

      <div className="rounded-xl border border-zinc-800 bg-[#121216] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-zinc-900/80 text-zinc-400 text-xs uppercase">
              <tr>
                <th className="px-4 py-3">Data/Hora</th>
                <th className="px-4 py-3">Operação</th>
                <th className="px-4 py-3">SKU / Lote</th>
                <th className="px-4 py-3">Qtd</th>
                <th className="px-4 py-3">Ref. / Motivo</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/80">
              {movements.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-sm text-zinc-500">
                    Nenhuma movimentação encontrada nesta página.
                  </td>
                </tr>
              ) : (
                movements.map((m) => {
                  const variant = norm(m.product_variants) as { sku: string } | null
                  const lot = norm(m.lots) as { lot_code: string } | null
                  return (
                    <tr key={m.id}>
                      <td className="px-4 py-3 text-xs text-zinc-400">{formatDateTimeBR(m.created_at)}</td>
                      <td className="px-4 py-3 font-medium text-zinc-200">{MOVEMENT_TYPE_LABELS[m.movement_type] ?? m.movement_type}</td>
                      <td className="px-4 py-3 font-mono text-xs">
                        <span className="text-[#d4af37]">{variant?.sku}</span> · {lot?.lot_code}
                      </td>
                      <td className="px-4 py-3 font-bold">{m.qty}</td>
                      <td className="px-4 py-3 text-xs text-zinc-400">{m.reference_code ? `${m.reference_code} · ` : ''}{m.reason ?? '—'}</td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
        <PaginationBar
          basePath="/pdv/historico"
          pageParam="page"
          page={page}
          hasNext={hasNext}
          label={`${movements.length} movimentações`}
        />
      </div>
    </div>
  )
}
