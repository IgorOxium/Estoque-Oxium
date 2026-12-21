'use client'

import { useState } from 'react'
import { useMutation } from '@/lib/useMutation'
import {
  centralEntryAction,
  upsertOpeningInventoryAction,
  approveOpeningInventoryAction,
  regularizeOpeningLotAction,
  approveInventoryCountAction,
  releaseBlockedStockAction,
  createCompensatingAdjustmentAction,
} from '@/app/actions/inventory'
import { formatDateBR, formatDateTimeBR, OPENING_STATUS_LABELS, MOVEMENT_TYPE_LABELS, formatVariantLabel } from '@/lib/format'
import { locationCoverage } from '@/lib/inventory-coverage'
import { StatusBadge } from '@/components/StatusBadge'

interface SimpleLoc { id: string; code: string; name: string; type: string }
interface SimpleVar { id: string; sku: string; flavor: string; presentation: string; products?: { name?: string | null } | Array<{ name?: string | null }> | null }
interface SimpleLot { id: string; variant_id: string; lot_code: string; expiration_date: string }

interface OpeningRow {
  id: string
  location_id: string
  variant_id: string
  lot_id: string | null
  is_unidentified_lot: boolean
  is_blocked: boolean
  block_reason: string | null
  estimated_qty: number | null
  counted_qty: number | null
  status: string
  notes: string | null
  locations: { code: string; name: string } | null
  product_variants: { sku: string; flavor: string } | null
  lots: { lot_code: string; expiration_date: string } | null
}

interface CountRow {
  id: string
  location_id: string
  variant_id: string
  lot_id: string | null
  is_unidentified_lot: boolean
  exception_type: string
  reference_available_qty: number
  reference_blocked_qty: number
  counted_available_qty: number
  counted_blocked_qty: number
  status: string
  reason: string | null
  counted_at: string
  locations: { code: string; name: string } | null
  product_variants: { sku: string; flavor: string } | null
  lots: { lot_code: string; expiration_date: string } | null
}

interface BlockedRow {
  id: string
  location_id: string
  lot_id: string
  blocked_qty: number
  locations: { code: string; name: string } | null
  product_variants: { sku: string; flavor: string } | null
  lots: { lot_code: string; expiration_date: string } | null
}

interface MovementRow {
  id: string
  movement_type: string
  qty: number
  available_delta: number
  blocked_delta: number
  reference_code: string | null
  reason: string | null
  created_at: string
  locations: { code: string; name: string } | null
  product_variants: { sku: string } | null
  lots: { lot_code: string } | null
}

