import { assertQueriesSucceeded } from '@/lib/query-errors'
import { createClient } from '@/lib/supabase/server'
import { requireAdmin } from '@/lib/supabase/auth'
import { CadastrosClient } from './CadastrosClient'

export default async function CadastrosPage() {
  await requireAdmin()
  const supabase = await createClient()

  const queryResults = await Promise.all([
    supabase
      .from('product_variants')
      .select('id, sku, flavor, presentation, reference_price_cents, default_min_qty, default_max_qty, active, products(name, category)')
      .order('sku'),
    supabase.from('product_variant_costs').select('variant_id, unit_cost_cents'),
    supabase
      .from('lots')
      .select('id, variant_id, lot_code, expiration_date, product_variants(sku, flavor)')
      .order('expiration_date', { ascending: true }),
  ])
  assertQueriesSucceeded(queryResults)
  const [{ data: variants }, { data: costs }, { data: lots }] = queryResults

  const costMap = new Map<string, number>()
  for (const c of costs ?? []) costMap.set(c.variant_id, c.unit_cost_cents)

  const enrichedVariants = (variants ?? []).map((v) => ({
    ...v,
    products: (Array.isArray(v.products) ? v.products[0] : v.products) as { name: string; category: string } | null,
    unit_cost_cents: costMap.get(v.id) ?? 0,
  }))

  const enrichedLots = (lots ?? []).map((l) => ({
    ...l,
    product_variants: (Array.isArray(l.product_variants) ? l.product_variants[0] : l.product_variants) as {
      sku: string
      flavor: string
    } | null,
  }))

  return <CadastrosClient variants={enrichedVariants} lots={enrichedLots} />
}
