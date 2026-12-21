'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { ChevronDown, ChevronUp, PackageCheck, PackageX, ClipboardList, Send } from 'lucide-react'
import { useMutation } from '@/lib/useMutation'
import { createReplenishmentRequestAction } from '@/app/actions/transfers'
import { daysUntilExpiration, formatDateBR } from '@/lib/format'
import { type OpeningCoverageRow } from '@/lib/inventory-coverage'
import { StatusBadge } from '@/components/StatusBadge'
import type { UserLocation } from '@/lib/supabase/auth'

export interface MeuEstoqueVariant {
  id: string
  sku: string
  flavor: string
  productName: string
}

export interface MeuEstoqueBalance {
  location_id: string
  variant_id: string
  lot_id: string
  available_qty: number
  blocked_qty: number
  lot_code: string | null
  expiration_date: string | null
}

export interface PendingTransferRef {
  id: string
  from_location_id: string
  to_location_id: string
}

export type MeuEstoqueTab = 'com_estoque' | 'sem_estoque' | 'inventario_pendente'

export interface ProductStockItem {
  variantId: string
  displayName: string
  totalPhysical: number
  hasApprovedOpening: boolean
  lots: MeuEstoqueBalance[]
}

export function formatProductTitle(productName: string, flavor: string): string {
  const cleanName = productName.trim()
  const cleanFlavor = flavor.trim()
  if (cleanFlavor && cleanFlavor !== 'Padrão' && !cleanName.toLowerCase().includes(cleanFlavor.toLowerCase())) {
    return `${cleanName} — ${cleanFlavor}`
  }
  return cleanName || cleanFlavor
}

export function partitionUnitStock(
  locationId: string,
  variants: MeuEstoqueVariant[],
  balances: MeuEstoqueBalance[],
  openings: OpeningCoverageRow[]
): {
  withStock: ProductStockItem[]
  withoutStock: ProductStockItem[]
  pendingInventory: ProductStockItem[]
} {
  const withStock: ProductStockItem[] = []
  const withoutStock: ProductStockItem[] = []
  const pendingInventory: ProductStockItem[] = []

  if (!locationId) {
    return { withStock, withoutStock, pendingInventory }
  }

  const balancesByVariant = new Map<string, MeuEstoqueBalance[]>()
  for (const b of balances) {
    if (b.location_id !== locationId) continue
    if (b.available_qty <= 0 && b.blocked_qty <= 0) continue
    const list = balancesByVariant.get(b.variant_id)
    if (list) list.push(b)
    else balancesByVariant.set(b.variant_id, [b])
  }

  const openingStateByVariant = new Map<string, { hasApproved: boolean; hasPending: boolean }>()
  for (const o of openings) {
    if (o.location_id !== locationId) continue
    const cur = openingStateByVariant.get(o.variant_id) ?? { hasApproved: false, hasPending: false }
    if (o.status === 'approved') cur.hasApproved = true
    else if (o.status !== 'rejected') cur.hasPending = true
    openingStateByVariant.set(o.variant_id, cur)
  }

  for (const v of variants) {
    const unitBalances = balancesByVariant.get(v.id) ?? []
    let totalPhysical = 0
    for (const r of unitBalances) {
      totalPhysical += r.available_qty + r.blocked_qty
    }
    const opState = openingStateByVariant.get(v.id)
    const hasApprovedOpening = Boolean(opState && opState.hasApproved && !opState.hasPending)
    const item: ProductStockItem = {
      variantId: v.id,
      displayName: formatProductTitle(v.productName, v.flavor),
      totalPhysical,
      hasApprovedOpening,
      lots: [...unitBalances].sort((a, b) =>
        (a.expiration_date ?? '9999-12-31').localeCompare(b.expiration_date ?? '9999-12-31')
      ),
    }

    if (totalPhysical > 0) {
      withStock.push(item)
    } else if (hasApprovedOpening) {
      withoutStock.push(item)
    } else {
      pendingInventory.push(item)
    }
  }

  const byName = (a: ProductStockItem, b: ProductStockItem) => a.displayName.localeCompare(b.displayName, 'pt-BR')
  withStock.sort(byName)
  withoutStock.sort(byName)
  pendingInventory.sort(byName)

  return { withStock, withoutStock, pendingInventory }
}

