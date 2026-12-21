'use client'

import { useState } from 'react'
import {
  inviteUserAction,
  toggleUserActiveAction,
  assignUserLocationAction,
  resetUserPasswordAction,
  forcePasswordChangeAction,
} from '@/app/actions/catalog'
import { formatDateTimeBR } from '@/lib/format'
import { StatusBadge } from '@/components/StatusBadge'

interface ProfileRow {
  id: string
  email: string
  username?: string | null
  full_name: string
  role: 'admin' | 'pdv'
  active: boolean
  must_change_password?: boolean
  password_updated_at?: string | null
}

interface PdvOption {
  id: string
  code: string
  name: string
}

interface LinkRow {
  id: string
  user_id: string
  location_id: string
  active: boolean
  locations: { code: string; name: string } | null
}

export function UsuariosClient({
  profiles,
  pdvs,
  links,
}: {
  profiles: ProfileRow[]
  pdvs: PdvOption[]
  links: LinkRow[]
}) {
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [passwordModalUser, setPasswordModalUser] = useState<ProfileRow | null>(null)
  const [newPassword, setNewPassword] = useState('')
  const [forceChangeOnReset, setForceChangeOnReset] = useState(true)

  async function onInvite(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setBusy(true)
    setFeedback(null)
    const form = e.currentTarget
    const fd = new FormData(form)
    const res = await inviteUserAction(fd)
    setBusy(false)
    if (res.ok) {
      setFeedback({ type: 'ok', text: 'Usuário convidado/criado com sucesso.' })
      form.reset()
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Erro ao convidar usuário.' })
    }
  }

  async function onAssignLink(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setBusy(true)
    setFeedback(null)
    const form = e.currentTarget
    const fd = new FormData(form)
    const res = await assignUserLocationAction(fd)
    setBusy(false)
    if (res.ok) {
      setFeedback({ type: 'ok', text: 'Vínculo atualizado.' })
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Erro ao atualizar vínculo.' })
    }
  }

  async function onToggleUser(userId: string, active: boolean) {
    setBusy(true)
    setFeedback(null)
    const res = await toggleUserActiveAction(userId, active)
    setBusy(false)
    if (res.ok) {
      setFeedback({ type: 'ok', text: active ? 'Usuário ativado.' : 'Usuário desativado.' })
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Erro ao atualizar usuário.' })
    }
  }

  async function onSubmitResetPassword(e: React.FormEvent) {
    e.preventDefault()
    if (!passwordModalUser) return
    setBusy(true)
    setFeedback(null)
    const res = await resetUserPasswordAction(passwordModalUser.id, newPassword, forceChangeOnReset)
    setBusy(false)
    if (res.ok) {
      setFeedback({
        type: 'ok',
        text: `Nova senha definida para ${passwordModalUser.full_name} (${passwordModalUser.username ? '@' + passwordModalUser.username : passwordModalUser.email})${
          forceChangeOnReset ? ' — troca obrigatória ativada no próximo login.' : '.'
        }`,
      })
      setPasswordModalUser(null)
      setNewPassword('')
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Erro ao redefinir senha.' })
    }
  }

  async function onToggleForceChange(p: ProfileRow) {
    setBusy(true)
    setFeedback(null)
    const next = !p.must_change_password
    const res = await forcePasswordChangeAction(p.id, next)
    setBusy(false)
    if (res.ok) {
      setFeedback({
        type: 'ok',
        text: next
          ? `${p.full_name} será obrigado a trocar a senha no próximo acesso.`
          : `Obrigatoriedade de troca removida para ${p.full_name}.`,
      })
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Erro ao atualizar regra de senha.' })
    }
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-zinc-100">Usuários e Vínculos com PDVs</h1>
        <p className="text-sm text-zinc-400">
          Contas individuais criadas pela administração OXIUM. Os administradores compartilham o controle de logins, vínculos e redefinição de senhas.
        </p>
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
        <form onSubmit={onInvite} className="rounded-xl border border-zinc-800 bg-[#121216] p-5 space-y-4">
          <h2 className="text-base font-semibold text-[#d4af37]">Criar Usuário (Login por Usuário e Senha)</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Nome Completo *</label>
              <input name="fullName" required placeholder="Parceiro Paulista" className="w-full px-3 py-2 rounded-lg border text-sm" />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Usuário de Login *</label>
              <input name="username" required placeholder="ex: nexxus" pattern="[a-z0-9._-]{3,40}" className="w-full px-3 py-2 rounded-lg border text-sm lowercase" />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Senha *</label>
              <input name="tempPassword" type="password" minLength={6} placeholder="Mínimo 6 caracteres" className="w-full px-3 py-2 rounded-lg border text-sm" />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">E-mail (opcional se tiver senha)</label>
              <input name="email" type="email" placeholder="parceiro@oxium.com.br" className="w-full px-3 py-2 rounded-lg border text-sm" />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Perfil *</label>
              <select name="role" defaultValue="pdv" className="w-full px-3 py-2 rounded-lg border text-sm">
                <option value="pdv">Responsável pelo PDV</option>
                <option value="admin">Administração OXIUM</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">PDV Inicial (se perfil PDV)</label>
              <select name="locationId" className="w-full px-3 py-2 rounded-lg border text-sm">
                <option value="">Sem vínculo inicial</option>
                {pdvs.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} — {p.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <button
            type="submit"
            disabled={busy}
            className="px-4 py-2 rounded-lg bg-[#d4af37] hover:bg-[#e5c158] text-zinc-950 font-semibold text-sm cursor-pointer"
          >
            {busy ? 'Salvando...' : 'Criar / Enviar Convite'}
          </button>
        </form>

        <form onSubmit={onAssignLink} className="rounded-xl border border-zinc-800 bg-[#121216] p-5 space-y-4 h-fit">
          <h2 className="text-base font-semibold text-[#d4af37]">Vincular / Desvincular PDV</h2>
          <div className="space-y-3">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Usuário *</label>
              <select name="userId" required className="w-full px-3 py-2 rounded-lg border text-sm">
                <option value="">Selecione</option>
                {profiles.filter((p) => p.role === 'pdv').map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.full_name} ({p.username ? `@${p.username}` : p.email})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">PDV *</label>
              <select name="locationId" required className="w-full px-3 py-2 rounded-lg border text-sm">
                <option value="">Selecione</option>
                {pdvs.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} — {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Ação</label>
              <select name="active" defaultValue="true" className="w-full px-3 py-2 rounded-lg border text-sm">
                <option value="true">Ativar vínculo</option>
                <option value="false">Desativar vínculo</option>
              </select>
            </div>
          </div>
          <button
            type="submit"
            disabled={busy}
            className="px-4 py-2 rounded-lg bg-[#d4af37] hover:bg-[#e5c158] disabled:opacity-50 text-zinc-950 font-semibold text-sm cursor-pointer"
          >
            {busy ? 'Salvando...' : 'Atualizar Vínculo'}
          </button>
        </form>
      </div>

      {/* Modal/Painel de Redefinição e Troca Obrigatória de Senha */}
      {passwordModalUser && (
        <form onSubmit={onSubmitResetPassword} className="rounded-xl border border-[#d4af37]/50 bg-[#18181f] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold text-[#d4af37]">
                Definir Nova Senha — {passwordModalUser.full_name}
              </h3>
              <p className="text-xs text-zinc-400">
                Login: <span className="font-mono text-zinc-200">{passwordModalUser.username ? `@${passwordModalUser.username}` : passwordModalUser.email}</span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setPasswordModalUser(null)
                setNewPassword('')
              }}
              className="text-xs text-zinc-400 hover:text-white cursor-pointer"
            >
              Fechar
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Nova senha provisória (mín. 6 caracteres) *</label>
              <input
                type="text"
                minLength={6}
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Ex: Oxium123"
                className="w-full px-3 py-2 rounded-lg border text-sm font-mono"
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-zinc-200 pb-2">
              <input
                type="checkbox"
                checked={forceChangeOnReset}
                onChange={(e) => setForceChangeOnReset(e.target.checked)}
              />
              Forçar troca da senha pelo usuário no próximo login
            </label>
          </div>
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-lg bg-[#d4af37] hover:bg-[#e5c158] text-zinc-950 font-semibold text-sm cursor-pointer"
            >
              {busy ? 'Salvando...' : 'Aplicar Nova Senha'}
            </button>
          </div>
        </form>
      )}

      <div className="rounded-xl border border-zinc-800 bg-[#121216] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-zinc-800 space-y-1">
          <h3 className="text-sm font-semibold text-zinc-200">Contas Cadastradas ({profiles.length})</h3>
          <p className="text-xs text-zinc-400">
            Por segurança criptográfica do Supabase Auth, senhas já salvas não ficam legíveis. Em caso de esquecimento, defina uma nova senha provisória ou force a troca no próximo acesso.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-zinc-900/80 text-zinc-400 text-xs uppercase">
              <tr>
                <th className="px-4 py-3">Usuário / E-mail</th>
                <th className="px-4 py-3">Perfil</th>
                <th className="px-4 py-3">PDVs Vinculados</th>
                <th className="px-4 py-3">Senha / Acesso</th>
                <th className="px-4 py-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/80">
              {profiles.map((p) => {
                const userLinks = links.filter((l) => l.user_id === p.id && l.active)
                return (
                  <tr key={p.id}>
                    <td className="px-4 py-3">
                      <div className="font-medium text-zinc-100">{p.full_name}</div>
                      <div className="text-xs text-[#d4af37] font-mono">
                        {p.username ? `@${p.username}` : 'sem usuário'} <span className="text-zinc-500">· {p.email}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge label={p.role === 'admin' ? 'Administração' : 'PDV'} tone={p.role === 'admin' ? 'gold' : 'blue'} />
                    </td>
                    <td className="px-4 py-3 text-xs text-zinc-300">
                      {p.role === 'admin'
                        ? 'Acesso global'
                        : userLinks.length > 0
                          ? userLinks.map((l) => l.locations?.code).join(', ')
                          : 'Sem vínculo ativo'}
                    </td>
                    <td className="px-4 py-3 space-y-1">
                      <div className="flex flex-wrap gap-1">
                        <StatusBadge label={p.active ? 'Ativo' : 'Inativo'} tone={p.active ? 'green' : 'red'} />
                        {p.must_change_password && <StatusBadge label="Troca obrigatória" tone="amber" />}
                      </div>
                      {p.password_updated_at && (
                        <div className="text-[11px] text-zinc-500">
                          Senha alt.: {formatDateTimeBR(p.password_updated_at)}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right space-x-1.5 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => {
                          setPasswordModalUser(p)
                          setNewPassword('')
                          setForceChangeOnReset(true)
                        }}
                        className="px-2.5 py-1 rounded border border-[#d4af37]/40 hover:bg-amber-500/10 text-xs text-[#d4af37] cursor-pointer"
                      >
                        Nova Senha
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => onToggleForceChange(p)}
                        className="px-2.5 py-1 rounded border border-zinc-700 hover:bg-zinc-800 disabled:opacity-50 text-xs text-zinc-200 cursor-pointer"
                      >
                        {p.must_change_password ? 'Liberar Acesso' : 'Forçar Troca'}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => onToggleUser(p.id, !p.active)}
                        className="px-2.5 py-1 rounded border border-zinc-700 hover:bg-zinc-800 disabled:opacity-50 text-xs text-zinc-200 cursor-pointer"
                      >
                        {p.active ? 'Desativar' : 'Ativar'}
                      </button>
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
