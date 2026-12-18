'use client'

import { useMemo, useState } from 'react'
import { useMutation } from '@/lib/useMutation'
import {
  recordSaleAction,
  reportStockBlockAction,
  physicalWriteoffAction,
  recordCustomerReturnAction,
  submitInventoryCountAction,
} from '@/app/actions/inventory'
import { formatDateBR, daysUntilExpiration, formatVariantLabel } from '@/lib/format'
import type { UserLocation } from '@/lib/supabase/auth'

interface BalanceRow {
  location_id: string
  variant_id: string
  lot_id: string
  available_qty: number
  blocked_qty: number
  lots: { id: string; lot_code: string; expiration_date: string } | null
  product_variants: { id: string; sku: string; flavor: string; products?: { name?: string | null } | Array<{ name?: string | null }> | null } | null
}

export function OperacoesPdvClient({
  actorId,
  centralMode = false,
  myLocations,
  balances,
  variants,
  lots,
}: {
  actorId: string
  centralMode?: boolean
  myLocations: UserLocation[]
  balances: BalanceRow[]
  variants: Array<{ id: string; sku: string; flavor: string; products?: { name?: string | null } | Array<{ name?: string | null }> | null }>
  lots: Array<{ id: string; variant_id: string; lot_code: string; expiration_date: string }>
}) {
  const { pending, runForm } = useMutation(actorId)
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)
  const [saleLocationId, setSaleLocationId] = useState(myLocations[0]?.id ?? '')
  const [saleVariantId, setSaleVariantId] = useState('')
  const [selectedLotId, setSelectedLotId] = useState('')

  // Sugere o lote vendável com validade mais próxima (FEFO)
  const sellableLotsForSelection = useMemo(() => {
    return balances
      .filter(
        (b) =>
          b.location_id === saleLocationId &&
          b.variant_id === saleVariantId &&
          b.available_qty > 0 &&
          b.lots &&
          daysUntilExpiration(b.lots.expiration_date) >= 0
      )
      .sort((a, b) => (a.lots!.expiration_date > b.lots!.expiration_date ? 1 : -1))
  }, [balances, saleLocationId, saleVariantId])

  const suggestedLotId = sellableLotsForSelection[0]?.lot_id ?? ''

  async function onSale(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setFeedback(null)
    const form = e.currentTarget
    const fd = new FormData(form)
    const res = await runForm('recordSaleAction', fd, recordSaleAction)
    if (res.ok) {
      setFeedback({ type: 'ok', text: 'Venda registrada com sucesso.' })
      form.reset()
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Erro ao registrar venda.' })
    }
  }

  async function onBlock(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setFeedback(null)
    const form = e.currentTarget
    const fd = new FormData(form)
    const res = await runForm('reportStockBlockAction', fd, reportStockBlockAction)
    if (res.ok) {
      setFeedback({ type: 'ok', text: 'Ocorrência registrada: quantidade movida para bloqueado (mantida no físico).' })
      form.reset()
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Erro ao registrar ocorrência.' })
    }
  }

  async function onReturn(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setFeedback(null)
    const form = e.currentTarget
    const fd = new FormData(form)
    const res = await runForm('recordCustomerReturnAction', fd, recordCustomerReturnAction)
    if (res.ok) {
      setFeedback({ type: 'ok', text: 'Devolução registrada como bloqueada. Aguardando conferência da administração.' })
      form.reset()
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Erro ao registrar devolução.' })
    }
  }

  async function onCount(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setFeedback(null)
    const form = e.currentTarget
    const fd = new FormData(form)
    const res = await runForm('submitInventoryCountAction', fd, submitInventoryCountAction)
    if (res.ok) {
      setFeedback({ type: 'ok', text: 'Contagem enviada para conferência da administração.' })
      form.reset()
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Erro ao enviar contagem.' })
    }
  }

  async function onWriteoff(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setFeedback(null)
    const form = e.currentTarget
    const fd = new FormData(form)
    const res = await runForm('physicalWriteoffAction', fd, physicalWriteoffAction)
    if (res.ok) {
      setFeedback({ type: 'ok', text: 'Baixa física registrada.' })
      form.reset()
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Erro ao registrar baixa.' })
    }
  }

  return (
    <fieldset disabled={pending} className="space-y-8 min-w-0">
      <div>
        <h1 className="text-2xl font-bold text-zinc-100">{centralMode ? 'Operações da Central' : 'Vendas, Ocorrências e Contagens'}</h1>
        <p className="text-sm text-zinc-400">{centralMode ? 'Registre as saídas da Central, inclusive pedidos online, uma única vez por pedido. Informe sua referência para facilitar a conferência.' : 'Registre saídas no momento em que acontecem. O sistema sugere o lote com validade mais próxima.'}</p>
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

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Registrar Venda */}
        <form onSubmit={onSale} className="rounded-xl border border-zinc-800 bg-[#121216] p-5 space-y-4">
          <h2 className="text-base font-semibold text-[#d4af37]">Registrar Venda (Saída)</h2>
          <div className="space-y-3">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Local *</label>
              <select
                name="locationId"
                required
                value={saleLocationId}
                onChange={(e) => setSaleLocationId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border text-sm"
              >
                {myLocations.map((l) => (
                  <option key={l.id} value={l.id}>{l.code} — {l.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">SKU *</label>
              <select
                name="variantId"
                required
                value={saleVariantId}
                onChange={(e) => {
                  setSaleVariantId(e.target.value)
                  setSelectedLotId('')
                }}
                className="w-full px-3 py-2 rounded-lg border text-sm"
              >
                <option value="">Selecione o SKU</option>
                {variants.map((v) => (
                  <option key={v.id} value={v.id}>{formatVariantLabel(v)}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">
                Lote * {suggestedLotId ? '(Sugerido FEFO: validade mais próxima)' : ''}
              </label>
              <select
                name="lotId"
                required
                value={selectedLotId || suggestedLotId}
                onChange={(e) => setSelectedLotId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border text-sm"
              >
                <option value="">Selecione o lote</option>
                {sellableLotsForSelection.map((b, i) => (
                  <option key={b.lot_id} value={b.lot_id}>
                    {i === 0 ? '★ ' : ''}{b.lots?.lot_code} · Val {formatDateBR(b.lots?.expiration_date)} · Disp: {b.available_qty}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Quantidade *</label>
                <input name="qty" type="number" min="1" required defaultValue="1" className="w-full px-3 py-2 rounded-lg border text-sm" />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Pedido / Cupom (opc.)</label>
                <input name="referenceCode" placeholder="PED-001" className="w-full px-3 py-2 rounded-lg border text-sm" />
              </div>
            </div>
            <input name="notes" placeholder="Observação (opcional)" className="w-full px-3 py-2 rounded-lg border text-sm" />
          </div>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-[#d4af37] hover:bg-[#e5c158] text-zinc-950 font-semibold text-sm cursor-pointer">
            Confirmar Venda
          </button>
        </form>

        {/* Avaria / Vencimento (Bloqueio) */}
        <form onSubmit={onBlock} className="rounded-xl border border-zinc-800 bg-[#121216] p-5 space-y-4">
          <h2 className="text-base font-semibold text-[#d4af37]">Registrar Avaria ou Vencimento (Bloqueio)</h2>
          <div className="space-y-3">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Local *</label>
              <select name="locationId" required className="w-full px-3 py-2 rounded-lg border text-sm">
                {myLocations.map((l) => (
                  <option key={l.id} value={l.id}>{l.code} — {l.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Lote *</label>
              <select name="lotId" required className="w-full px-3 py-2 rounded-lg border text-sm">
                <option value="">Selecione</option>
                {balances.filter((b) => b.available_qty > 0).map((b) => (
                  <option key={`${b.location_id}-${b.lot_id}`} value={b.lot_id}>
                    {b.product_variants?.sku} · {b.lots?.lot_code} (Disp: {b.available_qty})
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Tipo *</label>
                <select name="blockType" className="w-full px-3 py-2 rounded-lg border text-sm">
                  <option value="damage_block">Avaria</option>
                  <option value="expiry_block">Vencimento</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Quantidade *</label>
                <input name="qty" type="number" min="1" required className="w-full px-3 py-2 rounded-lg border text-sm" />
              </div>
            </div>
            <input name="reason" required placeholder="Motivo obrigatório" className="w-full px-3 py-2 rounded-lg border text-sm" />
          </div>
          <button type="submit" className="w-full py-2.5 rounded-lg border border-amber-500/50 text-amber-300 font-semibold text-sm cursor-pointer">
            Bloquear Estoque
          </button>
        </form>

        {/* Devolução de Cliente */}
        <form onSubmit={onReturn} className="rounded-xl border border-zinc-800 bg-[#121216] p-5 space-y-4">
          <h2 className="text-base font-semibold text-[#d4af37]">Devolução de Cliente (Entra Bloqueada)</h2>
          <div className="space-y-3">
            <select name="locationId" required className="w-full px-3 py-2 rounded-lg border text-sm">
              {myLocations.map((l) => (
                <option key={l.id} value={l.id}>{l.code} — {l.name}</option>
              ))}
            </select>
            <select name="lotId" required className="w-full px-3 py-2 rounded-lg border text-sm">
              <option value="">Selecione o Lote</option>
              {lots.map((l) => (
                <option key={l.id} value={l.id}>{l.lot_code} (val. {formatDateBR(l.expiration_date)})</option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-3">
              <input name="qty" type="number" min="1" required placeholder="Qtd" className="w-full px-3 py-2 rounded-lg border text-sm" />
              <input name="referenceCode" placeholder="Ref. venda (opc.)" className="w-full px-3 py-2 rounded-lg border text-sm" />
            </div>
            <input name="reason" required placeholder="Motivo da devolução" className="w-full px-3 py-2 rounded-lg border text-sm" />
          </div>
          <button type="submit" className="w-full py-2 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-zinc-100 text-sm font-medium cursor-pointer">
            Registrar Devolução Bloqueada
          </button>
        </form>

        {/* Contagem de Inventário e Baixa Física */}
        <div className="space-y-6">
          <form onSubmit={onCount} className="rounded-xl border border-zinc-800 bg-[#121216] p-5 space-y-3">
            <h2 className="text-base font-semibold text-[#d4af37]">Enviar Contagem de Inventário</h2>
            <div className="grid grid-cols-2 gap-2">
              <select name="locationId" required className="px-3 py-2 rounded-lg border text-sm">
                {myLocations.map((l) => (
                  <option key={l.id} value={l.id}>{l.code}</option>
                ))}
              </select>
              <select name="variantId" required className="px-3 py-2 rounded-lg border text-sm">
                {variants.map((v) => (
                  <option key={v.id} value={v.id}>{formatVariantLabel(v)}</option>
                ))}
              </select>
              <select name="lotId" className="px-3 py-2 rounded-lg border text-sm">
                <option value="">Sem lote</option>
                {lots.map((l) => (
                  <option key={l.id} value={l.id}>{l.lot_code}</option>
                ))}
              </select>
              <select name="exceptionType" className="px-3 py-2 rounded-lg border text-sm">
                <option value="none">Normal</option>
                <option value="damage">Avaria</option>
                <option value="expired">Vencido</option>
                <option value="unidentified_lot">Lote pendente</option>
              </select>
              <input name="countedAvailable" type="number" min="0" required placeholder="Qtd apta" className="px-3 py-2 rounded-lg border text-sm" />
              <input name="countedBlocked" type="number" min="0" defaultValue="0" placeholder="Qtd bloqueada" className="px-3 py-2 rounded-lg border text-sm" />
            </div>
            <input name="reason" placeholder="Observação da contagem" className="w-full px-3 py-2 rounded-lg border text-sm" />
            <button type="submit" className="w-full py-2 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-zinc-100 text-sm font-medium cursor-pointer">
              Enviar para Aprovação
            </button>
          </form>

          <form onSubmit={onWriteoff} className="rounded-xl border border-zinc-800 bg-[#121216] p-5 space-y-3">
            <h2 className="text-sm font-semibold text-red-300">Baixa Física (Descarte de Item Bloqueado)</h2>
            <div className="grid grid-cols-2 gap-2">
              <select name="locationId" required className="px-3 py-2 rounded-lg border text-sm">
                {myLocations.map((l) => (
                  <option key={l.id} value={l.id}>{l.code}</option>
                ))}
              </select>
              <select name="lotId" required className="px-3 py-2 rounded-lg border text-sm">
                <option value="">Lote bloqueado</option>
                {balances.filter((b) => b.blocked_qty > 0).map((b) => (
                  <option key={b.lot_id} value={b.lot_id}>
                    {b.product_variants?.sku} · {b.lots?.lot_code} (Bloq: {b.blocked_qty})
                  </option>
                ))}
              </select>
              <input name="qty" type="number" min="1" required placeholder="Qtd" className="px-3 py-2 rounded-lg border text-sm" />
              <input type="hidden" name="fromBlocked" value="true" />
              <input name="reason" required placeholder="Motivo do descarte" className="px-3 py-2 rounded-lg border text-sm" />
            </div>
            <button type="submit" className="w-full py-2 rounded-lg border border-red-500/40 text-red-300 text-xs font-semibold cursor-pointer">
              Confirmar Baixa Física
            </button>
          </form>
        </div>
      </div>
    </fieldset>
  )
}
