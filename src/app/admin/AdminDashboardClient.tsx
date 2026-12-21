'use client'

import { Fragment, useMemo, useState } from 'react'
import { daysUntilExpiration, formatBRL, formatDateBR } from '@/lib/format'
import { locationCoverage } from '@/lib/inventory-coverage'
import { StatusBadge } from '@/components/StatusBadge'

interface LocationRow { id: string; code: string; name: string; type: 'central' | 'pdv' }
interface VariantRow {
  id: string
  product_id?: string
  sku: string
  flavor: string
  presentation: string
  default_min_qty: number
  unit_cost_cents?: number
  products: { name: string; category: string } | null
}
interface BalanceRow {
  location_id: string
  variant_id: string
  lot_id: string
  available_qty: number
  blocked_qty: number
  lots: { lot_code: string; expiration_date: string } | null
}
interface ThresholdRow { location_id: string; variant_id: string; min_qty: number }
interface TransitLine { variant_id: string; lot_id: string; pending_qty: number }
interface OpeningSummary { location_id: string; variant_id: string; status: string }
interface TransferPriceEntry {
  variant_id: string
  location_id: string
  qty: number
  unit_price_cents?: number
  total_cents?: number
}

export function AdminDashboardClient({
  locations,
  variants,
  balances,
  thresholds,
  transitLines,
  openings,
  pendingCountsCount,
  transferPriceEntries = [],
}: {
  locations: LocationRow[]
  variants: VariantRow[]
  balances: BalanceRow[]
  thresholds: ThresholdRow[]
  transitLines: TransitLine[]
  openings: OpeningSummary[]
  pendingCountsCount: number
  transferPriceEntries?: TransferPriceEntry[]
}) {
  const [search, setSearch] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('all')
  const [locationFilter, setLocationFilter] = useState('all')
  const [expandedVariantId, setExpandedVariantId] = useState<string | null>(null)

  const locMap = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations])
  const thresholdMap = useMemo(
    () => new Map(thresholds.map((t) => [`${t.location_id}:${t.variant_id}`, t.min_qty])),
    [thresholds]
  )

  const categories = useMemo(
    () => Array.from(new Set(variants.map((v) => v.products?.category).filter(Boolean) as string[])),
    [variants]
  )

  const variantIds = useMemo(() => variants.map((v) => v.id), [variants])

  const locationsWithoutApprovedOpening = useMemo(() => {
    return locations.filter((l) => !locationCoverage(openings, l.id, variantIds).complete)
  }, [locations, openings, variantIds])

  const { balancesByVariant, sellableByLocVariant, transitByVariant, completeOpeningSet } = useMemo(() => {
    const byVar = new Map<string, BalanceRow[]>()
    const sellableMap = new Map<string, number>()

    for (const b of balances) {
      const list = byVar.get(b.variant_id)
      if (list) list.push(b)
      else byVar.set(b.variant_id, [b])

      const days = b.lots ? daysUntilExpiration(b.lots.expiration_date) : 999
      if (days >= 0 && b.available_qty > 0) {
        const key = `${b.location_id}:${b.variant_id}`
        sellableMap.set(key, (sellableMap.get(key) ?? 0) + b.available_qty)
      }
    }

    const transitMap = new Map<string, number>()
    for (const t of transitLines) {
      transitMap.set(t.variant_id, (transitMap.get(t.variant_id) ?? 0) + t.pending_qty)
    }

    const openingAgg = new Map<string, { hasApproved: boolean; hasPending: boolean }>()
    for (const o of openings) {
      const key = `${o.location_id}:${o.variant_id}`
      const cur = openingAgg.get(key) ?? { hasApproved: false, hasPending: false }
      if (o.status === 'approved') cur.hasApproved = true
      else if (o.status !== 'rejected') cur.hasPending = true
      openingAgg.set(key, cur)
    }
    const completeSet = new Set<string>()
    for (const [key, state] of openingAgg) {
      if (state.hasApproved && !state.hasPending) completeSet.add(key)
    }

    return {
      balancesByVariant: byVar,
      sellableByLocVariant: sellableMap,
      transitByVariant: transitMap,
      completeOpeningSet: completeSet,
    }
  }, [balances, transitLines, openings])

  const scopeLocations = useMemo(
    () => locations.filter((l) => locationFilter === 'all' || l.id === locationFilter),
    [locations, locationFilter]
  )
  const centralScopeCount = useMemo(
    () => scopeLocations.filter((l) => l.type === 'central').length,
    [scopeLocations]
  )
  const pdvScopeCount = useMemo(
    () => scopeLocations.filter((l) => l.type === 'pdv').length,
    [scopeLocations]
  )

  const pendingOpeningsCount = useMemo(
    () => openings.filter((o) => o.status !== 'approved' && o.status !== 'rejected').length,
    [openings]
  )

  // KPIs globais (sempre consolidado oficial)
  const kpis = useMemo(() => {
    let centralPhysical = 0
    let pdvPhysical = 0
    let sellable = 0

    for (const b of balances) {
      const loc = locMap.get(b.location_id)
      const phys = b.available_qty + b.blocked_qty
      if (loc?.type === 'central') centralPhysical += phys
      else if (loc?.type === 'pdv') pdvPhysical += phys

      const expired = b.lots ? daysUntilExpiration(b.lots.expiration_date) < 0 : false
      if (!expired) sellable += b.available_qty
    }

    const transit = transitLines.reduce((acc, t) => acc + t.pending_qty, 0)
    const totalPhysical = centralPhysical + pdvPhysical + transit

    return { totalPhysical, sellable, centralPhysical, pdvPhysical, transit }
  }, [balances, locMap, transitLines])

  const filteredVariants = useMemo(() => {
    const q = search.trim().toLowerCase()
    return variants.filter((v) => {
      if (categoryFilter !== 'all' && v.products?.category !== categoryFilter) return false
      if (
        q &&
        !v.sku.toLowerCase().includes(q) &&
        !v.flavor.toLowerCase().includes(q) &&
        !(v.products?.name ?? '').toLowerCase().includes(q)
      ) {
        return false
      }
      return true
    })
  }, [variants, search, categoryFilter])

  const isFiltered = locationFilter !== 'all' || categoryFilter !== 'all' || search.trim() !== ''

  // Médias ponderadas de repasse aos PDVs por SKU e por Produto
  const { skuTransferStats, productTransferStats } = useMemo(() => {
    const skuMap = new Map<string, { qty: number; totalCents: number }>()
    const prodMap = new Map<string, { name: string; qty: number; totalCents: number }>()
    const variantById = new Map(variants.map((v) => [v.id, v]))

    for (const entry of transferPriceEntries) {
      if (locationFilter !== 'all' && entry.location_id !== locationFilter) continue
      const entryTotalCents = entry.total_cents ?? entry.qty * (entry.unit_price_cents ?? 0)
      const prevSku = skuMap.get(entry.variant_id) ?? { qty: 0, totalCents: 0 }
      prevSku.qty += entry.qty
      prevSku.totalCents += entryTotalCents
      skuMap.set(entry.variant_id, prevSku)

      const variant = variantById.get(entry.variant_id)
      const prodKey = variant?.product_id ?? variant?.products?.name ?? entry.variant_id
      const prodName = variant?.products?.name ?? variant?.sku ?? 'Produto'
      const prevProd = prodMap.get(prodKey) ?? { name: prodName, qty: 0, totalCents: 0 }
      prevProd.qty += entry.qty
      prevProd.totalCents += entryTotalCents
      prodMap.set(prodKey, prevProd)
    }

    return {
      skuTransferStats: skuMap,
      productTransferStats: Array.from(prodMap.values()).sort((a, b) => a.name.localeCompare(b.name)),
    }
  }, [transferPriceEntries, variants, locationFilter])

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-zinc-100">Painel Administrativo OXIUM</h1>
        <p className="text-sm text-zinc-400">Visão consolidada da Central, PDVs, trânsito e disponibilidade real para venda.</p>
      </div>

      {/* Avisos de pendências de abertura/contagem */}
      {(locationsWithoutApprovedOpening.length > 0 || pendingOpeningsCount > 0 || pendingCountsCount > 0) && (
        <div className="p-4 rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-200 text-sm space-y-1">
          <p className="font-semibold">Atenção: Consolidado parcial ou contagens pendentes</p>
          {locationsWithoutApprovedOpening.length > 0 && (
            <p className="text-xs">
              Locais com abertura incompleta ({locationsWithoutApprovedOpening.map((l) => l.code).join(', ')}):
              o consolidado inclui somente quantidades confirmadas; ainda há SKUs ou contagens pendentes nesses locais.
            </p>
          )}
          {(pendingOpeningsCount > 0 || pendingCountsCount > 0) && (
            <p className="text-xs">
              Há {pendingOpeningsCount} registro(s) de abertura e {pendingCountsCount} contagem(ns) aguardando conferência/aprovação.
            </p>
          )}
        </div>
      )}

      {/* Cartões KPI */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="rounded-xl border border-zinc-800 bg-[#121216] p-4">
          <span className="text-xs text-zinc-400">Estoque físico confirmado</span>
          <p className="text-2xl font-bold text-zinc-100 mt-1">{kpis.totalPhysical}</p>
          <span className="text-[11px] text-zinc-500">Central + PDVs + Trânsito</span>
        </div>
        <div className="rounded-xl border border-[#d4af37]/40 bg-[#121216] p-4">
          <span className="text-xs text-[#d4af37]">Disponível para venda</span>
          <p className="text-2xl font-bold text-[#d4af37] mt-1">{kpis.sellable}</p>
          <span className="text-[11px] text-zinc-500">Exclui trânsito e bloqueados</span>
        </div>
        <div className="rounded-xl border border-zinc-800 bg-[#121216] p-4">
          <span className="text-xs text-zinc-400">Central</span>
          <p className="text-2xl font-bold text-zinc-100 mt-1">{kpis.centralPhysical}</p>
          <span className="text-[11px] text-zinc-500">Físico confirmado</span>
        </div>
        <div className="rounded-xl border border-zinc-800 bg-[#121216] p-4">
          <span className="text-xs text-zinc-400">PDVs</span>
          <p className="text-2xl font-bold text-zinc-100 mt-1">{kpis.pdvPhysical}</p>
          <span className="text-[11px] text-zinc-500">Físico nos parceiros</span>
        </div>
        <div className="rounded-xl border border-zinc-800 bg-[#121216] p-4 col-span-2 lg:col-span-1">
          <span className="text-xs text-zinc-400">Em trânsito</span>
          <p className="text-2xl font-bold text-sky-300 mt-1">{kpis.transit}</p>
          <span className="text-[11px] text-zinc-500">Não disponível p/ venda</span>
        </div>
      </div>

      <p className="text-xs text-zinc-400">Os cartões acima mostram sempre o consolidado geral. Os filtros abaixo afetam apenas a tabela e o detalhamento.</p>
      {/* Filtros */}
      <div className="rounded-xl border border-zinc-800 bg-[#121216] p-4 flex flex-wrap gap-3 items-center">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar por SKU, produto ou sabor..."
          className="flex-1 min-w-[200px] px-3 py-2 rounded-lg border text-sm"
        />
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="px-3 py-2 rounded-lg border text-sm"
        >
          <option value="all">Todas as categorias</option>
          {categories.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
        <select
          value={locationFilter}
          onChange={(e) => setLocationFilter(e.target.value)}
          className="px-3 py-2 rounded-lg border text-sm"
        >
          <option value="all">Todos os locais (Consolidado)</option>
          {locations.map((l) => (
            <option key={l.id} value={l.id}>{l.code} — {l.name}</option>
          ))}
        </select>
        {isFiltered && (
          <StatusBadge
            label={
              locationFilter !== 'all'
                ? `Recorte: ${locMap.get(locationFilter)?.code}`
                : 'Recorte filtrado'
            }
            tone="gold"
          />
        )}
      </div>

      {/* Tabela por SKU */}
      <div className="rounded-xl border border-zinc-800 bg-[#121216] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-zinc-900/80 text-zinc-400 text-xs uppercase">
              <tr>
                <th className="px-4 py-3">SKU / Produto</th>
                <th className="px-4 py-3">Central</th>
                <th className="px-4 py-3">PDVs</th>
                <th className="px-4 py-3">Trânsito</th>
                <th className="px-4 py-3">Consolidado</th>
                <th className="px-4 py-3">Disponível</th>
                <th className="px-4 py-3">Média Repasse</th>
                <th className="px-4 py-3">Alertas</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/80">
              {filteredVariants.map((v) => {
                const rawBalances = balancesByVariant.get(v.id) ?? []
                const vBalances =
                  locationFilter === 'all'
                    ? rawBalances
                    : rawBalances.filter((b) => b.location_id === locationFilter)

                let central = 0
                let pdvs = 0
                let avail = 0
                let hasExpiringSoon = false
                let hasExpired = false
                let hasBelowMin = false

                for (const b of vBalances) {
                  const loc = locMap.get(b.location_id)
                  const phys = b.available_qty + b.blocked_qty
                  if (loc?.type === 'central') central += phys
                  else if (loc?.type === 'pdv') pdvs += phys

                  const days = b.lots ? daysUntilExpiration(b.lots.expiration_date) : 999
                  if (days < 0 && phys > 0) hasExpired = true
                  if (days >= 0 && days <= 30 && phys > 0) hasExpiringSoon = true
                  if (days >= 0) avail += b.available_qty
                }

                let centralComplete = true
                let pdvComplete = true
                let inventoryPending = false

                for (const loc of scopeLocations) {
                  const locSellable = sellableByLocVariant.get(`${loc.id}:${v.id}`) ?? 0
                  const minQty = thresholdMap.get(`${loc.id}:${v.id}`) ?? v.default_min_qty
                  if (locSellable < minQty) hasBelowMin = true

                  const complete = completeOpeningSet.has(`${loc.id}:${v.id}`)
                  if (!complete) {
                    inventoryPending = true
                    if (loc.type === 'central') centralComplete = false
                    else pdvComplete = false
                  }
                }

                const transit = locationFilter === 'all' ? transitByVariant.get(v.id) ?? 0 : 0
                const consolidated = central + pdvs + transit
                const isExpanded = expandedVariantId === v.id

                return (
                  <Fragment key={v.id}>
                    <tr
                      onClick={() => setExpandedVariantId(isExpanded ? null : v.id)}
                      className="hover:bg-zinc-900/50 cursor-pointer"
                    >
                      <td className="px-4 py-3">
                        <span className="font-mono font-bold text-[#d4af37]">{v.sku}</span>
                        <div className="font-medium text-zinc-100">{v.products?.name} — {v.flavor}</div>
                        <div className="text-xs text-zinc-400">{v.presentation} · {v.products?.category}</div>
                      </td>
                      <td className="px-4 py-3">{centralScopeCount === 0 ? '—' : central === 0 && !centralComplete ? 'Inventário pendente' : central}</td>
                      <td className="px-4 py-3">{pdvScopeCount === 0 ? '—' : pdvs === 0 && !pdvComplete ? 'Inventário pendente' : pdvs}</td>
                      <td className="px-4 py-3 text-sky-300">{transit}</td>
                      <td className="px-4 py-3 font-semibold">{consolidated === 0 && inventoryPending ? 'Inventário pendente' : consolidated}</td>
                      <td className="px-4 py-3 font-bold text-[#d4af37]">{avail === 0 && inventoryPending ? 'Inventário pendente' : avail}</td>
                      <td className="px-4 py-3 text-xs">
                        {(() => {
                          const st = skuTransferStats.get(v.id)
                          if (!st || st.qty === 0) return <span className="text-zinc-500">—</span>
                          const avgCents = Math.round(st.totalCents / st.qty)
                          return (
                            <div>
                              <div className="font-semibold text-zinc-100">{formatBRL(avgCents)}</div>
                              <div className="text-zinc-400">{st.qty} un. repassadas</div>
                            </div>
                          )
                        })()}
                      </td>
                      <td className="px-4 py-3 space-x-1 space-y-1">
                        {inventoryPending && <StatusBadge label="Inventário parcial / pendente" tone="amber" />}
                        {hasBelowMin && <StatusBadge label="Abaixo do mínimo" tone="red" />}
                        {hasExpired && <StatusBadge label="Lote vencido" tone="red" />}
                        {hasExpiringSoon && <StatusBadge label="Validade ≤ 30d" tone="amber" />}
                        {!inventoryPending && !hasBelowMin && !hasExpired && !hasExpiringSoon && <StatusBadge label="Normal" tone="green" />}
                      </td>
                    </tr>
                    {isExpanded && (
                      <tr className="bg-zinc-950/70">
                        <td colSpan={8} className="px-6 py-4">
                          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                            <p className="text-xs font-semibold text-zinc-300">
                              Detalhamento por Local e Lote — {v.sku}
                            </p>
                            {typeof v.unit_cost_cents === 'number' && (
                              <span className="text-xs text-zinc-400">
                                Custo unitário cadastrado: <strong className="text-zinc-200">{formatBRL(v.unit_cost_cents)}</strong>
                              </span>
                            )}
                          </div>
                          {vBalances.filter((b) => b.available_qty > 0 || b.blocked_qty > 0).length === 0 ? (
                            <p className="text-xs text-zinc-500">Sem saldo confirmado nos locais selecionados.</p>
                          ) : (
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                              {vBalances
                                .filter((b) => b.available_qty > 0 || b.blocked_qty > 0)
                                .map((b, idx) => {
                                  const loc = locMap.get(b.location_id)
                                  const days = b.lots ? daysUntilExpiration(b.lots.expiration_date) : 999
                                  return (
                                    <div key={idx} className="p-3 rounded-lg bg-zinc-900 border border-zinc-800 text-xs space-y-1">
                                      <div className="font-semibold text-zinc-100">{loc?.code} — {loc?.name}</div>
                                      <div className="text-zinc-400">
                                        Lote: <span className="font-mono text-zinc-200">{b.lots?.lot_code}</span> · Val: {formatDateBR(b.lots?.expiration_date)}
                                      </div>
                                      <div className="flex gap-3 pt-1">
                                        <span className="text-emerald-300">Apto: {days < 0 ? 0 : b.available_qty}</span>
                                        <span className="text-amber-300">Bloq/Indisp: {days < 0 ? b.available_qty + b.blocked_qty : b.blocked_qty}</span>
                                      </div>
                                    </div>
                                  )
                                })}
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Média de Repasse por Produto */}
      <div className="rounded-xl border border-zinc-800 bg-[#121216] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-zinc-800">
          <h2 className="text-sm font-semibold text-[#d4af37]">Média Ponderada de Repasse aos PDVs (por Produto / Unidade Total)</h2>
          <p className="text-xs text-zinc-400">
            Considera remessas Central → PDV despachadas/entregues com valor unitário de repasse informado (descontando retornos e baixas).
          </p>
        </div>
        {productTransferStats.length === 0 ? (
          <div className="p-5 text-xs text-zinc-500">
            Nenhuma remessa com valor unitário de repasse despachada até o momento. Ao propor transferências em /admin/transferencias, informe o campo &quot;Repasse/un. R$&quot; para acompanhar a média por produto aqui.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-zinc-900/80 text-zinc-400 text-xs uppercase">
                <tr>
                  <th className="px-4 py-3">Produto</th>
                  <th className="px-4 py-3">Unidades Repassadas</th>
                  <th className="px-4 py-3">Total Negociado</th>
                  <th className="px-4 py-3">Média por Unidade</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/80">
                {productTransferStats.map((ps) => (
                  <tr key={ps.name}>
                    <td className="px-4 py-3 font-medium text-zinc-100">{ps.name}</td>
                    <td className="px-4 py-3">{ps.qty} un.</td>
                    <td className="px-4 py-3 text-zinc-200">{formatBRL(ps.totalCents)}</td>
                    <td className="px-4 py-3 font-bold text-[#d4af37]">{formatBRL(Math.round(ps.totalCents / ps.qty))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
