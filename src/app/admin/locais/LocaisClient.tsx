'use client'

import { useState } from 'react'
import { createLocationAction, toggleLocationActiveAction, upsertThresholdAction } from '@/app/actions/catalog'
import { formatVariantLabel } from '@/lib/format'
import { StatusBadge } from '@/components/StatusBadge'

interface LocationRow {
  id: string
  code: string
  name: string
  type: 'central' | 'pdv'
  city: string | null
  address: string | null
  responsible_name: string | null
  phone: string | null
  email: string | null
  active: boolean
}

interface VariantOption {
  id: string
  sku: string
  flavor: string
  default_min_qty: number
  default_max_qty: number | null
  products?: { name?: string | null } | Array<{ name?: string | null }> | null
}

interface ThresholdRow {
  id: string
  location_id: string
  variant_id: string
  min_qty: number
  max_qty: number | null
  locations: { code: string; name: string } | null
  product_variants: { sku: string; flavor: string } | null
}

export function LocaisClient({
  locations,
  variants,
  thresholds,
}: {
  locations: LocationRow[]
  variants: VariantOption[]
  thresholds: ThresholdRow[]
}) {
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  async function onCreateLocation(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setBusy(true)
    setFeedback(null)
    const form = e.currentTarget
    const fd = new FormData(form)
    const res = await createLocationAction(fd)
    setBusy(false)
    if (res.ok) {
      setFeedback({ type: 'ok', text: 'Local cadastrado com sucesso.' })
      form.reset()
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Erro ao cadastrar local.' })
    }
  }

  async function onToggle(id: string, active: boolean) {
    setBusy(true)
    setFeedback(null)
    const res = await toggleLocationActiveAction(id, active)
    setBusy(false)
    if (res.ok) {
      setFeedback({ type: 'ok', text: active ? 'Local reativado.' : 'Local desativado.' })
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Erro ao alterar situação.' })
    }
  }

  async function onSaveThreshold(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setBusy(true)
    setFeedback(null)
    const form = e.currentTarget
    const fd = new FormData(form)
    const res = await upsertThresholdAction(fd)
    setBusy(false)
    if (res.ok) {
      setFeedback({ type: 'ok', text: 'Mínimo/máximo por local atualizado.' })
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Erro ao salvar.' })
    }
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-zinc-100">Central e Pontos de Venda (PDVs)</h1>
        <p className="text-sm text-zinc-400">Cadastre até 10 PDVs iniciais e configure mínimos/máximos por local e SKU.</p>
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
        <form onSubmit={onCreateLocation} className="rounded-xl border border-zinc-800 bg-[#121216] p-5 space-y-4">
          <h2 className="text-base font-semibold text-[#d4af37]">Novo PDV / Local</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Código Único *</label>
              <input name="code" required placeholder="PDV-01" className="w-full px-3 py-2 rounded-lg border text-sm uppercase" />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Tipo *</label>
              <select name="type" defaultValue="pdv" className="w-full px-3 py-2 rounded-lg border text-sm">
                <option value="pdv">PDV (Parceiro)</option>
                <option value="central">Central OXIUM</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs text-zinc-400 mb-1">Nome do Local *</label>
              <input name="name" required placeholder="PDV Paulista" className="w-full px-3 py-2 rounded-lg border text-sm" />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Cidade</label>
              <input name="city" placeholder="São Paulo" className="w-full px-3 py-2 rounded-lg border text-sm" />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Responsável</label>
              <input name="responsibleName" placeholder="Nome do parceiro" className="w-full px-3 py-2 rounded-lg border text-sm" />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs text-zinc-400 mb-1">Endereço</label>
              <input name="address" placeholder="Rua, número, bairro" className="w-full px-3 py-2 rounded-lg border text-sm" />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Telefone</label>
              <input name="phone" placeholder="(11) 99999-9999" className="w-full px-3 py-2 rounded-lg border text-sm" />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">E-mail</label>
              <input name="email" type="email" placeholder="contato@pdv.com.br" className="w-full px-3 py-2 rounded-lg border text-sm" />
            </div>
          </div>
          <button
            type="submit"
            disabled={busy}
            className="px-4 py-2 rounded-lg bg-[#d4af37] hover:bg-[#e5c158] disabled:opacity-50 text-zinc-950 font-semibold text-sm cursor-pointer"
          >
            {busy ? 'Salvando...' : 'Cadastrar Local'}
          </button>
        </form>

        <form onSubmit={onSaveThreshold} className="rounded-xl border border-zinc-800 bg-[#121216] p-5 space-y-4 h-fit">
          <h2 className="text-base font-semibold text-[#d4af37]">Mínimo e Máximo por Local e SKU</h2>
          <p className="text-xs text-zinc-400">Quando não configurado, o sistema usa o mínimo padrão do SKU.</p>
          <div className="space-y-3">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Local *</label>
              <select name="locationId" required className="w-full px-3 py-2 rounded-lg border text-sm">
                <option value="">Selecione</option>
                {locations.filter((l) => l.active).map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.code} — {l.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">SKU *</label>
              <select name="variantId" required className="w-full px-3 py-2 rounded-lg border text-sm">
                <option value="">Selecione</option>
                {variants.map((v) => (
                  <option key={v.id} value={v.id}>
                    {formatVariantLabel(v)} (padrão mín: {v.default_min_qty})
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Mínimo *</label>
                <input name="minQty" type="number" min="0" required defaultValue="10" className="w-full px-3 py-2 rounded-lg border text-sm" />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Máximo (opcional)</label>
                <input name="maxQty" type="number" min="0" className="w-full px-3 py-2 rounded-lg border text-sm" />
              </div>
            </div>
          </div>
          <button
            type="submit"
            disabled={busy}
            className="px-4 py-2 rounded-lg bg-[#d4af37] hover:bg-[#e5c158] disabled:opacity-50 text-zinc-950 font-semibold text-sm cursor-pointer"
          >
            {busy ? 'Salvando...' : 'Salvar Regra do Local'}
          </button>
        </form>
      </div>

      <div className="rounded-xl border border-zinc-800 bg-[#121216] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-zinc-800">
          <h3 className="text-sm font-semibold text-zinc-200">Locais Cadastrados ({locations.length})</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-zinc-900/80 text-zinc-400 text-xs uppercase">
              <tr>
                <th className="px-4 py-3">Código</th>
                <th className="px-4 py-3">Nome / Cidade</th>
                <th className="px-4 py-3">Responsável / Contato</th>
                <th className="px-4 py-3">Situação</th>
                <th className="px-4 py-3 text-right">Ação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/80">
              {locations.map((l) => (
                <tr key={l.id} className="hover:bg-zinc-900/40">
                  <td className="px-4 py-3 font-mono font-semibold text-[#d4af37]">{l.code}</td>
                  <td className="px-4 py-3">
                    <div className="font-medium text-zinc-100">{l.name}</div>
                    <div className="text-xs text-zinc-400">{l.city ?? '—'} {l.address ? `· ${l.address}` : ''}</div>
                  </td>
                  <td className="px-4 py-3 text-zinc-300 text-xs">
                    <div>{l.responsible_name ?? '—'}</div>
                    <div className="text-zinc-400">{l.phone ?? ''} {l.email ? `· ${l.email}` : ''}</div>
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge label={l.active ? 'Ativo' : 'Inativo'} tone={l.active ? 'green' : 'neutral'} />
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onToggle(l.id, !l.active)}
                      className="px-3 py-1 rounded border border-zinc-700 hover:bg-zinc-800 disabled:opacity-50 text-xs text-zinc-200 cursor-pointer"
                    >
                      {l.active ? 'Desativar' : 'Reativar'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {thresholds.length > 0 && (
        <div className="rounded-xl border border-zinc-800 bg-[#121216] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-zinc-800">
            <h3 className="text-sm font-semibold text-zinc-200">Mínimos e Máximos Específicos</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-zinc-900/80 text-zinc-400 text-xs uppercase">
                <tr>
                  <th className="px-4 py-3">Local</th>
                  <th className="px-4 py-3">SKU</th>
                  <th className="px-4 py-3">Mínimo</th>
                  <th className="px-4 py-3">Máximo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/80">
                {thresholds.map((t) => (
                  <tr key={t.id}>
                    <td className="px-4 py-2.5 text-zinc-200">{t.locations?.code} — {t.locations?.name}</td>
                    <td className="px-4 py-2.5 font-mono text-[#d4af37]">{t.product_variants?.sku}</td>
                    <td className="px-4 py-2.5">{t.min_qty}</td>
                    <td className="px-4 py-2.5">{t.max_qty ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
