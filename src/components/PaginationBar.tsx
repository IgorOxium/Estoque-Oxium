import Link from 'next/link'

interface PaginationBarProps {
  basePath: string
  pageParam: string
  page: number
  hasNext: boolean
  otherParams?: Record<string, string | number | undefined>
  label?: string
}

function buildHref(
  basePath: string,
  pageParam: string,
  targetPage: number,
  otherParams?: Record<string, string | number | undefined>
): string {
  const sp = new URLSearchParams()
  if (otherParams) {
    for (const [k, v] of Object.entries(otherParams)) {
      if (v !== undefined && v !== '' && String(v) !== '1') {
        sp.set(k, String(v))
      }
    }
  }
  if (targetPage > 1) {
    sp.set(pageParam, String(targetPage))
  }
  const qs = sp.toString()
  return qs ? `${basePath}?${qs}` : basePath
}

export function PaginationBar({
  basePath,
  pageParam,
  page,
  hasNext,
  otherParams,
  label,
}: PaginationBarProps) {
  if (page <= 1 && !hasNext) return null

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-t border-zinc-800 bg-zinc-950/40 text-xs text-zinc-400">
      <span>
        {label ? `${label} · ` : ''}Página <strong className="text-zinc-200">{page}</strong>
      </span>
      <div className="flex items-center gap-2">
        {page > 1 ? (
          <Link
            href={buildHref(basePath, pageParam, page - 1, otherParams)}
            className="px-3 py-1.5 rounded-lg border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-zinc-200 font-medium transition"
          >
            ← Anterior
          </Link>
        ) : (
          <span className="px-3 py-1.5 rounded-lg border border-zinc-800/70 text-zinc-600 cursor-not-allowed">
            ← Anterior
          </span>
        )}
        {hasNext ? (
          <Link
            href={buildHref(basePath, pageParam, page + 1, otherParams)}
            className="px-3 py-1.5 rounded-lg border border-[#d4af37]/50 bg-[#d4af37]/10 hover:bg-[#d4af37]/20 text-[#d4af37] font-medium transition"
          >
            Próxima →
          </Link>
        ) : (
          <span className="px-3 py-1.5 rounded-lg border border-zinc-800/70 text-zinc-600 cursor-not-allowed">
            Próxima →
          </span>
        )}
      </div>
    </div>
  )
}
