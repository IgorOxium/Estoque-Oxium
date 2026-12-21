'use client'

import { useState } from 'react'
import { useMutation } from '@/lib/useMutation'
import {
  proposeTransferAction,
  cancelTransferAction,
  dispatchTransferAction,
  receiveTransferAction,
  regularizeTransitAction,
  resolveTransferDivergenceAction,
  respondReplenishmentAction,
} from '@/app/actions/transfers'
import { formatBRL, formatDateBR, formatDateTimeBR, formatVariantLabel, TRANSFER_STATUS_LABELS, TRANSFER_EVENT_LABELS } from '@/lib/format'
import { StatusBadge, transferStatusTone } from '@/components/StatusBadge'

interface LocOption { id: string; code: string; name: string; type: string }
interface VariantRef { id?: string; sku: string; flavor: string; products?: { name?: string | null } | Array<{ name?: string | null }> | null }
interface BalanceOption {
  location_id: string
  lot_id: string
  available_qty: number
  product_variants: VariantRef | null
  lots: { id: string; lot_code: string; expiration_date: string } | null
}
interface RequestRow {
  id: string
  pdv_location_id: string
  variant_id: string
  requested_qty: number
  notes: string | null
  status: string
  admin_response: string | null
  created_at: string
  locations: { code: string; name: string } | null
  product_variants: VariantRef | null
}
interface TransferLineRow {
  id: string
  lot_id: string
  proposed_qty: number
  dispatched_qty: number
  received_qty: number
  returned_qty: number
  written_off_qty: number
  transfer_unit_price_cents?: number | null
  product_variants: VariantRef | null
  lots: { lot_code: string; expiration_date: string } | null
}
interface DivergenceRow {
  id: string
  divergence_type: string
  reported_qty: number
  reason: string
  status: string
}
interface TransferRow {
  id: string
  code: string
  direction: 'central_to_pdv' | 'pdv_to_central'
  from_location_id: string
  to_location_id: string
  status: string
  version: number
  replenishment_request_id: string | null
  transfer_events: Array<{ id: string; event_type: string; actor_id: string; created_at: string; version: number }>
  notes: string | null
  decision_reason: string | null
  created_at: string
  from_loc: { code: string; name: string } | null
  to_loc: { code: string; name: string } | null
  transfer_lines: TransferLineRow[]
  transfer_divergences: DivergenceRow[]
}