export function MeuEstoqueClient({
  actorId,
  locations,
  variants,
  balances,
  openings,
  pendingTransfers,
  initialTab = 'com_estoque',
  initialSelectedLocationId,
  initialExpandedVariantId = null,
  initialReplenishVariantId = null,
}: {
  actorId: string
  locations: UserLocation[]
  variants: MeuEstoqueVariant[]
  balances: MeuEstoqueBalance[]
  openings: OpeningCoverageRow[]
  pendingTransfers: PendingTransferRef[]
  initialTab?: MeuEstoqueTab
  initialSelectedLocationId?: string
  initialExpandedVariantId?: string | null
  initialReplenishVariantId?: string | null
}) {
  const { pending, runForm } = useMutation(actorId)
  const pdvLocations = useMemo(() => locations.filter((l) => l.type === 'pdv'), [locations])
  const [selectedLocationId, setSelectedLocationId] = useState<string>(
    initialSelectedLocationId ?? pdvLocations[0]?.id ?? ''
  )
  const [activeTab, setActiveTab] = useState<MeuEstoqueTab>(initialTab)
  const [expandedVariantId, setExpandedVariantId] = useState<string | null>(initialExpandedVariantId)
  const [replenishVariantId, setReplenishVariantId] = useState<string | null>(initialReplenishVariantId)
  const [requestedQty, setRequestedQty] = useState<string>('10')
  const [notes, setNotes] = useState<string>('')
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)

  const selectedLocation = useMemo(
    () => pdvLocations.find((l) => l.id === selectedLocationId) ?? pdvLocations[0] ?? null,
    [pdvLocations, selectedLocationId]
  )

  const { withStock, withoutStock, pendingInventory } = useMemo(
    () => partitionUnitStock(selectedLocation?.id ?? '', variants, balances, openings),
    [selectedLocation, variants, balances, openings]
  )

  const unitPendingTransfersCount = useMemo(() => {
    if (!selectedLocation) return 0
    return pendingTransfers.filter(
      (t) => t.to_location_id === selectedLocation.id || t.from_location_id === selectedLocation.id
    ).length
  }, [pendingTransfers, selectedLocation])

  const replenishTarget = useMemo(
    () => withoutStock.find((item) => item.variantId === replenishVariantId) ?? null,
    [withoutStock, replenishVariantId]
  )

  async function handleReplenishSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!selectedLocation || !replenishTarget) return
    setFeedback(null)

    const qtyNum = Math.floor(Number(requestedQty))
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      setFeedback({ type: 'err', text: 'Informe uma quantidade válida maior que zero.' })
      return
    }

    const fd = new FormData()
    fd.set('pdvLocationId', selectedLocation.id)
    fd.set('variantId', replenishTarget.variantId)
    fd.set('requestedQty', String(qtyNum))
    fd.set('notes', notes.trim())

    const res = await runForm(
      `replenish:${selectedLocation.id}:${replenishTarget.variantId}`,
      fd,
      createReplenishmentRequestAction
    )
    if (res.ok) {
      setFeedback({
        type: 'ok',
        text: `Solicitação de reposição de ${qtyNum} un. para "${replenishTarget.displayName}" enviada à Central.`,
      })
      setReplenishVariantId(null)
      setRequestedQty('10')
      setNotes('')
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Erro ao solicitar reposição.' })
    }
  }

  return (
    <div className="space-y-6">
      {/* Cabeçalho com nome da unidade (e seletor quando houver múltiplos PDVs) + ações principais */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold text-zinc-100">Meu Estoque</h1>
          {pdvLocations.length > 1 ? (
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <label htmlFor="pdv-unit-select" className="text-xs text-zinc-400">
                Unidade:
              </label>
              <select
                id="pdv-unit-select"
                value={selectedLocation?.id ?? ''}
                onChange={(e) => {
                  setSelectedLocationId(e.target.value)
                  setExpandedVariantId(null)
                  setReplenishVariantId(null)
                  setFeedback(null)
                }}
                className="px-3 py-1.5 rounded-lg border border-zinc-700 bg-[#121216] text-sm text-zinc-100"
              >
                {pdvLocations.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.name}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <p className="text-sm text-[#d4af37] font-medium">
              {selectedLocation?.name ?? 'Unidade não vinculada'}
            </p>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          <Link
            href="/pdv/operacoes"
            className="flex-1 sm:flex-none text-center px-4 py-2.5 rounded-lg bg-[#d4af37] hover:bg-[#e5c158] text-zinc-950 font-semibold text-sm transition"
          >
            Registrar Venda
          </Link>
          <Link
            href="/pdv/transferencias"
            className="flex-1 sm:flex-none text-center px-4 py-2.5 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-zinc-100 text-sm font-medium transition"
          >
            Remessas ({unitPendingTransfersCount})
          </Link>
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-sm ${
            feedback.type === 'ok'
              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
              : 'bg-red-500/15 border-red-500/40 text-red-200'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Três abas com contadores */}
      <div
        role="tablist"
        aria-label="Filtros de estoque"
        className="grid grid-cols-3 gap-2 p-1 rounded-xl bg-[#121216] border border-zinc-800"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'com_estoque'}
          onClick={() => setActiveTab('com_estoque')}
          className={`flex items-center justify-center gap-1.5 px-2 sm:px-3 py-2.5 rounded-lg text-xs sm:text-sm font-semibold transition cursor-pointer ${
            activeTab === 'com_estoque'
              ? 'bg-[#d4af37] text-zinc-950'
              : 'text-zinc-300 hover:bg-zinc-800/70'
          }`}
        >
          <PackageCheck className="w-4 h-4 hidden sm:inline shrink-0" />
          <span>Com estoque ({withStock.length})</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'sem_estoque'}
          onClick={() => setActiveTab('sem_estoque')}
          className={`flex items-center justify-center gap-1.5 px-2 sm:px-3 py-2.5 rounded-lg text-xs sm:text-sm font-semibold transition cursor-pointer ${
            activeTab === 'sem_estoque'
              ? 'bg-[#d4af37] text-zinc-950'
              : 'text-zinc-300 hover:bg-zinc-800/70'
          }`}
        >
          <PackageX className="w-4 h-4 hidden sm:inline shrink-0" />
          <span>Sem estoque ({withoutStock.length})</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'inventario_pendente'}
          onClick={() => setActiveTab('inventario_pendente')}
          className={`flex items-center justify-center gap-1.5 px-2 sm:px-3 py-2.5 rounded-lg text-xs sm:text-sm font-semibold transition cursor-pointer ${
            activeTab === 'inventario_pendente'
              ? 'bg-[#d4af37] text-zinc-950'
              : 'text-zinc-300 hover:bg-zinc-800/70'
          }`}
        >
          <ClipboardList className="w-4 h-4 hidden sm:inline shrink-0" />
          <span>Inventário pendente ({pendingInventory.length})</span>
        </button>
      </div>

      {/* Aba 1: Com estoque */}
      {activeTab === 'com_estoque' && (
        <>
          {withStock.length === 0 ? (
            <div className="rounded-2xl border border-zinc-800 bg-[#121216] p-8 text-center space-y-4">
              <p className="text-base font-medium text-zinc-200">
                Nenhum produto com estoque confirmado nesta unidade no momento.
              </p>
              <p className="text-sm text-zinc-400">
                Você pode conferir os produtos sem estoque para solicitar reposição ou acompanhar contagens pendentes.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setActiveTab('sem_estoque')}
                  className="px-4 py-2 rounded-lg bg-[#d4af37] hover:bg-[#e5c158] text-zinc-950 font-semibold text-sm cursor-pointer"
                >
                  Ver sem estoque ({withoutStock.length})
                </button>
                {pendingInventory.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('inventario_pendente')}
                    className="px-4 py-2 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-zinc-200 text-sm font-medium cursor-pointer"
                  >
                    Ver inventário pendente ({pendingInventory.length})
                  </button>
                )}
                <Link
                  href="/pdv/transferencias"
                  className="px-4 py-2 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-zinc-200 text-sm font-medium"
                >
                  Solicitar reposição
                </Link>
              </div>
            </div>
          ) : (
            <div className="divide-y divide-zinc-800/80 rounded-xl border border-zinc-800 bg-[#121216] overflow-hidden">
              {withStock.map((item) => {
                const isExpanded = expandedVariantId === item.variantId
                return (
                  <div key={item.variantId}>
                    <button
                      type="button"
                      onClick={() => setExpandedVariantId(isExpanded ? null : item.variantId)}
                      aria-expanded={isExpanded}
                      className="w-full px-4 py-4 flex items-center justify-between gap-4 text-left hover:bg-zinc-900/50 transition cursor-pointer"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm sm:text-base font-medium text-zinc-100">
                            {item.displayName}
                          </span>
                          {!item.hasApprovedOpening && (
                            <StatusBadge label="Inventário pendente" tone="amber" />
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <div className="text-right">
                          <span className="text-xl sm:text-2xl font-bold text-[#d4af37] tabular-nums">
                            {item.totalPhysical}
                          </span>
                          <span className="ml-1 text-xs text-zinc-400">un.</span>
                        </div>
                        {isExpanded ? (
                          <ChevronUp className="w-4 h-4 text-zinc-400" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-zinc-400" />
                        )}
                      </div>
                    </button>

                    {isExpanded && (
                      <div className="px-4 pb-4 pt-2 bg-zinc-950/60 border-t border-zinc-800/70">
                        <p className="text-xs font-semibold text-zinc-400 uppercase tracking-wider mb-2">
                          Lotes e Validades
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                          {item.lots.map((lot) => {
                            const days = lot.expiration_date ? daysUntilExpiration(lot.expiration_date) : 999
                            const sellable = days < 0 ? 0 : lot.available_qty
                            const unavailable = days < 0 ? lot.available_qty + lot.blocked_qty : lot.blocked_qty
                            return (
                              <div
                                key={lot.lot_id}
                                className="p-3 rounded-lg bg-[#121216] border border-zinc-800 text-xs space-y-1.5"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-mono font-semibold text-zinc-100">
                                    Lote {lot.lot_code ?? '—'}
                                  </span>
                                  {days < 0 && <StatusBadge label="Vencido" tone="red" />}
                                  {days >= 0 && days <= 30 && (
                                    <StatusBadge label={`Vence em ${days}d`} tone="amber" />
                                  )}
                                </div>
                                <div className="text-zinc-400">
                                  Validade: <span className="text-zinc-200">{formatDateBR(lot.expiration_date)}</span>
                                </div>
                                <div className="flex items-center gap-4 pt-1">
                                  <span className="text-emerald-300 font-medium">Apto: {sellable}</span>
                                  {unavailable > 0 && (
                                    <span className="text-amber-300 font-medium">Bloqueado: {unavailable}</span>
                                  )}
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </>
      )}

      {/* Aba 2: Sem estoque (saldo zero confirmado) */}
      {activeTab === 'sem_estoque' && (
        <div className="space-y-4">
          {replenishTarget && selectedLocation && (
            <form
              onSubmit={handleReplenishSubmit}
              className="rounded-xl border border-[#d4af37]/50 bg-[#18181f] p-5 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-[#d4af37]">Solicitar Reposição</h2>
                  <p className="text-xs text-zinc-300 mt-0.5">
                    {replenishTarget.displayName} · {selectedLocation.name}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setReplenishVariantId(null)}
                  className="text-xs text-zinc-400 hover:text-zinc-200 cursor-pointer"
                >
                  Cancelar
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="quick-replenish-qty" className="block text-xs text-zinc-400 mb-1">
                    Quantidade desejada *
                  </label>
                  <input
                    id="quick-replenish-qty"
                    type="number"
                    min="1"
                    required
                    value={requestedQty}
                    onChange={(e) => setRequestedQty(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border text-sm"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="quick-replenish-notes" className="block text-xs text-zinc-400 mb-1">
                    Observação (opcional)
                  </label>
                  <input
                    id="quick-replenish-notes"
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Ex.: Reposição semanal"
                    className="w-full px-3 py-2 rounded-lg border text-sm"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="submit"
                  disabled={pending}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#d4af37] hover:bg-[#e5c158] disabled:opacity-60 text-zinc-950 font-semibold text-sm cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                  {pending ? 'Enviando...' : 'Enviar Solicitação'}
                </button>
              </div>
            </form>
          )}

          {withoutStock.length === 0 ? (
            <div className="rounded-xl border border-zinc-800 bg-[#121216] p-8 text-center text-sm text-zinc-400">
              Nenhum produto com saldo zero confirmado nesta unidade.
            </div>
          ) : (
            <div className="divide-y divide-zinc-800/80 rounded-xl border border-zinc-800 bg-[#121216] overflow-hidden">
              {withoutStock.map((item) => (
                <div
                  key={item.variantId}
                  className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-3"
                >
                  <div>
                    <p className="text-sm sm:text-base font-medium text-zinc-100">{item.displayName}</p>
                    <p className="text-xs text-zinc-400">Saldo confirmado: 0 un.</p>
                  </div>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => {
                      setFeedback(null)
                      setReplenishVariantId(item.variantId)
                      setRequestedQty('10')
                      setNotes('')
                    }}
                    className="px-3.5 py-2 rounded-lg bg-[#d4af37] hover:bg-[#e5c158] disabled:opacity-60 text-zinc-950 font-semibold text-xs sm:text-sm cursor-pointer"
                  >
                    Solicitar reposição
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Aba 3: Inventário pendente (sem contagem aprovada e sem saldo positivo) */}
      {activeTab === 'inventario_pendente' && (
        <>
          {pendingInventory.length === 0 ? (
            <div className="rounded-xl border border-zinc-800 bg-[#121216] p-8 text-center text-sm text-zinc-400">
              Todos os produtos desta unidade já possuem contagem aprovada.
            </div>
          ) : (
            <div className="divide-y divide-zinc-800/80 rounded-xl border border-zinc-800 bg-[#121216] overflow-hidden">
              {pendingInventory.map((item) => (
                <div
                  key={item.variantId}
                  className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-3"
                >
                  <div>
                    <p className="text-sm sm:text-base font-medium text-zinc-100">{item.displayName}</p>
                    <p className="text-xs text-zinc-400">Contagem inicial ainda não confirmada</p>
                  </div>
                  <StatusBadge label="Inventário pendente" tone="amber" />
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}
