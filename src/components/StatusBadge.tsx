interface StatusBadgeProps {
  label: string
  tone?: 'neutral' | 'gold' | 'green' | 'amber' | 'red' | 'blue'
}

const TONE_CLASSES: Record<NonNullable<StatusBadgeProps['tone']>, string> = {
  neutral: 'bg-zinc-800 text-zinc-200 border-zinc-700',
  gold: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
  green: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
  amber: 'bg-orange-500/15 text-orange-300 border-orange-500/40',
  red: 'bg-red-500/15 text-red-300 border-red-500/40',
  blue: 'bg-sky-500/15 text-sky-300 border-sky-500/40',
}

export function StatusBadge({ label, tone = 'neutral' }: StatusBadgeProps) {
  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border whitespace-nowrap ${TONE_CLASSES[tone]}`}
    >
      {label}
    </span>
  )
}

export function transferStatusTone(status: string): NonNullable<StatusBadgeProps['tone']> {
  switch (status) {
    case 'received':
      return 'green'
    case 'approved':
    case 'in_transit':
    case 'partial_receipt':
      return 'blue'
    case 'awaiting_acceptance':
      return 'gold'
    case 'closed_with_issue':
      return 'amber'
    case 'rejected':
    case 'cancelled':
      return 'red'
    default:
      return 'neutral'
  }
}