export function TransferenciasAdminClient({
  actorId,
  locations,
  balances,
  requests,
  transfers,
  requestsPagination,
  transfersPagination,
}: {
  actorId: string
  locations: LocOption[]
  balances: BalanceOption[]
  requests: RequestRow[]
  transfers: TransferRow[]
  requestsPagination?: React.ReactNode
  transfersPagination?: React.ReactNode
}) {
  const { pending, run, runForm } = useMutation(actorId)
  const central = locations.find((l) => l.type === 'central')
  const pdvs = locations.filter((l) => l.type === 'pdv')

  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)
  const [direction, setDirection] = useState<'central_to_pdv' | 'pdv_to_central'>('central_to_pdv')
  const [fromLocId, setFromLocId] = useState<string>(central?.id ?? '')
  const [toLocId, setToLocId] = useState<string>(pdvs[0]?.id ?? '')
  const [reqLinkId, setReqLinkId] = useState<string>('')
  const [notes, setNotes] = useState<string>('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [reverseQty, setReverseQty] = useState<Record<string, number>>({})
  const [reverseBlocked, setReverseBlocked] = useState<Record<string, boolean>>({})
  const [lines, setLines] = useState<Array<{ lot_id: string; qty: number; unit_price_brl: string }>>([
    { lot_id: '', qty: 1, unit_price_brl: '' },
  ])

  const originLots = new Map(balances.filter((b) => b.location_id === fromLocId).map((b) => [b.lot_id, b]))
  for (const line of transfers.find((t) => t.id === editingId)?.transfer_lines ?? []) {
    if (!originLots.has(line.lot_id)) originLots.set(line.lot_id, {
      location_id: fromLocId, lot_id: line.lot_id, available_qty: 0,
      product_variants: line.product_variants ? { id: '', ...line.product_variants } : null,
      lots: line.lots ? { id: line.lot_id, ...line.lots } : null,
    })
  }
  const availableLotsForOrigin = Array.from(originLots.values())

  function editProposal(t: TransferRow) {
    setEditingId(t.id)
    setDirection(t.direction)
    setFromLocId(t.from_location_id)
    setToLocId(t.to_location_id)
    setReqLinkId(t.replenishment_request_id ?? '')
    setNotes(t.notes ?? '')
    setLines(
      t.transfer_lines.map((line) => ({
        lot_id: line.lot_id,
        qty: line.proposed_qty,
        unit_price_brl:
          line.transfer_unit_price_cents !== null && line.transfer_unit_price_cents !== undefined
            ? (line.transfer_unit_price_cents / 100).toFixed(2)
            : '',
      }))
    )
    document.getElementById('proposal-form')?.scrollIntoView({ behavior: 'smooth' })
  }

  function handleDirectionChange(nextDir: 'central_to_pdv' | 'pdv_to_central') {
    setDirection(nextDir)
    if (nextDir === 'central_to_pdv') {
      setFromLocId(central?.id ?? '')
      setToLocId(pdvs[0]?.id ?? '')
    } else {
      setFromLocId(pdvs[0]?.id ?? '')
      setToLocId(central?.id ?? '')
    }
    setLines([{ lot_id: '', qty: 1, unit_price_brl: '' }])
  }

  async function onPropose(e: React.FormEvent) {
    e.preventDefault()
    setFeedback(null)
    const validLines = lines
      .filter((l) => l.lot_id && l.qty > 0)
      .map((l) => {
        const parsedPrice = l.unit_price_brl.trim() === '' ? null : Number(l.unit_price_brl.replace(',', '.'))
        return {
          lot_id: l.lot_id,
          qty: l.qty,
          ...(parsedPrice !== null && Number.isFinite(parsedPrice) && parsedPrice >= 0
            ? { unit_price_cents: Math.round(parsedPrice * 100) }
            : {}),
        }
      })
    if (validLines.length === 0) {
      setFeedback({ type: 'err', text: 'Adicione ao menos uma linha com lote e quantidade.' })
      return
    }

    const fd = new FormData()
    fd.set('direction', direction)
    fd.set('fromLocationId', fromLocId)
    fd.set('toLocationId', toLocId)
    fd.set('replenishmentRequestId', reqLinkId)
    fd.set('notes', notes)
    fd.set('transferId', editingId ?? '')
    const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null
    fd.set('submit', submitter?.value === 'draft' ? 'false' : 'true')
    fd.set('linesJson', JSON.stringify(validLines))

    const res = await runForm('proposeTransferAction', fd, proposeTransferAction)
    if (res.ok) {
      setFeedback({ type: 'ok', text: 'Proposta de transferência enviada com sucesso.' })
      setLines([{ lot_id: '', qty: 1, unit_price_brl: '' }])
      setNotes('')
      setReqLinkId('')
      setEditingId(null)
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Erro ao propor transferência.' })
    }
  }

  async function onDispatch(id: string) {
    setFeedback(null)
    const res = await run(`dispatch:${id}`, { id }, (key) => dispatchTransferAction(id, key))
    if (res.ok) {
      setFeedback({ type: 'ok', text: 'Despacho registrado! Saldo movido para trânsito.' })
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Erro ao despachar.' })
    }
  }

  async function onCancel(id: string) {
    const reason = window.prompt('Informe o motivo do cancelamento:')
    if (!reason) return
    const res = await run(`cancel:${id}`, { id, reason }, (key) => cancelTransferAction(id, reason, key))
    if (res.ok) {
      setFeedback({ type: 'ok', text: 'Transferência cancelada.' })
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Erro ao cancelar.' })
    }
  }

  async function onReceiveReverse(t: TransferRow) {
    const items = t.transfer_lines
      .map((l) => ({
        transfer_line_id: l.id,
        qty: reverseQty[l.id] ?? 0,
      }))
      .filter((i) => i.qty > 0)

    if (items.length === 0) {
      setFeedback({ type: 'err', text: 'Informe a quantidade recebida em ao menos uma linha.' })
      return
    }
    const res = await run(`receive:${t.id}`, { items, blocked: reverseBlocked[t.id] ?? false }, (key) => receiveTransferAction(t.id, items, reverseBlocked[t.id] ?? false, key))
    if (res.ok) {
      setFeedback({ type: 'ok', text: 'Recebimento reverso na Central confirmado.' })
      setReverseQty({})
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Erro ao confirmar recebimento.' })
    }
  }

  async function onRegularize(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setFeedback(null)
    const form = e.currentTarget
    const fd = new FormData(form)
    const res = await runForm('regularizeTransitAction', fd, regularizeTransitAction)
    if (res.ok) {
      setFeedback({ type: 'ok', text: 'Pendência em trânsito regularizada.' })
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Erro ao regularizar trânsito.' })
    }
  }

  async function onResolveDiv(divId: string) {
    const notesPrompt = window.prompt('Observação da resolução:') ?? 'Resolvido pela administração'
    const res = await run(`resolve:${divId}`, { notesPrompt }, (key) => resolveTransferDivergenceAction(divId, notesPrompt, key))
    if (res.ok) setFeedback({ type: 'ok', text: 'Divergência marcada como resolvida.' })
    else setFeedback({ type: 'err', text: res.error ?? 'Erro ao resolver divergência.' })
  }

  async function onRespondReq(id: string, status: 'approved' | 'rejected') {
    const resp = window.prompt(status === 'approved' ? 'Mensagem ao PDV (opcional):' : 'Motivo da recusa:') ?? ''
    const res = await run(`request:${id}`, { status, resp }, (key) => respondReplenishmentAction(id, status, resp, key))
    if (res.ok) setFeedback({ type: 'ok', text: 'Solicitação atualizada.' })
    else setFeedback({ type: 'err', text: res.error ?? 'Erro ao atualizar solicitação.' })
  }

  return (
    <fieldset disabled={pending} className="space-y-8 min-w-0">
      <div>
        <h1 className="text-2xl font-bold text-zinc-100">Transferências, Reposições e Trânsito</h1>
        <p className="text-sm text-zinc-400">Proponha remessas, acompanhe o aceite do parceiro, despache e regularize divergências.</p>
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

      {/* Solicitações de Reposição Pendentes */}
      {requests.filter((r) => r.status === 'pending').length > 0 && (
        <div className="rounded-xl border border-amber-500/30 bg-[#121216] p-5 space-y-3">
          <h2 className="text-sm font-semibold text-[#d4af37]">Solicitações de Reposição Aguardando Resposta</h2>
          <div className="space-y-2">
            {requests
              .filter((r) => r.status === 'pending')
              .map((r) => (
                <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg bg-zinc-900/70 border border-zinc-800">
                  <div>
                    <div className="text-sm font-medium">
                      {r.locations?.code} — {r.locations?.name} · <span className="font-mono text-[#d4af37]">{r.product_variants?.sku}</span> ({r.requested_qty} un.)
                    </div>
                    <div className="text-xs text-zinc-400">{formatDateTimeBR(r.created_at)} {r.notes ? `· "${r.notes}"` : ''}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        handleDirectionChange('central_to_pdv')
                        setToLocId(r.pdv_location_id)
                        setReqLinkId(r.id)
                      }}
                      className="px-3 py-1 rounded bg-[#d4af37] text-zinc-950 font-semibold text-xs cursor-pointer"
                    >
                      Criar Proposta Vinculada
                    </button>
                    <button
                      type="button"
                      onClick={() => onRespondReq(r.id, 'rejected')}
                      className="px-3 py-1 rounded border border-red-500/40 text-red-300 text-xs cursor-pointer"
                    >
                      Recusar
                    </button>
                  </div>
                </div>
              ))}
          </div>
          {requestsPagination}
        </div>
      )}

      {/* Formulário de Nova Proposta */}
      <form id="proposal-form" onSubmit={onPropose} className="rounded-xl border border-zinc-800 bg-[#121216] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-[#d4af37]">{editingId ? 'Revisar Proposta (exige novo aceite)' : 'Nova Proposta de Transferência'}</h2>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={Boolean(editingId)}
              onClick={() => handleDirectionChange('central_to_pdv')}
              className={`px-3 py-1 rounded text-xs font-semibold cursor-pointer ${
                direction === 'central_to_pdv' ? 'bg-[#d4af37] text-zinc-950' : 'bg-zinc-900 text-zinc-300 border border-zinc-700'
              }`}
            >
              Central → PDV
            </button>
            <button
              type="button"
              disabled={Boolean(editingId)}
              onClick={() => handleDirectionChange('pdv_to_central')}
              className={`px-3 py-1 rounded text-xs font-semibold cursor-pointer ${
                direction === 'pdv_to_central' ? 'bg-[#d4af37] text-zinc-950' : 'bg-zinc-900 text-zinc-300 border border-zinc-700'
              }`}
            >
              Remessa Reversa (PDV → Central)
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs text-zinc-400 mb-1">Origem</label>
            <select
              value={fromLocId}
              onChange={(e) => setFromLocId(e.target.value)}
              disabled={direction === 'central_to_pdv'}
              className="w-full px-3 py-2 rounded-lg border text-sm"
            >
              {locations.map((l) => (
                <option key={l.id} value={l.id}>{l.code} — {l.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1">Destino</label>
            <select
              value={toLocId}
              onChange={(e) => setToLocId(e.target.value)}
              disabled={direction === 'pdv_to_central'}
              className="w-full px-3 py-2 rounded-lg border text-sm"
            >
              {locations.map((l) => (
                <option key={l.id} value={l.id}>{l.code} — {l.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1">Observação</label>
            <input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Instruções de envio"
              className="w-full px-3 py-2 rounded-lg border text-sm"
            />
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-zinc-300">Linhas (SKU, Lote, Quantidade e Valor unitário de repasse opcional)</span>
            <button
              type="button"
              onClick={() => setLines([...lines, { lot_id: '', qty: 1, unit_price_brl: '' }])}
              className="text-xs text-[#d4af37] hover:underline cursor-pointer"
            >
              + Adicionar linha
            </button>
          </div>
          {lines.map((line, idx) => (
            <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
              <select
                value={line.lot_id}
                onChange={(e) => {
                  const next = [...lines]
                  next[idx].lot_id = e.target.value
                  setLines(next)
                }}
                className="sm:col-span-6 px-3 py-2 rounded-lg border text-sm"
              >
                <option value="">Selecione SKU e Lote</option>
                {availableLotsForOrigin.map((b) => (
                  <option key={b.lot_id} value={b.lot_id}>
                    {formatVariantLabel(b.product_variants)} · Lote {b.lots?.lot_code} · Val {formatDateBR(b.lots?.expiration_date)} · Disp: {b.available_qty}
                  </option>
                ))}
              </select>
              <input
                type="number"
                min="1"
                placeholder="Qtd"
                value={line.qty}
                onChange={(e) => {
                  const next = [...lines]
                  next[idx].qty = Math.max(1, Number(e.target.value))
                  setLines(next)
                }}
                className="sm:col-span-2 px-3 py-2 rounded-lg border text-sm"
              />
              <input
                type="number"
                step="0.01"
                min="0"
                placeholder="Repasse/un. R$"
                value={line.unit_price_brl}
                onChange={(e) => {
                  const next = [...lines]
                  next[idx].unit_price_brl = e.target.value
                  setLines(next)
                }}
                className="sm:col-span-3 px-3 py-2 rounded-lg border text-sm"
              />
              {lines.length > 1 && (
                <button
                  type="button"
                  onClick={() => setLines(lines.filter((_, i) => i !== idx))}
                  className="sm:col-span-1 text-xs text-red-400 hover:underline cursor-pointer"
                >
                  Remover
                </button>
              )}
            </div>
          ))}
        </div>

        <button
          type="submit"
          className="px-4 py-2 rounded-lg bg-[#d4af37] hover:bg-[#e5c158] text-zinc-950 font-semibold text-sm cursor-pointer"
        >
          {direction === 'central_to_pdv' ? 'Enviar Proposta para Aceite do PDV' : 'Autorizar Remessa Reversa'}
        </button>
        <button type="submit" value="draft" className="ml-3 px-4 py-2 rounded-lg border border-zinc-700 text-sm">Salvar rascunho</button>
        {editingId && <button type="button" onClick={() => { setEditingId(null); setLines([{ lot_id: '', qty: 1, unit_price_brl: '' }]); setReqLinkId(''); setNotes('') }} className="ml-3 text-sm underline">Cancelar edição</button>}
      </form>

      {/* Lista de Transferências */}
      <div className="space-y-4">
        <h2 className="text-lg font-semibold text-zinc-100">Remessas ({transfers.length})</h2>
        {transfers.map((t) => {
          const openDivs = (t.transfer_divergences ?? []).filter((d) => d.status === 'open')
          return (
            <div key={t.id} className="rounded-xl border border-zinc-800 bg-[#121216] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono font-bold text-[#d4af37]">{t.code}</span>
                    <StatusBadge label={TRANSFER_STATUS_LABELS[t.status] ?? t.status} tone={transferStatusTone(t.status)} />
                    <span className="text-xs text-zinc-400">v{t.version}</span>
                    {openDivs.length > 0 && <StatusBadge label={`${openDivs.length} divergência(s) aberta(s)`} tone="red" />}
                  </div>
                  <p className="text-sm text-zinc-300 mt-1">
                    {t.from_loc?.code} ({t.from_loc?.name}) → {t.to_loc?.code} ({t.to_loc?.name})
                  </p>
                  {t.decision_reason && <p className="text-xs text-red-300 mt-1">Motivo: {t.decision_reason}</p>}
                </div>

                <div className="flex flex-wrap gap-2">
                  {['draft', 'awaiting_acceptance', 'approved', 'rejected'].includes(t.status) && (
                    <button type="button" onClick={() => editProposal(t)} className="px-3 py-1.5 rounded-lg border border-zinc-600 text-xs">Revisar proposta</button>
                  )}
                  {t.status === 'approved' && t.direction === 'central_to_pdv' && (
                    <button
                      type="button"
                      onClick={() => onDispatch(t.id)}
                      className="px-3 py-1.5 rounded-lg bg-[#d4af37] text-zinc-950 font-semibold text-xs cursor-pointer"
                    >
                      Registrar Despacho
                    </button>
                  )}
                  {['draft', 'awaiting_acceptance', 'approved', 'rejected'].includes(t.status) && (
                    <button
                      type="button"
                      onClick={() => onCancel(t.id)}
                      className="px-3 py-1.5 rounded-lg border border-red-500/40 text-red-300 text-xs cursor-pointer"
                    >
                      Cancelar
                    </button>
                  )}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-xs text-left">
                  <thead className="bg-zinc-900/80 text-zinc-400 uppercase">
                    <tr>
                      <th className="px-3 py-2">SKU / Lote</th>
                      <th className="px-3 py-2">Proposto</th>
                      <th className="px-3 py-2">Repasse/un.</th>
                      <th className="px-3 py-2">Despachado</th>
                      <th className="px-3 py-2">Recebido</th>
                      <th className="px-3 py-2">Retornado</th>
                      <th className="px-3 py-2">Baixado</th>
                      <th className="px-3 py-2">Pendente Trânsito</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/80">
                    {t.transfer_lines.map((l) => {
                      const pending = l.dispatched_qty - l.received_qty - l.returned_qty - l.written_off_qty
                      return (
                        <tr key={l.id}>
                          <td className="px-3 py-2">
                            <span className="font-mono text-[#d4af37]">{l.product_variants?.sku}</span> · Lote {l.lots?.lot_code}
                          </td>
                          <td className="px-3 py-2">{l.proposed_qty}</td>
                          <td className="px-3 py-2 text-zinc-300">
                            {l.transfer_unit_price_cents !== null && l.transfer_unit_price_cents !== undefined
                              ? formatBRL(l.transfer_unit_price_cents)
                              : '—'}
                          </td>
                          <td className="px-3 py-2">{l.dispatched_qty}</td>
                          <td className="px-3 py-2 text-emerald-300">{l.received_qty}</td>
                          <td className="px-3 py-2 text-sky-300">{l.returned_qty}</td>
                          <td className="px-3 py-2 text-red-300">{l.written_off_qty}</td>
                          <td className="px-3 py-2 font-bold text-amber-300">{pending}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>

              {t.direction === 'pdv_to_central' && ['in_transit', 'partial_receipt'].includes(t.status) && (
                <div className="space-y-3 rounded-lg border border-zinc-700 bg-zinc-900/60 p-3">
                  <h3 className="text-sm font-semibold text-[#d4af37]">Conferir chegada na Central</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {t.transfer_lines.filter((l) => l.dispatched_qty-l.received_qty-l.returned_qty-l.written_off_qty > 0).map((l) => (
                      <label key={l.id} className="block space-y-1 text-xs text-zinc-300">
                        <span>{l.product_variants?.sku} · {l.lots?.lot_code}</span>
                        <span className="block text-zinc-400">Quantidade recebida agora</span>
                        <input aria-label={`Quantidade recebida de ${l.lots?.lot_code}`} type="number" min="0" max={l.dispatched_qty-l.received_qty-l.returned_qty-l.written_off_qty} value={reverseQty[l.id] ?? 0} onChange={(e) => setReverseQty((prev) => ({ ...prev, [l.id]: Number(e.target.value) }))} className="w-full rounded border px-3 py-2" />
                      </label>
                    ))}
                  </div>
                  <label className="flex gap-2 items-center text-xs"><input type="checkbox" checked={reverseBlocked[t.id] ?? false} onChange={(e) => setReverseBlocked((prev) => ({ ...prev, [t.id]: e.target.checked }))} />Confirmar lote vencido em trânsito como bloqueado</label>
                  <button type="button" onClick={() => onReceiveReverse(t)} className="px-4 py-2 rounded-lg bg-emerald-500 text-zinc-950 font-semibold text-sm">Confirmar Chegada na Central</button>
                </div>
              )}
              <details className="text-xs text-zinc-400"><summary className="cursor-pointer">Histórico da remessa</summary>
                <ul className="mt-2 space-y-1">{(t.transfer_events ?? []).map((event) => <li key={event.id}>{formatDateTimeBR(event.created_at)} · v{event.version} · {TRANSFER_EVENT_LABELS[event.event_type] ?? event.event_type} · responsável {event.actor_id}</li>)}</ul>
              </details>
              {/* Regularização de Trânsito se houver pendência */}
              {(t.status === 'in_transit' || t.status === 'partial_receipt') &&
                t.transfer_lines.some((l) => l.dispatched_qty - l.received_qty - l.returned_qty - l.written_off_qty > 0) && (
                  <form onSubmit={onRegularize} className="p-3 rounded-lg bg-zinc-900/60 border border-zinc-800 flex flex-wrap items-end gap-2">
                    <input type="hidden" name="transferId" value={t.id} />
                    <select name="transferLineId" required className="px-2.5 py-1.5 rounded border text-xs">
                      {t.transfer_lines
                        .filter((l) => l.dispatched_qty - l.received_qty - l.returned_qty - l.written_off_qty > 0)
                        .map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.product_variants?.sku} · {l.lots?.lot_code} (pend: {l.dispatched_qty - l.received_qty - l.returned_qty - l.written_off_qty})
                          </option>
                        ))}
                    </select>
                    <select name="action" className="px-2.5 py-1.5 rounded border text-xs">
                      <option value="return_to_origin">Retorno físico à origem</option>
                      <option value="loss_writeoff">Baixa por perda em trânsito</option>
                    </select>
                    <input name="qty" type="number" min="1" required placeholder="Qtd" className="w-20 px-2.5 py-1.5 rounded border text-xs" />
                    <label className="flex items-center gap-1.5 text-xs text-zinc-300 pb-1.5">
                      <input type="checkbox" name="asBlocked" value="true" />
                      Bloqueado
                    </label>
                    <input name="reason" required placeholder="Motivo obrigatório" className="flex-1 min-w-[160px] px-2.5 py-1.5 rounded border text-xs" />
                    <button type="submit" className="px-3 py-1.5 rounded bg-amber-500 text-zinc-950 font-semibold text-xs cursor-pointer">
                      Regularizar Trânsito
                    </button>
                  </form>
                )}

              {openDivs.length > 0 && (
                <div className="space-y-1.5">
                  {openDivs.map((d) => (
                    <div key={d.id} className="flex items-center justify-between gap-2 p-2.5 rounded bg-red-500/10 border border-red-500/30 text-xs">
                      <span>
                        <strong>Divergência ({d.divergence_type}):</strong> {d.reported_qty} un. — {d.reason}
                      </span>
                      <button
                        type="button"
                        onClick={() => onResolveDiv(d.id)}
                        className="px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-100 cursor-pointer"
                      >
                        Resolver
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )
        })}
        {transfersPagination && (
          <div className="rounded-xl border border-zinc-800 bg-[#121216] overflow-hidden">
            {transfersPagination}
          </div>
        )}
      </div>
    </fieldset>
  )
}
