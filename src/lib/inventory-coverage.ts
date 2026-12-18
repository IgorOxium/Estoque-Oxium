export interface OpeningCoverageRow {
  location_id: string
  variant_id: string
  status: string
}

export function isSkuCountComplete(rows: OpeningCoverageRow[], locationId: string, variantId: string): boolean {
  const records = rows.filter((row) => row.location_id === locationId && row.variant_id === variantId)
  return records.some((row) => row.status === 'approved') &&
    records.every((row) => row.status === 'approved' || row.status === 'rejected')
}

export function locationCoverage(rows: OpeningCoverageRow[], locationId: string, variantIds: string[]) {
  const confirmed = variantIds.filter((id) => isSkuCountComplete(rows, locationId, id)).length
  return { confirmed, total: variantIds.length, complete: variantIds.length > 0 && confirmed === variantIds.length }
}
