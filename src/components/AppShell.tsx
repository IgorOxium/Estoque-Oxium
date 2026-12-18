'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import {
  LayoutDashboard,
  Package,
  ArrowLeftRight,
  ClipboardCheck,
  Store,
  Users,
  LogOut,
  ShoppingBag,
  History,
  UserCircle,
  Menu,
  X,
} from 'lucide-react'
import { useEffect, useState } from 'react'

interface NavItem {
  href: string
  label: string
  icon: React.ReactNode
}

interface AppShellProps {
  userName: string
  roleLabel: string
  mode: 'admin' | 'pdv'
  mustChangePassword?: boolean
  children: React.ReactNode
}

const ADMIN_NAV: NavItem[] = [
  { href: '/admin', label: 'Painel Consolidado', icon: <LayoutDashboard className="w-4 h-4" /> },
  { href: '/admin/transferencias', label: 'Transferências', icon: <ArrowLeftRight className="w-4 h-4" /> },
  { href: '/admin/operacoes', label: 'Operações da Central', icon: <ShoppingBag className="w-4 h-4" /> },
  { href: '/admin/inventario', label: 'Abertura e Inventário', icon: <ClipboardCheck className="w-4 h-4" /> },
  { href: '/admin/cadastros', label: 'Produtos e Lotes', icon: <Package className="w-4 h-4" /> },
  { href: '/admin/locais', label: 'Central e PDVs', icon: <Store className="w-4 h-4" /> },
  { href: '/admin/usuarios', label: 'Usuários e Vínculos', icon: <Users className="w-4 h-4" /> },
  { href: '/admin/perfil', label: 'Meu Perfil', icon: <UserCircle className="w-4 h-4" /> },
]

const PDV_NAV: NavItem[] = [
  { href: '/pdv', label: 'Meu Estoque', icon: <Store className="w-4 h-4" /> },
  { href: '/pdv/transferencias', label: 'Reposição e Remessas', icon: <ArrowLeftRight className="w-4 h-4" /> },
  { href: '/pdv/operacoes', label: 'Vendas e Ocorrências', icon: <ShoppingBag className="w-4 h-4" /> },
  { href: '/pdv/historico', label: 'Histórico', icon: <History className="w-4 h-4" /> },
  { href: '/pdv/perfil', label: 'Meu Perfil', icon: <UserCircle className="w-4 h-4" /> },
]

