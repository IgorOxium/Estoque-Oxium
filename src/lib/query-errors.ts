export function assertQueriesSucceeded(results: Array<{ error: unknown }>): void {
  const errors = results.map((result) => result.error).filter(Boolean)
  if (errors.length > 0) {
    console.error('[OXIUM] Falha em consulta ao Supabase:', JSON.stringify(errors))
    throw new Error('Não foi possível carregar os dados do estoque. Confira a conexão e as migrations do ambiente.')
  }
}
