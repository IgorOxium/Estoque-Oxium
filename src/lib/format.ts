export const TZ_SAO_PAULO = 'America/Sao_Paulo'

export function todaySaoPaulo(): string {
  const now = new Date()
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ_SAO_PAULO,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const y = parts.find((p) => p.type === 'year')?.value
  const m = parts.find((p) => p.type === 'month')?.value
  const d = parts.find((p) => p.type === 'day')?.value
  return `${y}-${m}-${d}`
}

export function formatDateBR(dateStr: string | null | undefined): string {
  if (!dateStr) return '—'
  const [y, m, d] = dateStr.split('T')[0].split('-')
  if (!y || !m || !d) return dateStr
  return `${d}/${m}/${y}`
}

export function formatDateTimeBR(isoStr: string | null | undefined): string {
  if (!isoStr) return '—'
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: TZ_SAO_PAULO,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(isoStr))
}

export function formatBRL(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return '—'
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(cents / 100)
}

export function daysUntilExpiration(expirationDate: string): number {
  const today = todaySaoPaulo()
  const t1 = new Date(`${today}T00:00:00Z`).getTime()
  const t2 = new Date(`${expirationDate.split('T')[0]}T00:00:00Z`).getTime()
  return Math.round((t2 - t1) / (1000 * 60 * 60 * 24))
}

export const TRANSFER_STATUS_LABELS: Record<string, string> = {
  draft: 'Rascunho',
  awaiting_acceptance: 'Aguardando aceite',
  approved: 'Aprovada',
  rejected: 'Recusada',
  cancelled: 'Cancelada',
  in_transit: 'Em trânsito',
  partial_receipt: 'Recebimento parcial',
  received: 'Recebida',
  closed_with_issue: 'Encerrada com ocorrência',
}

export const MOVEMENT_TYPE_LABELS: Record<string, string> = {
  opening: 'Abertura de inventário',
  central_entry: 'Entrada na Central',
  transfer_dispatch: 'Despacho para PDV',
  transfer_receive: 'Recebimento em PDV',
  transfer_return_central: 'Retorno de trânsito à Central',
  transfer_loss: 'Baixa por perda em trânsito',
  reverse_dispatch: 'Despacho reverso (PDV → Central)',
  reverse_receive: 'Recebimento reverso na Central',
  reverse_return_pdv: 'Retorno de trânsito ao PDV',
  reverse_loss: 'Baixa por perda em trânsito reverso',
  sale: 'Venda / Saída',
  damage_block: 'Bloqueio por avaria',
  expiry_block: 'Bloqueio por vencimento',
  physical_writeoff: 'Baixa física',
  customer_return_blocked: 'Devolução de cliente (bloqueada)',
  return_release: 'Liberação após conferência',
  inventory_adjustment: 'Ajuste de inventário',
  compensating_adjustment: 'Movimento compensatório',
}

export const OPENING_STATUS_LABELS: Record<string, string> = {
  pending_count: 'Inventário pendente',
  counted: 'Contado (aguardando aprovação)',
  approved: 'Aprovado',
  rejected: 'Rejeitado',
  pending_lot_regularization: 'Lote pendente de identificação',
}

export function formatVariantLabel(
  v:
    | {
        sku?: string | null
        flavor?: string | null
        presentation?: string | null
        products?: { name?: string | null } | Array<{ name?: string | null }> | null
      }
    | null
    | undefined
): string {
  if (!v) return '—'
  const relProd = Array.isArray(v.products) ? v.products[0] : v.products
  const prodName = relProd?.name?.trim()
  const flavor = v.flavor?.trim()
  const detail =
    prodName && flavor && flavor !== 'Padrão'
      ? `${prodName} — ${flavor}`
      : prodName || flavor || ''
  return [v.sku, detail].filter(Boolean).join(' · ')
}

export const TRANSFER_EVENT_LABELS: Record<string, string> = {
  created: 'Rascunho criado', proposed: 'Proposta enviada', revised: 'Proposta revisada',
  accepted: 'Proposta aceita', rejected: 'Proposta recusada', cancelled: 'Cancelada',
  dispatched: 'Despacho registrado', received_partial: 'Recebimento parcial', received_full: 'Recebimento completo',
  divergence_reported: 'Divergência relatada', divergence_resolved: 'Divergência resolvida',
  transit_return: 'Retorno físico', transit_loss: 'Baixa em trânsito',
}
