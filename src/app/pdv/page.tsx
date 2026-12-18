import { assertQueriesSucceeded } from '@/lib/query-errors'
import { createClient } from '@/lib/supabase/server'
import { requireAuth } from '@/lib/supabase/auth'
import { daysUntilExpiration, formatDateBR, formatBRL } from '@/lib/format'
import { isSkuCountComplete } from '@/lib/inventory-coverage'
import { StatusBadge } from '@/components/StatusBadge'
import Link from 'next/link'

export default async function PdvHomePage() {
  const ctx = await requireAuth()
  const supabase = await createClient()
  const locIds = ctx.locations.map((l) => l.id)

  const queryResults = await Promise.all([
    supabase
      .from('inventory_balances')
      .select('location_id, variant_id, lot_id, available_qty, blocked_qty, lots(lot_code, expiration_date), product_variants(sku, flavor, presentation, reference_price_cents, default_min_qty, products(name))')
      .in('location_id', locIds),
    supabase.from('product_variants').select('id, sku, flavor, presentation, default_min_qty, products(name)').eq('active', true).order('sku'),
    supabase.from('location_sku_thresholds').select('location_id, variant_id, min_qty').in('location_id', locIds),
    supabase.from('opening_inventories').select('location_id, variant_id, status').in('location_id', locIds),
    supabase
      .from('transfers')
      .select('id, code, status')
      .or(`to_location_id.in.(${locIds.join(',')}),from_location_id.in.(${locIds.join(',')})`)
      .in('status', ['awaiting_acceptance', 'in_transit', 'partial_receipt']),
  ])
  assertQueriesSucceeded(queryResults)
  const [
    { data: balances },
    { data: variants },
    { data: thresholds },
    { data: openings },
    { data: pendingTransfers },
  ] = queryResults

  const norm = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? v[0] ?? null : v)
  const thresholdMap = new Map<string, number>()
  for (const t of thresholds ?? []) thresholdMap.set(`${t.location_id}:${t.variant_id}`, t.min_qty)

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-zinc-100">Meu Estoque</h1>
          <p className="text-sm text-zinc-400">
            Unidade(s): {ctx.locations.map((l) => `${l.code} — ${l.name}`).join(', ')}
          </p>
        </div>
        <div className="flex gap-2">
          <Link
            href="/pdv/operacoes"
            className="px-4 py-2 rounded-lg bg-[#d4af37] hover:bg-[#e5c158] text-zinc-950 font-semibold text-sm"
          >
            Registrar Venda
          </Link>
          <Link
            href="/pdv/transferencias"
            className="px-4 py-2 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-zinc-100 text-sm font-medium"
          >
            Remessas ({pendingTransfers?.length ?? 0})
          </Link>
        </div>
      </div>

      {/* Resumo por SKU na unidade */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {ctx.locations.map((loc) =>
          (variants ?? []).map((v) => {
            const rows = (balances ?? []).filter((b) => b.location_id === loc.id && b.variant_id === v.id)
            const sellable = rows.reduce((acc, r) => {
              const lot = norm(r.lots) as { expiration_date: string } | null
              if (lot && daysUntilExpiration(lot.expiration_date) < 0) return acc
              return acc + r.available_qty
            }, 0)
            const totalPhysical = rows.reduce((acc, r) => acc + r.available_qty + r.blocked_qty, 0)
            const minQty = thresholdMap.get(`${loc.id}:${v.id}`) ?? v.default_min_qty
            const hasApprovedOpening = isSkuCountComplete(openings ?? [], loc.id, v.id)
            const isLow = sellable < minQty

            return (
              <div key={`${loc.id}-${v.id}`} className="rounded-xl border border-zinc-800 bg-[#121216] p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-bold text-[#d4af37]">{v.sku}</span>
                  {!hasApprovedOpening ? (
                    <StatusBadge label="Inventário pendente" tone="amber" />
                  ) : isLow ? (
                    <StatusBadge label={`Abaixo do mínimo (${minQty})`} tone="red" />
                  ) : (
                    <StatusBadge label="Estoque adequado" tone="green" />
                  )}
                </div>
                <div className="text-sm font-medium text-zinc-100">
                  {((norm(v.products) as { name?: string } | null)?.name ?? v.flavor)}
                  {v.flavor && v.flavor !== 'Padrão' ? ` — ${v.flavor}` : ''}
                </div>
                <div className="text-xs text-zinc-400">{v.presentation} · {loc.code}</div>
                <div className="pt-2 flex items-baseline justify-between border-t border-zinc-800">
                  <div>
                    <span className="text-xs text-zinc-400 block">Disponível p/ venda</span>
                    <span className="text-2xl font-bold text-zinc-100">{sellable === 0 && !hasApprovedOpening ? 'Pendente' : sellable}</span>
                  </div>
                  <div className="text-right">
                    <span className="text-xs text-zinc-400 block">Físico total</span>
                    <span className="text-base font-semibold text-zinc-300">{totalPhysical === 0 && !hasApprovedOpening ? 'Pendente' : totalPhysical}</span>
                  </div>
                </div>
              </div>
            )
          })
        )}
      </div>

      {/* Detalhamento por Lote */}
      <div className="rounded-xl border border-zinc-800 bg-[#121216] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-zinc-800">
          <h2 className="text-sm font-semibold text-zinc-200">Saldos por Lote e Validade</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-zinc-900/80 text-zinc-400 text-xs uppercase">
              <tr>
                <th className="px-4 py-3">SKU</th>
                <th className="px-4 py-3">Lote</th>
                <th className="px-4 py-3">Validade</th>
                <th className="px-4 py-3">Vendável</th>
                <th className="px-4 py-3">Bloqueado</th>
                <th className="px-4 py-3">Preço Ref.</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/80">
              {(balances ?? [])
                .filter((b) => b.available_qty > 0 || b.blocked_qty > 0)
                .map((b, idx) => {
                  const lot = norm(b.lots) as { lot_code: string; expiration_date: string } | null
                  const variant = norm(b.product_variants) as {
                    sku: string
                    flavor: string
                    reference_price_cents: number
                    products?: { name: string } | Array<{ name: string }> | null
                  } | null
                  const prodName = norm(variant?.products ?? null)?.name
                  const days = lot ? daysUntilExpiration(lot.expiration_date) : 999
                  const sellable = days < 0 ? 0 : b.available_qty
                  const unavailable = days < 0 ? b.available_qty + b.blocked_qty : b.blocked_qty

                  return (
                    <tr key={idx}>
                      <td className="px-4 py-3">
                        <span className="font-mono text-[#d4af37] font-semibold">{variant?.sku}</span>
                        <div className="text-xs text-zinc-400">
                          {prodName ?? variant?.flavor}
                          {prodName && variant?.flavor && variant.flavor !== 'Padrão' ? ` — ${variant.flavor}` : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-zinc-200">{lot?.lot_code}</td>
                      <td className="px-4 py-3">
                        <div>{formatDateBR(lot?.expiration_date)}</div>
                        {days < 0 && <StatusBadge label="Vencido" tone="red" />}
                        {days >= 0 && days <= 30 && <StatusBadge label={`Vence em ${days}d`} tone="amber" />}
                      </td>
                      <td className="px-4 py-3 font-bold text-emerald-300">{sellable}</td>
                      <td className="px-4 py-3 text-amber-300">{unavailable}</td>
                      <td className="px-4 py-3 text-zinc-300">{formatBRL(variant?.reference_price_cents)}</td>
                    </tr>
                  )
                })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
