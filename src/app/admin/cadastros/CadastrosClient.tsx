'use client'

import { useState } from 'react'
import {
  createProductVariantAction,
  updateVariantPricingAction,
  toggleVariantActiveAction,
  createLotAction,
} from '@/app/actions/catalog'
import { formatBRL, formatDateBR, daysUntilExpiration, formatVariantLabel } from '@/lib/format'
import { StatusBadge } from '@/components/StatusBadge'

interface VariantRow {
  id: string
  sku: string
  flavor: string
  presentation: string
  reference_price_cents: number
  default_min_qty: number
  default_max_qty: number | null
  active: boolean
  unit_cost_cents: number
  products: { name: string; category: string } | null
}

interface LotRow {
  id: string
  variant_id: string
  lot_code: string
  expiration_date: string
  product_variants: { sku: string; flavor: string } | null
}

export function CadastrosClient({ variants, lots }: { variants: VariantRow[]; lots: LotRow[] }) {
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [editingVariant, setEditingVariant] = useState<VariantRow | null>(null)

  async function onSubmitSku(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setBusy(true)
    setFeedback(null)
    const form = e.currentTarget
    const fd = new FormData(form)
    const res = await createProductVariantAction(fd)
    setBusy(false)
    if (res.ok) {
      setFeedback({ type: 'ok', text: 'Produto e SKU cadastrados com sucesso.' })
      form.reset()
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Erro ao cadastrar SKU.' })
    }
  }

  async function onToggleActive(id: string, nextActive: boolean) {
    setBusy(true)
    setFeedback(null)
    const res = await toggleVariantActiveAction(id, nextActive)
    setBusy(false)
    if (res.ok) {
      setFeedback({ type: 'ok', text: nextActive ? 'SKU reativado.' : 'SKU desativado.' })
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Não foi possível alterar situação.' })
    }
  }

  async function onSubmitLot(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setBusy(true)
    setFeedback(null)
    const form = e.currentTarget
    const fd = new FormData(form)
    const res = await createLotAction(fd)
    setBusy(false)
    if (res.ok) {
      setFeedback({ type: 'ok', text: 'Lote cadastrado com sucesso.' })
      form.reset()
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Erro ao cadastrar lote.' })
    }
  }

  async function onSaveEdit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setBusy(true)
    setFeedback(null)
    const fd = new FormData(e.currentTarget)
    const res = await updateVariantPricingAction(fd)
    setBusy(false)
    if (res.ok) {
      setFeedback({ type: 'ok', text: 'Custo, preço de referência e mínimos atualizados.' })
      setEditingVariant(null)
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Erro ao atualizar SKU.' })
    }
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-zinc-100">Produtos, SKUs e Lotes</h1>
        <p className="text-sm text-zinc-400">Gerencie o catálogo, custos unitários (restritos à administração) e validades de lotes.</p>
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
        <form onSubmit={onSubmitSku} className="rounded-xl border border-zinc-800 bg-[#121216] p-5 space-y-4">
          <h2 className="text-base font-semibold text-[#d4af37]">Novo Produto / SKU</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Nome do Produto *</label>
              <input name="productName" required placeholder="OXIUM Nexus" className="w-full px-3 py-2 rounded-lg border text-sm" />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Categoria *</label>
              <input name="category" required placeholder="Suplementos" className="w-full px-3 py-2 rounded-lg border text-sm" />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">SKU único *</label>
              <input name="sku" required placeholder="OX-NEX" className="w-full px-3 py-2 rounded-lg border text-sm uppercase" />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Sabor *</label>
              <input name="flavor" required placeholder="Nexus Limão" className="w-full px-3 py-2 rounded-lg border text-sm" />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Apresentação *</label>
              <input name="presentation" required placeholder="Pote 300g" className="w-full px-3 py-2 rounded-lg border text-sm" />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Custo Unitário (R$)</label>
              <input name="unitCost" type="number" step="0.01" min="0" defaultValue="0" className="w-full px-3 py-2 rounded-lg border text-sm" />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Preço de Referência (R$)</label>
              <input name="referencePrice" type="number" step="0.01" min="0" defaultValue="0" className="w-full px-3 py-2 rounded-lg border text-sm" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Mín. padrão</label>
                <input name="defaultMinQty" type="number" min="0" defaultValue="10" className="w-full px-3 py-2 rounded-lg border text-sm" />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Máx. opc.</label>
                <input name="defaultMaxQty" type="number" min="0" className="w-full px-3 py-2 rounded-lg border text-sm" />
              </div>
            </div>
          </div>
          <button
            type="submit"
            disabled={busy}
            className="px-4 py-2 rounded-lg bg-[#d4af37] hover:bg-[#e5c158] text-zinc-950 font-semibold text-sm cursor-pointer"
          >
            Cadastrar SKU
          </button>
        </form>

        <form onSubmit={onSubmitLot} className="rounded-xl border border-zinc-800 bg-[#121216] p-5 space-y-4 h-fit">
          <h2 className="text-base font-semibold text-[#d4af37]">Novo Lote</h2>
          <div className="space-y-3">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">SKU *</label>
              <select name="variantId" required className="w-full px-3 py-2 rounded-lg border text-sm">
                <option value="">Selecione um SKU</option>
                {variants.filter((v) => v.active).map((v) => (
                  <option key={v.id} value={v.id}>
                    {formatVariantLabel(v)} ({v.presentation})
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Código do Lote *</label>
                <input name="lotCode" required placeholder="LOTE-2026-01" className="w-full px-3 py-2 rounded-lg border text-sm uppercase" />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Validade *</label>
                <input name="expirationDate" type="date" required className="w-full px-3 py-2 rounded-lg border text-sm" />
              </div>
            </div>
          </div>
          <button
            type="submit"
            disabled={busy}
            className="px-4 py-2 rounded-lg bg-[#d4af37] hover:bg-[#e5c158] text-zinc-950 font-semibold text-sm cursor-pointer"
          >
            Cadastrar Lote
          </button>
        </form>
      </div>

      {/* Tabela de SKUs */}
      {editingVariant && (
        <form onSubmit={onSaveEdit} className="rounded-xl border border-[#d4af37]/50 bg-[#18181f] p-5 space-y-4">
          <input type="hidden" name="variantId" value={editingVariant.id} />
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-base font-semibold text-[#d4af37]">
                Editar Valores — {editingVariant.sku} ({editingVariant.products?.name} · {editingVariant.flavor})
              </h3>
              <p className="text-xs text-zinc-400">O custo unitário é restrito à administração e não aparece para os PDVs.</p>
            </div>
            <button type="button" onClick={() => setEditingVariant(null)} className="text-xs text-zinc-400 hover:text-white cursor-pointer">
              Cancelar
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Custo Unitário (R$)</label>
              <input
                name="unitCost"
                type="number"
                step="0.01"
                min="0"
                required
                defaultValue={(editingVariant.unit_cost_cents / 100).toFixed(2)}
                className="w-full px-3 py-2 rounded-lg border text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Preço Referência (R$)</label>
              <input
                name="referencePrice"
                type="number"
                step="0.01"
                min="0"
                required
                defaultValue={(editingVariant.reference_price_cents / 100).toFixed(2)}
                className="w-full px-3 py-2 rounded-lg border text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Mínimo padrão</label>
              <input
                name="defaultMinQty"
                type="number"
                min="0"
                required
                defaultValue={editingVariant.default_min_qty}
                className="w-full px-3 py-2 rounded-lg border text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Máximo opcional</label>
              <input
                name="defaultMaxQty"
                type="number"
                min="0"
                defaultValue={editingVariant.default_max_qty ?? ''}
                className="w-full px-3 py-2 rounded-lg border text-sm"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={busy}
            className="px-4 py-2 rounded-lg bg-[#d4af37] hover:bg-[#e5c158] text-zinc-950 font-semibold text-sm cursor-pointer"
          >
            Salvar Valores do SKU
          </button>
        </form>
      )}

      <div className="rounded-xl border border-zinc-800 bg-[#121216] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-zinc-800">
          <h3 className="text-sm font-semibold text-zinc-200">SKUs Cadastrados ({variants.length})</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-zinc-900/80 text-zinc-400 text-xs uppercase">
              <tr>
                <th className="px-4 py-3">SKU</th>
                <th className="px-4 py-3">Produto / Sabor</th>
                <th className="px-4 py-3">Categoria</th>
                <th className="px-4 py-3">Custo</th>
                <th className="px-4 py-3">Preço Ref.</th>
                <th className="px-4 py-3">Mín / Máx</th>
                <th className="px-4 py-3">Situação</th>
                <th className="px-4 py-3 text-right">Ação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/80">
              {variants.map((v) => (
                <tr key={v.id} className="hover:bg-zinc-900/40">
                  <td className="px-4 py-3 font-mono font-semibold text-[#d4af37]">{v.sku}</td>
                  <td className="px-4 py-3">
                    <div className="font-medium text-zinc-100">{v.products?.name} — {v.flavor}</div>
                    <div className="text-xs text-zinc-400">{v.presentation}</div>
                  </td>
                  <td className="px-4 py-3 text-zinc-300">{v.products?.category}</td>
                  <td className="px-4 py-3 text-zinc-200">{formatBRL(v.unit_cost_cents)}</td>
                  <td className="px-4 py-3 text-zinc-200">{formatBRL(v.reference_price_cents)}</td>
                  <td className="px-4 py-3 text-zinc-300">
                    {v.default_min_qty} / {v.default_max_qty ?? '—'}
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge label={v.active ? 'Ativo' : 'Inativo'} tone={v.active ? 'green' : 'neutral'} />
                  </td>
                  <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => setEditingVariant(v)}
                      className="px-3 py-1 rounded border border-[#d4af37]/40 hover:bg-amber-500/10 text-xs text-[#d4af37] cursor-pointer"
                    >
                      Editar Valores
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onToggleActive(v.id, !v.active)}
                      className="px-3 py-1 rounded border border-zinc-700 hover:bg-zinc-800 disabled:opacity-50 text-xs text-zinc-200 cursor-pointer"
                    >
                      {v.active ? 'Desativar' : 'Reativar'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Tabela de Lotes */}
      <div className="rounded-xl border border-zinc-800 bg-[#121216] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-zinc-800">
          <h3 className="text-sm font-semibold text-zinc-200">Lotes Cadastrados ({lots.length})</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-zinc-900/80 text-zinc-400 text-xs uppercase">
              <tr>
                <th className="px-4 py-3">Código do Lote</th>
                <th className="px-4 py-3">SKU</th>
                <th className="px-4 py-3">Validade</th>
                <th className="px-4 py-3">Status Validade</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/80">
              {lots.map((l) => {
                const days = daysUntilExpiration(l.expiration_date)
                const badge =
                  days < 0
                    ? { label: 'Vencido', tone: 'red' as const }
                    : days <= 30
                      ? { label: `Vence em ${days}d`, tone: 'amber' as const }
                      : { label: 'Válido', tone: 'green' as const }
                return (
                  <tr key={l.id} className="hover:bg-zinc-900/40">
                    <td className="px-4 py-3 font-mono text-zinc-100">{l.lot_code}</td>
                    <td className="px-4 py-3 text-zinc-300">
                      <span className="font-mono text-[#d4af37]">{l.product_variants?.sku}</span> — {l.product_variants?.flavor}
                    </td>
                    <td className="px-4 py-3 text-zinc-200">{formatDateBR(l.expiration_date)}</td>
                    <td className="px-4 py-3">
                      <StatusBadge label={badge.label} tone={badge.tone} />
                    </td>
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