export function InventarioClient({
  actorId,
  locations,
  variants,
  lots,
  openingCoverageRows,
  openings,
  counts,
  blockedBalances,
  movements,
  openingsPagination,
  countsPagination,
  movementsPagination,
}: {
  actorId: string
  locations: SimpleLoc[]
  variants: SimpleVar[]
  lots: SimpleLot[]
  openingCoverageRows?: Array<{ location_id: string; variant_id: string; status: string }>
  openings: OpeningRow[]
  counts: CountRow[]
  blockedBalances: BlockedRow[]
  movements: MovementRow[]
  openingsPagination?: React.ReactNode
  countsPagination?: React.ReactNode
  movementsPagination?: React.ReactNode
}) {
  const { pending, run, runForm } = useMutation(actorId)
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)
  const [selectedVariantOpening, setSelectedVariantOpening] = useState<string>('')
  const [regularizeId, setRegularizeId] = useState<string | null>(null)
  const [editingOpening, setEditingOpening] = useState<OpeningRow | null>(null)

  async function onCentralEntry(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setFeedback(null)
    const form = e.currentTarget
    const fd = new FormData(form)
    const res = await runForm('centralEntryAction', fd, centralEntryAction)
    if (res.ok) {
      setFeedback({ type: 'ok', text: 'Entrada na Central registrada com sucesso.' })
      form.reset()
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Erro ao registrar entrada.' })
    }
  }

  async function onOpeningSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setFeedback(null)
    const form = e.currentTarget
    const fd = new FormData(form)
    const res = await runForm('upsertOpeningInventoryAction', fd, upsertOpeningInventoryAction)
    if (res.ok) {
      setFeedback({ type: 'ok', text: 'Registro de abertura salvo.' })
      setEditingOpening(null)
      setSelectedVariantOpening('')
      form.reset()
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Erro ao salvar abertura.' })
    }
  }

  async function onApproveOpening(id: string) {
    setFeedback(null)
    const res = await run(`opening:${id}`, { id }, (key) => approveOpeningInventoryAction(id, key))
    if (res.ok) {
      setFeedback({ type: 'ok', text: 'Abertura aprovada e saldo oficial atualizado.' })
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Erro ao aprovar abertura.' })
    }
  }

  async function onRegularize(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setFeedback(null)
    const form = e.currentTarget
    const fd = new FormData(form)
    const res = await runForm('regularizeOpeningLotAction', fd, regularizeOpeningLotAction)
    if (res.ok) {
      setFeedback({ type: 'ok', text: 'Lote regularizado. Agora você pode aprovar a abertura.' })
      setRegularizeId(null)
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Erro ao regularizar lote.' })
    }
  }

  async function onApproveCount(id: string) {
    setFeedback(null)
    const res = await run(`count:${id}`, { id }, (key) => approveInventoryCountAction(id, key))
    if (res.ok) {
      setFeedback({ type: 'ok', text: 'Contagem aprovada e ajuste auditado lançado.' })
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Erro ao aprovar contagem.' })
    }
  }

  async function onReleaseBlocked(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setFeedback(null)
    const form = e.currentTarget
    const fd = new FormData(form)
    const res = await runForm('releaseBlockedStockAction', fd, releaseBlockedStockAction)
    if (res.ok) {
      setFeedback({ type: 'ok', text: 'Estoque bloqueado liberado para venda.' })
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Erro ao liberar estoque.' })
    }
  }

  async function onCompensate(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setFeedback(null)
    const form = e.currentTarget
    const fd = new FormData(form)
    const res = await runForm('createCompensatingAdjustmentAction', fd, createCompensatingAdjustmentAction)
    if (res.ok) {
      setFeedback({ type: 'ok', text: 'Movimento compensatório registrado.' })
      form.reset()
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Erro ao compensar movimento.' })
    }
  }

  const filteredOpeningLots = lots.filter((l) => !selectedVariantOpening || l.variant_id === selectedVariantOpening)

  return (
    <fieldset disabled={pending} className="space-y-8 min-w-0">
      <div>
        <h1 className="text-2xl font-bold text-zinc-100">Entradas, Abertura e Inventário</h1>
        <p className="text-sm text-zinc-400">Registre entradas na Central, abertura por local/SKU/lote e aprove contagens e liberações.</p>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-lg border text-sm ${
            feedback.type === 'ok'
              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
              : 'bg-red-500/15 border-red-500/40 text-red-200'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Cobertura da Abertura por Local */}
      <div className="rounded-xl border border-zinc-800 bg-[#121216] p-5">
        <h2 className="text-sm font-semibold text-zinc-200 mb-3">Cobertura da Abertura por Local</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {locations.map((loc) => {
            const coverageRows = openingCoverageRows ?? openings
            const locOps = coverageRows.filter((o) => o.location_id === loc.id)
            const coverage = locationCoverage(coverageRows, loc.id, variants.map((v) => v.id))
            const approved = coverage.confirmed
            const pending = locOps.filter((o) => o.status !== 'approved' && o.status !== 'rejected').length
            return (
              <div key={loc.id} className="p-3 rounded-lg bg-zinc-900/70 border border-zinc-800">
                <div className="text-xs font-mono text-[#d4af37]">{loc.code}</div>
                <div className="text-sm font-medium text-zinc-100 truncate">{loc.name}</div>
                <div className="mt-2 flex items-center gap-2 text-xs">
                  {locOps.length === 0 ? (
                    <StatusBadge label="Inventário pendente" tone="amber" />
                  ) : !coverage.complete || pending > 0 ? (
                    <StatusBadge label={`${approved}/${coverage.total} SKUs confirmados · ${pending} registros pendentes`} tone="gold" />
                  ) : (
                    <StatusBadge label={`Abertura concluída (${approved} SKUs)`} tone="green" />
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Entrada na Central */}
        <form onSubmit={onCentralEntry} className="rounded-xl border border-zinc-800 bg-[#121216] p-5 space-y-4">
          <h2 className="text-base font-semibold text-[#d4af37]">Entrada na Central (Compra / Produção)</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs text-zinc-400 mb-1">SKU *</label>
              <select name="variantId" required className="w-full px-3 py-2 rounded-lg border text-sm">
                <option value="">Selecione</option>
                {variants.map((v) => (
                  <option key={v.id} value={v.id}>
                    {formatVariantLabel(v)} ({v.presentation})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Código do Lote *</label>
              <input name="lotCode" required placeholder="LOTE-2026-02" className="w-full px-3 py-2 rounded-lg border text-sm uppercase" />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Validade *</label>
              <input name="expirationDate" type="date" required className="w-full px-3 py-2 rounded-lg border text-sm" />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Quantidade (un.) *</label>
              <input name="qty" type="number" min="1" required className="w-full px-3 py-2 rounded-lg border text-sm" />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Referência (NF / Ordem)</label>
              <input name="referenceCode" placeholder="NF-12345" className="w-full px-3 py-2 rounded-lg border text-sm" />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs text-zinc-400 mb-1">Observação</label>
              <input name="notes" placeholder="Recebimento fornecedor" className="w-full px-3 py-2 rounded-lg border text-sm" />
            </div>
          </div>
          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-[#d4af37] hover:bg-[#e5c158] text-zinc-950 font-semibold text-sm cursor-pointer"
          >
            Registrar Entrada na Central
          </button>
        </form>

        {/* Abertura de Inventário */}
        <form id="opening-form" key={editingOpening?.id ?? 'new'} onSubmit={onOpeningSubmit} className="rounded-xl border border-zinc-800 bg-[#121216] p-5 space-y-4">
          <h2 className="text-base font-semibold text-[#d4af37]">{editingOpening ? 'Conferir Abertura Existente' : 'Registrar Abertura (Local / SKU / Lote)'}</h2>
          <input type="hidden" name="openingId" value={editingOpening?.id ?? ''} />
          {editingOpening && <><input type="hidden" name="locationId" value={editingOpening.location_id} /><input type="hidden" name="variantId" value={editingOpening.variant_id} /></>}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Local *</label>
              <select name="locationId" defaultValue={editingOpening?.location_id ?? ''} disabled={Boolean(editingOpening)} required className="w-full px-3 py-2 rounded-lg border text-sm">
                <option value="">Selecione</option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>{l.code} — {l.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">SKU *</label>
              <select
                name="variantId"
                disabled={Boolean(editingOpening)}
                required
                value={selectedVariantOpening}
                onChange={(e) => setSelectedVariantOpening(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border text-sm"
              >
                <option value="">Selecione</option>
                {variants.map((v) => (
                  <option key={v.id} value={v.id}>{formatVariantLabel(v)}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Lote (opcional se zero ou sem identif.)</label>
              <select name="lotId" defaultValue={editingOpening?.lot_id ?? ''} className="w-full px-3 py-2 rounded-lg border text-sm">
                <option value="">Sem lote / Zero</option>
                {filteredOpeningLots.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.lot_code} (val. {formatDateBR(l.expiration_date)})
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Estimado (pend.)</label>
                <input defaultValue={editingOpening?.estimated_qty ?? ''} name="estimatedQty" type="number" min="0" className="w-full px-3 py-2 rounded-lg border text-sm" />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Contado (aceita 0)</label>
                <input defaultValue={editingOpening?.counted_qty ?? ''} name="countedQty" type="number" min="0" className="w-full px-3 py-2 rounded-lg border text-sm" />
              </div>
            </div>
            <div className="flex items-center gap-4 sm:col-span-2 text-xs text-zinc-300">
              <label className="flex items-center gap-2">
                <input type="checkbox" defaultChecked={editingOpening?.is_unidentified_lot ?? false} name="isUnidentifiedLot" value="true" />
                Lote sem identificação (pendente)
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" defaultChecked={editingOpening?.is_blocked ?? false} name="isBlocked" value="true" />
                Entrar como bloqueado (avaria/vencido)
              </label>
            </div>
            <div className="sm:col-span-2">
              <input defaultValue={editingOpening?.block_reason ?? ''} name="blockReason" placeholder="Motivo do bloqueio ou observação da contagem" className="w-full px-3 py-2 rounded-lg border text-sm" />
            </div>
          </div>
          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-[#d4af37] hover:bg-[#e5c158] text-zinc-950 font-semibold text-sm cursor-pointer"
          >
            Salvar Abertura
          </button>
          {editingOpening && <button type="button" onClick={() => { setEditingOpening(null); setSelectedVariantOpening('') }} className="ml-3 text-sm underline">Cancelar edição</button>}
        </form>
      </div>

      {/* Lista de Aberturas */}
      <div className="rounded-xl border border-zinc-800 bg-[#121216] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-zinc-800">
          <h3 className="text-sm font-semibold text-zinc-200">Registros de Abertura ({openings.length})</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-zinc-900/80 text-zinc-400 text-xs uppercase">
              <tr>
                <th className="px-4 py-3">Local</th>
                <th className="px-4 py-3">SKU / Lote</th>
                <th className="px-4 py-3">Estimado</th>
                <th className="px-4 py-3">Contado</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Ação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/80">
              {openings.map((o) => (
                <tr key={o.id}>
                  <td className="px-4 py-3 font-medium">{o.locations?.code} — {o.locations?.name}</td>
                  <td className="px-4 py-3">
                    <span className="font-mono text-[#d4af37]">{o.product_variants?.sku}</span>
                    <div className="text-xs text-zinc-400">
                      {o.is_unidentified_lot ? 'Sem identificação de lote' : o.lots?.lot_code ?? 'Sem lote (zero)'}
                      {o.is_blocked ? ' · BLOQUEADO' : ''}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-zinc-400">{o.estimated_qty ?? '—'}</td>
                  <td className="px-4 py-3 font-semibold">{o.counted_qty ?? '—'}</td>
                  <td className="px-4 py-3">
                    <StatusBadge
                      label={OPENING_STATUS_LABELS[o.status] ?? o.status}
                      tone={o.status === 'approved' ? 'green' : o.status === 'counted' ? 'gold' : 'amber'}
                    />
                  </td>
                  <td className="px-4 py-3 text-right space-x-2">
                    {o.status !== 'approved' && o.status !== 'rejected' && <button type="button" onClick={() => { setEditingOpening(o); setSelectedVariantOpening(o.variant_id); document.getElementById('opening-form')?.scrollIntoView({ behavior: 'smooth' }) }} className="px-3 py-1 rounded border border-zinc-600 text-xs">Conferir / editar</button>}
                    {o.status === 'counted' && (
                      <button
                        type="button"
                        onClick={() => onApproveOpening(o.id)}
                        className="px-3 py-1 rounded bg-[#d4af37] text-zinc-950 font-semibold text-xs cursor-pointer"
                      >
                        Aprovar
                      </button>
                    )}
                    {o.status === 'pending_lot_regularization' && (
                      <button
                        type="button"
                        onClick={() => setRegularizeId(o.id)}
                        className="px-3 py-1 rounded border border-amber-500/50 text-amber-300 text-xs cursor-pointer"
                      >
                        Regularizar Lote
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {openingsPagination}

        {regularizeId && (
          <form onSubmit={onRegularize} className="p-4 border-t border-zinc-800 bg-zinc-900/60 flex flex-wrap items-end gap-3">
            <input type="hidden" name="openingId" value={regularizeId} />
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Selecione o Lote Identificado</label>
              <select name="lotId" required className="px-3 py-1.5 rounded border text-sm">
                <option value="">Selecione</option>
                {lots.filter((l) => l.variant_id === openings.find((o) => o.id === regularizeId)?.variant_id).map((l) => (
                  <option key={l.id} value={l.id}>{l.lot_code} (val. {formatDateBR(l.expiration_date)})</option>
                ))}
              </select>
            </div>
            <label className="flex items-center gap-2 text-xs text-zinc-300 pb-2">
              <input type="checkbox" name="isBlocked" value="true" />
              Bloquear lote
            </label>
            <button type="submit" className="px-3 py-1.5 rounded bg-[#d4af37] text-zinc-950 font-semibold text-xs">
              Confirmar Lote
            </button>
            <button type="button" onClick={() => setRegularizeId(null)} className="px-3 py-1.5 rounded border border-zinc-700 text-xs">
              Cancelar
            </button>
          </form>
        )}
      </div>

      {/* Contagens Posteriores */}
      {counts.length > 0 && (
        <div className="rounded-xl border border-zinc-800 bg-[#121216] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-zinc-800">
            <h3 className="text-sm font-semibold text-zinc-200">Contagens Posteriores e Ajustes ({counts.length})</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-zinc-900/80 text-zinc-400 text-xs uppercase">
                <tr>
                  <th className="px-4 py-3">Local / SKU / Lote</th>
                  <th className="px-4 py-3">Ref. (Disp/Bloq)</th>
                  <th className="px-4 py-3">Contado (Disp/Bloq)</th>
                  <th className="px-4 py-3">Prévia Diferença</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Ação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/80">
                {counts.map((c) => {
                  const diffAvail = c.counted_available_qty - c.reference_available_qty
                  const diffBlk = c.counted_blocked_qty - c.reference_blocked_qty
                  return (
                    <tr key={c.id}>
                      <td className="px-4 py-3">
                        <div className="font-medium">{c.locations?.code} · <span className="font-mono text-[#d4af37]">{c.product_variants?.sku}</span></div>
                        <div className="text-xs text-zinc-400">{c.lots?.lot_code ?? 'Sem identificação'} · {formatDateTimeBR(c.counted_at)}</div>
                      </td>
                      <td className="px-4 py-3">{c.reference_available_qty} / {c.reference_blocked_qty}</td>
                      <td className="px-4 py-3 font-semibold">{c.counted_available_qty} / {c.counted_blocked_qty}</td>
                      <td className="px-4 py-3 font-mono text-xs">
                        Disp: {diffAvail >= 0 ? `+${diffAvail}` : diffAvail} · Bloq: {diffBlk >= 0 ? `+${diffBlk}` : diffBlk}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge
                          label={c.status === 'pending_approval' ? 'Aguardando aprovação' : c.status === 'recount_required' ? 'Recontagem necessária' : c.status}
                          tone={c.status === 'approved' ? 'green' : c.status === 'recount_required' ? 'red' : 'gold'}
                        />
                      </td>
                      <td className="px-4 py-3 text-right">
                        {c.status === 'pending_approval' && (
                          <button
                            type="button"
                            onClick={() => onApproveCount(c.id)}
                            className="px-3 py-1 rounded bg-[#d4af37] text-zinc-950 font-semibold text-xs cursor-pointer"
                          >
                            Aprovar Ajuste
                          </button>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {countsPagination}
        </div>
      )}

      {/* Estoque Bloqueado para Liberação */}
      {blockedBalances.length > 0 && (
        <div className="rounded-xl border border-zinc-800 bg-[#121216] p-5 space-y-4">
          <h3 className="text-sm font-semibold text-[#d4af37]">Estoque Bloqueado (Liberação Administrativa)</h3>
          <div className="space-y-3">
            {blockedBalances.map((b) => (
              <form key={b.id} onSubmit={onReleaseBlocked} className="flex flex-wrap items-end justify-between gap-3 p-3 rounded-lg bg-zinc-900/60 border border-zinc-800">
                <input type="hidden" name="locationId" value={b.location_id} />
                <input type="hidden" name="lotId" value={b.lot_id} />
                <div>
                  <div className="text-sm font-medium">{b.locations?.code} · {b.product_variants?.sku} · Lote {b.lots?.lot_code}</div>
                  <div className="text-xs text-zinc-400">Bloqueado: {b.blocked_qty} un. · Validade: {formatDateBR(b.lots?.expiration_date)}</div>
                </div>
                <div className="flex items-center gap-2">
                  <input name="qty" type="number" min="1" max={b.blocked_qty} defaultValue={b.blocked_qty} className="w-20 px-2 py-1 rounded border text-sm" />
                  <input name="reason" required placeholder="Motivo da liberação" className="px-2 py-1 rounded border text-sm" />
                  <button type="submit" className="px-3 py-1.5 rounded bg-emerald-500 text-zinc-950 font-semibold text-xs cursor-pointer">
                    Liberar para Venda
                  </button>
                </div>
              </form>
            ))}
          </div>
        </div>
      )}

      {/* Movimento Compensatório e Últimas Movimentações */}
      <div className="rounded-xl border border-zinc-800 bg-[#121216] p-5 space-y-4">
        <h3 className="text-sm font-semibold text-zinc-200">Histórico Auditado (Últimas 30 Movimentações)</h3>
        <form onSubmit={onCompensate} className="flex flex-wrap items-end gap-3 p-3 rounded-lg bg-zinc-900/60 border border-zinc-800">
          <div className="flex-1 min-w-[220px]">
            <label className="block text-xs text-zinc-400 mb-1">Movimentação para Compensar (Estorno)</label>
            <select name="originalMovementId" required className="w-full px-3 py-1.5 rounded border text-sm">
              <option value="">Selecione uma movimentação física</option>
              {movements.filter((m) => m.locations !== null && !m.movement_type.includes('transfer') && !m.movement_type.startsWith('reverse_') && m.movement_type !== 'compensating_adjustment').map((m) => (
                <option key={m.id} value={m.id}>
                  {formatDateTimeBR(m.created_at)} · {m.locations?.code} · {m.product_variants?.sku} · {MOVEMENT_TYPE_LABELS[m.movement_type] ?? m.movement_type} ({m.qty})
                </option>
              ))}
            </select>
          </div>
          <div className="flex-1 min-w-[200px]">
            <label className="block text-xs text-zinc-400 mb-1">Justificativa Obrigatória *</label>
            <input name="reason" required placeholder="Ex: Lançamento duplicado" className="w-full px-3 py-1.5 rounded border text-sm" />
          </div>
          <button type="submit" className="px-3 py-1.5 rounded border border-amber-500/50 text-amber-300 text-xs font-semibold cursor-pointer">
            Lançar Compensação
          </button>
        </form>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-zinc-900/80 text-zinc-400 uppercase">
              <tr>
                <th className="px-3 py-2">Data/Hora (SP)</th>
                <th className="px-3 py-2">Tipo</th>
                <th className="px-3 py-2">Local</th>
                <th className="px-3 py-2">SKU / Lote</th>
                <th className="px-3 py-2">Qtd</th>
                <th className="px-3 py-2">Ref. / Motivo</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/80">
              {movements.map((m) => (
                <tr key={m.id}>
                  <td className="px-3 py-2 text-zinc-400">{formatDateTimeBR(m.created_at)}</td>
                  <td className="px-3 py-2 font-medium text-zinc-200">{MOVEMENT_TYPE_LABELS[m.movement_type] ?? m.movement_type}</td>
                  <td className="px-3 py-2">{m.locations?.code ?? 'Trânsito'}</td>
                  <td className="px-3 py-2 font-mono">{m.product_variants?.sku} / {m.lots?.lot_code}</td>
                  <td className="px-3 py-2 font-semibold">{m.qty}</td>
                  <td className="px-3 py-2 text-zinc-400">{m.reference_code ? `${m.reference_code} · ` : ''}{m.reason ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {movementsPagination}
      </div>
    </fieldset>
  )
}
