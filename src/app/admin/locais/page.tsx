import { assertQueriesSucceeded } from '@/lib/query-errors'
import { createClient } from '@/lib/supabase/server'
import { requireAdmin } from '@/lib/supabase/auth'
import { LocaisClient } from './LocaisClient'

export default async function LocaisPage() {
  await requireAdmin()
  const supabase = await createClient()

  const queryResults = await Promise.all([
    supabase
      .from('locations')
      .select('id, code, name, type, city, address, responsible_name, phone, email, active')
      .order('type')
      .order('name'),
    supabase.from('product_variants').select('id, sku, flavor, default_min_qty, default_max_qty, products(name)').eq('active', true).order('sku'),
    supabase
      .from('location_sku_thresholds')
      .select('id, location_id, variant_id, min_qty, max_qty, locations(code, name), product_variants(sku, flavor)'),
  ])
  assertQueriesSucceeded(queryResults)
  const [{ data: locations }, { data: variants }, { data: thresholds }] = queryResults

  const enrichedThresholds = (thresholds ?? []).map((t) => ({
    ...t,
    locations: (Array.isArray(t.locations) ? t.locations[0] : t.locations) as { code: string; name: string } | null,
    product_variants: (Array.isArray(t.product_variants) ? t.product_variants[0] : t.product_variants) as {
      sku: string
      flavor: string
    } | null,
  }))

  return (
    <LocaisClient
      locations={locations ?? []}
      variants={variants ?? []}
      thresholds={enrichedThresholds}
    />
  )
}
