export function assertQueriesSucceeded(results: Array<{ error: unknown }>): void {
  if (results.some((result) => result.error)) {
    throw new Error('Não foi possível carregar os dados do estoque. Confira a conexão e as migrations do ambiente.')
  }
}
