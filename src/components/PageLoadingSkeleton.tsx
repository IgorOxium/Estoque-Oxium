export function PageLoadingSkeleton() {
  return (
    <div className="space-y-6 animate-pulse" aria-busy="true" aria-label="Carregando página">
      <div className="h-0.5 w-full rounded-full bg-gradient-to-r from-transparent via-[#d4af37] to-transparent" />
      <div className="space-y-2">
        <div className="h-7 w-56 rounded-lg bg-zinc-800/80" />
        <div className="h-4 w-80 max-w-full rounded bg-zinc-900" />
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-24 rounded-xl border border-zinc-800/80 bg-[#121216] p-4 space-y-2">
            <div className="h-3 w-20 rounded bg-zinc-800" />
            <div className="h-6 w-14 rounded bg-zinc-700/70" />
          </div>
        ))}
      </div>
      <div className="rounded-xl border border-zinc-800/80 bg-[#121216] p-4 space-y-3">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="h-11 rounded-lg bg-zinc-900/80" />
        ))}
      </div>
    </div>
  )
}
