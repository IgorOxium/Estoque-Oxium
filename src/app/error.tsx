'use client'

export default function AppError({ reset }: { reset: () => void }) {
  return <div className="p-8 space-y-4 text-zinc-100">
    <h1 className="text-xl font-semibold">Não foi possível carregar os dados</h1>
    <p>Confira sua conexão e tente novamente. Se o problema continuar, contate a administração OXIUM.</p>
    <button onClick={reset} className="px-4 py-2 rounded bg-[#d4af37] text-zinc-950">Tentar novamente</button>
  </div>
}
