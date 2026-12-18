'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  updateOwnProfileAction,
  changeOwnPasswordAction,
  updateMyPdvDetailsAction,
} from '@/app/actions/profile'
import { StatusBadge } from '@/components/StatusBadge'

export interface ProfilePdvLocation {
  id: string
  code: string
  name: string
  type: 'central' | 'pdv'
  legal_name?: string | null
  cnpj?: string | null
  state_registration?: string | null
  city: string | null
  address?: string | null
  responsible_name?: string | null
  phone?: string | null
  email?: string | null
  notes?: string | null
}

interface ProfilePanelProps {
  profile: {
    id: string
    full_name: string
    email: string
    username?: string | null
    role: 'admin' | 'pdv'
    must_change_password?: boolean
  }
  locations: ProfilePdvLocation[]
}

export function ProfilePanel({ profile, locations }: ProfilePanelProps) {
  const router = useRouter()
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  async function onSaveProfile(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setBusy(true)
    setFeedback(null)
    const fd = new FormData(e.currentTarget)
    const res = await updateOwnProfileAction(fd)
    setBusy(false)
    if (res.ok) {
      setFeedback({ type: 'ok', text: 'Dados pessoais e e-mail atualizados com sucesso.' })
      router.refresh()
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Erro ao salvar perfil.' })
    }
  }

  async function onChangePassword(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setBusy(true)
    setFeedback(null)
    const form = e.currentTarget
    const fd = new FormData(form)
    const res = await changeOwnPasswordAction(fd)
    setBusy(false)
    if (res.ok) {
      setFeedback({ type: 'ok', text: 'Senha alterada com sucesso.' })
      form.reset()
      router.refresh()
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Erro ao alterar senha.' })
    }
  }

  async function onSavePdv(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setBusy(true)
    setFeedback(null)
    const fd = new FormData(e.currentTarget)
    const res = await updateMyPdvDetailsAction(fd)
    setBusy(false)
    if (res.ok) {
      setFeedback({ type: 'ok', text: 'Dados da unidade PDV atualizados com sucesso.' })
      router.refresh()
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Erro ao salvar dados do PDV.' })
    }
  }

  const pdvLocations = locations.filter((l) => l.type === 'pdv')

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-zinc-100">Meu Perfil</h1>
          <p className="text-sm text-zinc-400">Gerencie seus dados de acesso, e-mail, senha e informações cadastrais da unidade.</p>
        </div>
        <div className="flex items-center gap-2">
          {profile.username && (
            <StatusBadge label={`Usuário: @${profile.username}`} tone="gold" />
          )}
          <StatusBadge label={profile.role === 'admin' ? 'Administração' : 'PDV'} tone={profile.role === 'admin' ? 'gold' : 'blue'} />
        </div>
      </div>

      {profile.must_change_password && (
        <div className="p-4 rounded-xl border border-amber-500/50 bg-amber-500/15 text-amber-200 text-sm">
          <strong>Troca de senha obrigatória:</strong> a administração solicitou que você defina uma nova senha pessoal abaixo para continuar usando o sistema.
        </div>
      )}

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
        {/* Dados Pessoais e E-mail */}
        <form onSubmit={onSaveProfile} className="rounded-xl border border-zinc-800 bg-[#121216] p-5 space-y-4">
          <h2 className="text-base font-semibold text-[#d4af37]">Dados de Acesso e Contato</h2>
          <div className="space-y-3">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Usuário de Login</label>
              <input
                value={profile.username ? `@${profile.username}` : 'Não definido'}
                disabled
                className="w-full px-3 py-2 rounded-lg border text-sm opacity-70 cursor-not-allowed font-mono"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Nome Completo *</label>
              <input
                name="fullName"
                required
                defaultValue={profile.full_name}
                className="w-full px-3 py-2 rounded-lg border text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">E-mail de Login / Contato *</label>
              <input
                name="email"
                type="email"
                required
                defaultValue={profile.email}
                className="w-full px-3 py-2 rounded-lg border text-sm"
              />
              <p className="text-[11px] text-zinc-500 mt-1">
                Você pode alterar o e-mail vinculado à sua conta a qualquer momento.
              </p>
            </div>
          </div>
          <button
            type="submit"
            disabled={busy}
            className="px-4 py-2 rounded-lg bg-[#d4af37] hover:bg-[#e5c158] disabled:opacity-60 text-zinc-950 font-semibold text-sm cursor-pointer"
          >
            Salvar Dados Pessoais
          </button>
        </form>

        {/* Alterar Senha */}
        <form onSubmit={onChangePassword} className="rounded-xl border border-zinc-800 bg-[#121216] p-5 space-y-4">
          <h2 className="text-base font-semibold text-[#d4af37]">Alterar Minha Senha</h2>
          <div className="space-y-3">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Senha Atual (ou provisória) *</label>
              <input
                name="currentPassword"
                type="password"
                required
                autoComplete="current-password"
                className="w-full px-3 py-2 rounded-lg border text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Nova Senha (mín. 6 caracteres) *</label>
              <input
                name="newPassword"
                type="password"
                minLength={6}
                required
                autoComplete="new-password"
                className="w-full px-3 py-2 rounded-lg border text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Confirmar Nova Senha *</label>
              <input
                name="confirmPassword"
                type="password"
                minLength={6}
                required
                autoComplete="new-password"
                className="w-full px-3 py-2 rounded-lg border text-sm"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={busy}
            className="px-4 py-2 rounded-lg bg-[#d4af37] hover:bg-[#e5c158] disabled:opacity-60 text-zinc-950 font-semibold text-sm cursor-pointer"
          >
            Atualizar Senha
          </button>
        </form>
      </div>

      {/* Dados da Unidade PDV (CNPJ, Razão Social, Endereço, Contato) */}
      {pdvLocations.map((loc) => (
        <form key={loc.id} onSubmit={onSavePdv} className="rounded-xl border border-zinc-800 bg-[#121216] p-5 space-y-4">
          <input type="hidden" name="locationId" value={loc.id} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-[#d4af37]">Dados da Unidade — {loc.name}</h2>
              <p className="text-xs text-zinc-400">Código {loc.code} · Complete ou atualize os dados fiscais e de contato do seu PDV.</p>
            </div>
            <StatusBadge label={loc.code} tone="blue" />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Razão Social</label>
              <input
                name="legalName"
                defaultValue={loc.legal_name ?? ''}
                placeholder="Razão Social Ltda"
                className="w-full px-3 py-2 rounded-lg border text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">CNPJ (14 dígitos)</label>
              <input
                name="cnpj"
                defaultValue={loc.cnpj ?? ''}
                placeholder="00.000.000/0001-00"
                className="w-full px-3 py-2 rounded-lg border text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Inscrição Estadual (opcional)</label>
              <input
                name="stateRegistration"
                defaultValue={loc.state_registration ?? ''}
                placeholder="Isento ou número"
                className="w-full px-3 py-2 rounded-lg border text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Responsável pela Unidade</label>
              <input
                name="responsibleName"
                defaultValue={loc.responsible_name ?? ''}
                className="w-full px-3 py-2 rounded-lg border text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Telefone / WhatsApp</label>
              <input
                name="phone"
                defaultValue={loc.phone ?? ''}
                placeholder="(31) 99999-9999"
                className="w-full px-3 py-2 rounded-lg border text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">E-mail da Unidade</label>
              <input
                name="email"
                type="email"
                defaultValue={loc.email ?? ''}
                className="w-full px-3 py-2 rounded-lg border text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Cidade / UF</label>
              <input
                name="city"
                defaultValue={loc.city ?? ''}
                className="w-full px-3 py-2 rounded-lg border text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs text-zinc-400 mb-1">Endereço Completo</label>
              <input
                name="address"
                defaultValue={loc.address ?? ''}
                className="w-full px-3 py-2 rounded-lg border text-sm"
              />
            </div>
            <div className="sm:col-span-2 lg:col-span-3">
              <label className="block text-xs text-zinc-400 mb-1">Observações da Unidade</label>
              <input
                name="notes"
                defaultValue={loc.notes ?? ''}
                placeholder="Horário de recebimento, observações operacionais..."
                className="w-full px-3 py-2 rounded-lg border text-sm"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-zinc-800">
            <span className="text-xs text-zinc-500">
              Preços locais de saída por SKU: estrutura pré-preparada para liberação futura.
            </span>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-lg bg-[#d4af37] hover:bg-[#e5c158] disabled:opacity-60 text-zinc-950 font-semibold text-sm cursor-pointer"
            >
              Salvar Dados do PDV
            </button>
          </div>
        </form>
      ))}
    </div>
  )
}
