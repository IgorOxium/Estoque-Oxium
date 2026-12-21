'use client'

import { useState } from 'react'
import { useMutation } from '@/lib/useMutation'
import {
  createReplenishmentRequestAction,
  decideTransferAction,
  receiveTransferAction,
  dispatchTransferAction,
  reportTransferDivergenceAction,
} from '@/app/actions/transfers'
import { formatDateBR, formatDateTimeBR, TRANSFER_STATUS_LABELS, formatVariantLabel } from '@/lib/format'
import { StatusBadge, transferStatusTone } from '@/components/StatusBadge'
import type { UserLocation } from '@/lib/supabase/auth'

interface SimpleVar { id: string; sku: string; flavor: string; presentation: string; products?: { name?: string | null } | Array<{ name?: string | null }> | null }
interface RequestRow {
  id: string
  requested_qty: number
  notes: string | null
  status: string
  admin_response: string | null
  created_at: string
  locations: { code: string; name: string } | null
  product_variants: { sku: string; flavor: string } | null
}
interface TransferLineRow {
  id: string
  proposed_qty: number
  dispatched_qty: number
  received_qty: number
  returned_qty: number
  written_off_qty: number
  product_variants: { sku: string; flavor: string } | null
  lots: { lot_code: string; expiration_date: string } | null
}
interface TransferRow {
  id: string
  code: string
  direction: 'central_to_pdv' | 'pdv_to_central'
  from_location_id: string
  to_location_id: string
  status: string
  version: number
  notes: string | null
  from_loc: { code: string; name: string } | null
  to_loc: { code: string; name: string } | null
  transfer_lines: TransferLineRow[]
  transfer_divergences: Array<{ id: string; divergence_type: string; reported_qty: number; reason: string; status: string }>
}