export function AppShell({ userName, roleLabel, mode, mustChangePassword = false, children }: AppShellProps) {
  const pathname = usePathname()
  const router = useRouter()
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const navItems = mode === 'admin' ? ADMIN_NAV : PDV_NAV
  const profilePath = mode === 'admin' ? '/admin/perfil' : '/pdv/perfil'

  useEffect(() => {
    if (mustChangePassword && pathname !== profilePath) {
      router.replace(profilePath)
    }
  }, [mustChangePassword, pathname, profilePath, router])

  async function handleLogout() {
    const supabase = createClient()
    await supabase.auth.signOut()
    router.push('/login')
    router.refresh()
  }

  return (
    <div className="min-h-screen flex flex-col md:flex-row bg-[#09090b] text-zinc-50">
      {/* Sidebar Desktop */}
      <aside className="hidden md:flex md:w-64 md:flex-col border-r border-zinc-800 bg-[#101014]">
        <div className="p-5 border-b border-zinc-800 flex items-center justify-between">
          <div>
            <span className="text-lg font-bold tracking-wider text-[#d4af37]">OXIUM</span>
            <p className="text-xs text-zinc-400">Controle de Estoque</p>
          </div>
          <span className="text-[11px] uppercase px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 font-semibold">
            {mode === 'admin' ? 'Admin' : 'PDV'}
          </span>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {navItems.map((item) => {
            const active = pathname === item.href
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition ${
                  active
                    ? 'bg-[#d4af37] text-zinc-950 font-semibold'
                    : 'text-zinc-300 hover:bg-zinc-800/80 hover:text-white'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </Link>
            )
          })}
        </nav>

        <div className="p-4 border-t border-zinc-800 space-y-3">
          <div>
            <p className="text-sm font-medium text-zinc-100 truncate">{userName}</p>
            <p className="text-xs text-zinc-400 truncate">{roleLabel}</p>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-sm font-medium bg-zinc-900 hover:bg-zinc-800 text-zinc-200 border border-zinc-700 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            Sair
          </button>
        </div>
      </aside>

      {/* Topbar Mobile */}
      <header className="md:hidden sticky top-0 z-30 flex items-center justify-between px-4 py-3 bg-[#101014] border-b border-zinc-800">
        <div className="flex items-center gap-2">
          <span className="text-base font-bold tracking-wider text-[#d4af37]">OXIUM</span>
          <span className="text-[11px] uppercase px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 font-semibold">
            {mode === 'admin' ? 'Admin' : 'PDV'}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setMobileMenuOpen((v) => !v)}
          className="p-2 rounded-lg border border-zinc-700 text-zinc-200"
          aria-label="Abrir menu"
        >
          {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
        </button>
      </header>

      {/* Drawer Mobile */}
      {mobileMenuOpen && (
        <div className="md:hidden fixed inset-0 z-40 bg-black/80" onClick={() => setMobileMenuOpen(false)}>
          <div
            className="w-72 h-full bg-[#101014] border-r border-zinc-800 p-4 flex flex-col justify-between"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-2">
              <p className="text-xs uppercase tracking-wider text-zinc-400 px-2 pb-2 border-b border-zinc-800">
                {userName} · {roleLabel}
              </p>
              {navItems.map((item) => {
                const active = pathname === item.href
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileMenuOpen(false)}
                    className={`flex items-center gap-3 px-3 py-3 rounded-lg text-sm font-medium ${
                      active
                        ? 'bg-[#d4af37] text-zinc-950 font-semibold'
                        : 'text-zinc-200 hover:bg-zinc-800'
                    }`}
                  >
                    {item.icon}
                    <span>{item.label}</span>
                  </Link>
                )
              })}
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg text-sm font-medium bg-zinc-900 text-zinc-200 border border-zinc-700"
            >
              <LogOut className="w-4 h-4" />
              Sair
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 p-4 md:p-8 pb-24 md:pb-8 max-w-7xl w-full mx-auto">
        {mustChangePassword && pathname !== profilePath ? (
          <div className="max-w-lg mx-auto mt-12 rounded-xl border border-amber-500/40 bg-[#121216] p-6 text-center space-y-4">
            <h2 className="text-lg font-bold text-[#d4af37]">Troca de senha obrigatória</h2>
            <p className="text-sm text-zinc-300">
              A administração solicitou que você defina uma nova senha antes de acessar o painel.
            </p>
            <Link
              href={profilePath}
              className="inline-block px-4 py-2 rounded-lg bg-[#d4af37] text-zinc-950 font-semibold text-sm"
            >
              Ir para Meu Perfil
            </Link>
          </div>
        ) : (
          children
        )}
      </main>

      {/* Bottom Nav Mobile para PDV */}
      {mode === 'pdv' && (
        <nav className="md:hidden fixed bottom-0 left-0 right-0 z-20 bg-[#101014] border-t border-zinc-800 grid grid-cols-5">
          {PDV_NAV.map((item) => {
            const active = pathname === item.href
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex flex-col items-center justify-center py-2.5 px-1 text-[11px] gap-1 ${
                  active ? 'text-[#d4af37] font-semibold' : 'text-zinc-400'
                }`}
              >
                {item.icon}
                <span className="truncate max-w-full">{item.href === '/pdv/perfil' ? 'Perfil' : item.label.split(' ')[0]}</span>
              </Link>
            )
          })}
        </nav>
      )}
    </div>
  )
}
