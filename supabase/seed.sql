-- OXIUM Estoque - Seed de Desenvolvimento (NÃO EXECUTAR EM PRODUÇÃO REAL)
-- Cria Central, PDVs fictícios para homologação, produtos reais base (OX-NEX, OX-FRV) e lotes iniciais.

INSERT INTO public.locations (code, name, type, city, address, responsible_name, phone, email)
VALUES
  ('CENTRAL', 'Central OXIUM', 'central', 'São Paulo', 'Av. Paulista, 1000 - Galpão Logístico', 'Administração OXIUM', '(11) 99999-0000', 'central@oxium.com.br'),
  ('PDV-PILOTO', 'PDV Piloto Paulista', 'pdv', 'São Paulo', 'Rua Augusta, 500', 'Parceiro Piloto A', '(11) 98888-1111', 'piloto@oxium.com.br'),
  ('PDV-TESTE-B', 'PDV Homologação Pinheiros', 'pdv', 'São Paulo', 'Rua dos Pinheiros, 320', 'Parceiro Teste B', '(11) 97777-2222', 'pinheiros@oxium.com.br')
ON CONFLICT (code) DO NOTHING;

WITH prod AS (
  INSERT INTO public.products (name, category, description)
  VALUES ('OXIUM Nexus', 'Suplementos', 'Linha OXIUM Nexus funcional em pó')
  ON CONFLICT DO NOTHING
  RETURNING id
),
existing_prod AS (
  SELECT id FROM prod
  UNION ALL
  SELECT id FROM public.products WHERE name = 'OXIUM Nexus' LIMIT 1
),
v1 AS (
  INSERT INTO public.product_variants (product_id, sku, flavor, presentation, reference_price_cents, default_min_qty, default_max_qty)
  SELECT id, 'OX-NEX', 'Nexus Limão', 'Pote 300g', 14900, 20, 200 FROM existing_prod
  ON CONFLICT (sku) DO NOTHING
  RETURNING id
),
v2 AS (
  INSERT INTO public.product_variants (product_id, sku, flavor, presentation, reference_price_cents, default_min_qty, default_max_qty)
  SELECT id, 'OX-FRV', 'Frutas Vermelhas', 'Pote 300g', 14900, 15, 150 FROM existing_prod
  ON CONFLICT (sku) DO NOTHING
  RETURNING id
)
INSERT INTO public.product_variant_costs (variant_id, unit_cost_cents)
SELECT id, 5800 FROM v1
UNION ALL
SELECT id, 5800 FROM v2
ON CONFLICT (variant_id) DO NOTHING;

-- Lotes de exemplo (validades futuras e uma próxima de 30 dias para testar alertas)
INSERT INTO public.lots (variant_id, lot_code, expiration_date)
SELECT pv.id, 'LOTE-NEX-01', (CURRENT_DATE + INTERVAL '180 days')::date
FROM public.product_variants pv WHERE pv.sku = 'OX-NEX'
ON CONFLICT (variant_id, lot_code) DO NOTHING;

INSERT INTO public.lots (variant_id, lot_code, expiration_date)
SELECT pv.id, 'LOTE-NEX-PROX', (CURRENT_DATE + INTERVAL '20 days')::date
FROM public.product_variants pv WHERE pv.sku = 'OX-NEX'
ON CONFLICT (variant_id, lot_code) DO NOTHING;

INSERT INTO public.lots (variant_id, lot_code, expiration_date)
SELECT pv.id, 'LOTE-FRV-01', (CURRENT_DATE + INTERVAL '240 days')::date
FROM public.product_variants pv WHERE pv.sku = 'OX-FRV'
ON CONFLICT (variant_id, lot_code) DO NOTHING;