export function TransferenciasPdvClient({
  actorId,
  myLocations,
  variants,
  requests,
  transfers,
  transfersPagination,
  requestsPagination,
}: {
  actorId: string
  myLocations: UserLocation[]
  variants: SimpleVar[]
  requests: RequestRow[]
  transfers: TransferRow[]
  transfersPagination?: React.ReactNode
  requestsPagination?: React.ReactNode
}) {
  const { pending, run, runForm } = useMutation(actorId)
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)
  const [receiveQtyMap, setReceiveQtyMap] = useState<Record<string, number>>({})
  const [allowExpired, setAllowExpired] = useState(false)

  const myLocIds = new Set(myLocations.map((l) => l.id))

  async function onRequestReplenishment(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setFeedback(null)
    const form = e.currentTarget
    const fd = new FormData(form)
    const res = await runForm('createReplenishmentRequestAction', fd, createReplenishmentRequestAction)
    if (res.ok) {
      setFeedback({ type: 'ok', text: 'Solicitação de reposição enviada à Central.' })
      form.reset()
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Erro ao solicitar reposição.' })
    }
  }

  async function onDecide(transferId: string, accept: boolean) {
    setFeedback(null)
    let reason: string | null = null
    if (!accept) {
      reason = window.prompt('Informe o motivo da recusa:')
      if (!reason) return
    }
    const res = await run(`decide:${transferId}`, { accept, reason }, (key) => decideTransferAction(transferId, accept, reason, key))
    if (res.ok) {
      setFeedback({ type: 'ok', text: accept ? 'Proposta aceita!' : 'Proposta recusada.' })
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Erro ao registrar decisão.' })
    }
  }

  async function onConfirmReceive(t: TransferRow) {
    setFeedback(null)
    const items = t.transfer_lines
      .map((l) => {
        const qty = receiveQtyMap[l.id] ?? 0
        return { transfer_line_id: l.id, qty }
      })
      .filter((i) => i.qty > 0)

    if (items.length === 0) {
      setFeedback({ type: 'err', text: 'Informe ao menos uma quantidade recebida maior que zero (ou relate divergência).' })
      return
    }

    const res = await run(`receive:${t.id}`, { items, allowExpired }, (key) => receiveTransferAction(t.id, items, allowExpired, key))
    if (res.ok) {
      setFeedback({ type: 'ok', text: 'Recebimento confirmado no estoque da unidade.' })
      setReceiveQtyMap({})
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Erro ao confirmar recebimento.' })
    }
  }

  async function onDispatchReverse(id: string) {
    setFeedback(null)
    const res = await run(`dispatch:${id}`, { id }, (key) => dispatchTransferAction(id, key))
    if (res.ok) setFeedback({ type: 'ok', text: 'Remessa reversa despachada para a Central.' })
    else setFeedback({ type: 'err', text: res.error ?? 'Erro ao despachar.' })
  }

  async function onReportDivergence(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setFeedback(null)
    const form = e.currentTarget
    const fd = new FormData(form)
    const res = await runForm('reportTransferDivergenceAction', fd, reportTransferDivergenceAction)
    if (res.ok) {
      setFeedback({ type: 'ok', text: 'Divergência registrada para tratativa da administração (sem alterar saldo).' })
      form.reset()
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Erro ao relatar divergência.' })
    }
  }

  return (
    <fieldset disabled={pending} className="space-y-8 min-w-0">
      <div>
        <h1 className="text-2xl font-bold text-zinc-100">Reposição e Remessas</h1>
        <p className="text-sm text-zinc-400">Solicite reposição, aceite propostas e confirme os recebimentos da sua unidade.</p>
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

      {/* Solicitar Reposição */}
      <form onSubmit={onRequestReplenishment} className="rounded-xl border border-zinc-800 bg-[#121216] p-5 space-y-4">
        <h2 className="text-base font-semibold text-[#d4af37]">Solicitar Reposição à Central</h2>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs text-zinc-400 mb-1">PDV *</label>
            <select name="pdvLocationId" required className="w-full px-3 py-2 rounded-lg border text-sm">
              {myLocations.map((l) => (
                <option key={l.id} value={l.id}>{l.code} — {l.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1">SKU *</label>
            <select name="variantId" required className="w-full px-3 py-2 rounded-lg border text-sm">
              <option value="">Selecione</option>
              {variants.map((v) => (
                <option key={v.id} value={v.id}>{formatVariantLabel(v)}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1">Quantidade *</label>
            <input name="requestedQty" type="number" min="1" required className="w-full px-3 py-2 rounded-lg border text-sm" />
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1">Observação</label>
            <input name="notes" placeholder="Opcional" className="w-full px-3 py-2 rounded-lg border text-sm" />
          </div>
        </div>
        <button type="submit" className="px-4 py-2 rounded-lg bg-[#d4af37] hover:bg-[#e5c158] text-zinc-950 font-semibold text-sm cursor-pointer">
          Enviar Solicitação
        </button>
      </form>

      {/* Remessas para Aceite / Conferência */}
      <div className="space-y-4">
        <h2 className="text-lg font-semibold text-zinc-100">Minhas Remessas ({transfers.length})</h2>
        {transfers.map((t) => {
          const isIncoming = myLocIds.has(t.to_location_id)
          const isOutgoingReverse = myLocIds.has(t.from_location_id) && t.direction === 'pdv_to_central'

          return (
            <div key={t.id} className="rounded-xl border border-zinc-800 bg-[#121216] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono font-bold text-[#d4af37]">{t.code}</span>
                    <StatusBadge label={TRANSFER_STATUS_LABELS[t.status] ?? t.status} tone={transferStatusTone(t.status)} />
                    <span className="text-xs text-zinc-400">v{t.version}</span>
                  </div>
                  <p className="text-xs text-zinc-400 mt-1">
                    {t.from_loc?.code} → {t.to_loc?.code} {t.notes ? `· ${t.notes}` : ''}
                  </p>
                </div>

                {isIncoming && t.status === 'awaiting_acceptance' && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => onDecide(t.id, true)}
                      className="px-3 py-1.5 rounded-lg bg-emerald-500 text-zinc-950 font-semibold text-xs cursor-pointer"
                    >
                      Aceitar Proposta
                    </button>
                    <button
                      type="button"
                      onClick={() => onDecide(t.id, false)}
                      className="px-3 py-1.5 rounded-lg border border-red-500/40 text-red-300 text-xs cursor-pointer"
                    >
                      Recusar
                    </button>
                  </div>
                )}

                {isOutgoingReverse && t.status === 'approved' && (
                  <button
                    type="button"
                    onClick={() => onDispatchReverse(t.id)}
                    className="px-3 py-1.5 rounded-lg bg-[#d4af37] text-zinc-950 font-semibold text-xs cursor-pointer"
                  >
                    Despachar para Central
                  </button>
                )}
              </div>

              <div className="space-y-2">
                {t.transfer_lines.map((l) => {
                  const pending = l.dispatched_qty - l.received_qty - l.returned_qty - l.written_off_qty
                  return (
                    <div key={l.id} className="p-3 rounded-lg bg-zinc-900/60 border border-zinc-800 flex flex-wrap items-center justify-between gap-3 text-sm">
                      <div>
                        <span className="font-mono font-semibold text-[#d4af37]">{l.product_variants?.sku}</span> · Lote {l.lots?.lot_code}
                        <div className="text-xs text-zinc-400">
                          Validade: {formatDateBR(l.lots?.expiration_date)} · Proposto: {l.proposed_qty} · Recebido: {l.received_qty} · Pendente: {pending}
                        </div>
                      </div>
                      {isIncoming && (t.status === 'in_transit' || t.status === 'partial_receipt') && pending > 0 && (
                        <div className="flex items-center gap-2">
                          <label className="text-xs text-zinc-400">Qtd recebida:</label>
                          <input
                            type="number"
                            min="0"
                            max={pending}
                            value={receiveQtyMap[l.id] ?? 0}
                            onChange={(e) =>
                              setReceiveQtyMap((prev) => ({ ...prev, [l.id]: Number(e.target.value) }))
                            }
                            className="w-20 px-2 py-1 rounded border text-sm"
                          />
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>

              {isIncoming && (t.status === 'in_transit' || t.status === 'partial_receipt') && (
                <div className="space-y-3 pt-2 border-t border-zinc-800">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <label className="flex items-center gap-2 text-xs text-zinc-300">
                      <input
                        type="checkbox"
                        checked={allowExpired}
                        onChange={(e) => setAllowExpired(e.target.checked)}
                      />
                      Confirmar eventual lote vencido em trânsito como bloqueado
                    </label>
                    <button
                      type="button"
                      onClick={() => onConfirmReceive(t)}
                      className="px-4 py-2 rounded-lg bg-[#d4af37] text-zinc-950 font-semibold text-sm cursor-pointer"
                    >
                      Confirmar Recebimento
                    </button>
                  </div>

                  <form onSubmit={onReportDivergence} className="flex flex-wrap items-end gap-2 p-3 rounded-lg bg-zinc-950/60 border border-zinc-800">
                    <input type="hidden" name="transferId" value={t.id} />
                    <select name="transferLineId" className="px-2.5 py-1.5 rounded border text-xs">
                      <option value="">Remessa geral</option>
                      {t.transfer_lines.map((l) => (
                        <option key={l.id} value={l.id}>{l.product_variants?.sku} · {l.lots?.lot_code}</option>
                      ))}
                    </select>
                    <select name="divergenceType" className="px-2.5 py-1.5 rounded border text-xs">
                      <option value="shortage">Falta</option>
                      <option value="wrong_lot">Lote diferente</option>
                      <option value="damaged">Avaria</option>
                      <option value="zero_confirmed">Nenhuma unidade recebida</option>
                    </select>
                    <input name="reportedQty" type="number" min="0" defaultValue="0" className="w-20 px-2.5 py-1.5 rounded border text-xs" />
                    <input name="reason" required placeholder="Descreva a divergência" className="flex-1 min-w-[160px] px-2.5 py-1.5 rounded border text-xs" />
                    <button type="submit" className="px-3 py-1.5 rounded border border-red-500/40 text-red-300 text-xs cursor-pointer">
                      Relatar Divergência
                    </button>
                  </form>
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

      {/* Minhas Solicitações */}
      {requests.length > 0 && (
        <div className="rounded-xl border border-zinc-800 bg-[#121216] p-5 space-y-3">
          <h3 className="text-sm font-semibold text-zinc-200">Minhas Solicitações de Reposição</h3>
          <div className="space-y-2 text-xs">
            {requests.map((r) => (
              <div key={r.id} className="flex flex-wrap justify-between gap-2 p-2.5 rounded bg-zinc-900/60 border border-zinc-800">
                <span>
                  <strong className="font-mono text-[#d4af37]">{r.product_variants?.sku}</strong> ({r.requested_qty} un.) · {formatDateTimeBR(r.created_at)}
                  {r.admin_response ? ` · Resp: "${r.admin_response}"` : ''}
                </span>
                <StatusBadge label={r.status} tone={r.status === 'linked' || r.status === 'approved' ? 'green' : r.status === 'rejected' ? 'red' : 'gold'} />
              </div>
            ))}
          </div>
          {requestsPagination}
        </div>
      )}
    </fieldset>
  )
}
