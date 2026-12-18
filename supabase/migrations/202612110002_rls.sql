-- OXIUM Estoque - Row Level Security (RLS) e Proteção de Escrita

CREATE OR REPLACE FUNCTION public.user_has_any_active_location()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_admin() OR EXISTS (
    SELECT 1
    FROM public.profiles p
    JOIN public.user_locations ul ON ul.user_id = p.id
    JOIN public.locations l ON l.id = ul.location_id
    WHERE p.id = auth.uid()
      AND p.active = true
      AND ul.active = true
      AND l.active = true
  );
$$;

-- Habilitar RLS em todas as tabelas
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_variants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_variant_costs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.location_sku_thresholds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_balances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.replenishment_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transfer_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transfer_divergences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transfer_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.opening_inventories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_counts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.idempotency_keys ENABLE ROW LEVEL SECURITY;

-- PROFILES
CREATE POLICY profiles_select ON public.profiles
  FOR SELECT TO authenticated
  USING (id = auth.uid() OR public.is_admin());

CREATE POLICY profiles_admin_write ON public.profiles
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- LOCATIONS
CREATE POLICY locations_select ON public.locations
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR (public.user_has_any_active_location() AND type = 'central')
    OR public.user_has_location_access(id)
  );

CREATE POLICY locations_admin_write ON public.locations
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- USER_LOCATIONS
CREATE POLICY user_locations_select ON public.user_locations
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_admin());

CREATE POLICY user_locations_admin_write ON public.user_locations
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- PRODUCTS, VARIANTS, LOTS (somente leitura para usuários ativos com vínculo ou admin)
CREATE POLICY products_select ON public.products
  FOR SELECT TO authenticated
  USING (public.user_has_any_active_location());

CREATE POLICY products_admin_write ON public.products
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

CREATE POLICY product_variants_select ON public.product_variants
  FOR SELECT TO authenticated
  USING (public.user_has_any_active_location());

CREATE POLICY product_variants_admin_write ON public.product_variants
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

CREATE POLICY lots_select ON public.lots
  FOR SELECT TO authenticated
  USING (public.user_has_any_active_location());

CREATE POLICY lots_admin_write ON public.lots
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- CUSTOS: estritamente restrito à administração
CREATE POLICY product_variant_costs_admin_only ON public.product_variant_costs
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- MÍNIMOS/MÁXIMOS POR LOCAL
CREATE POLICY location_sku_thresholds_select ON public.location_sku_thresholds
  FOR SELECT TO authenticated
  USING (public.user_has_location_access(location_id));

CREATE POLICY location_sku_thresholds_admin_write ON public.location_sku_thresholds
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- SALDOS OFICIAIS: somente leitura com escopo; escrita exclusivamente via RPC SECURITY DEFINER
CREATE POLICY inventory_balances_select ON public.inventory_balances
  FOR SELECT TO authenticated
  USING (public.user_has_location_access(location_id));

-- MOVIMENTAÇÕES: somente leitura com escopo; escrita exclusivamente via RPC SECURITY DEFINER
CREATE POLICY inventory_movements_select ON public.inventory_movements
  FOR SELECT TO authenticated
  USING (public.user_has_location_access(location_id));

-- ABERTURA DE INVENTÁRIO
CREATE POLICY opening_inventories_select ON public.opening_inventories
  FOR SELECT TO authenticated
  USING (public.user_has_location_access(location_id));

-- CONTAGENS POSTERIORES
CREATE POLICY inventory_counts_select ON public.inventory_counts
  FOR SELECT TO authenticated
  USING (public.user_has_location_access(location_id));

-- SOLICITAÇÕES DE REPOSIÇÃO
CREATE POLICY replenishment_requests_select ON public.replenishment_requests
  FOR SELECT TO authenticated
  USING (public.user_has_location_access(pdv_location_id));

-- TRANSFERÊNCIAS E LINHAS/DIVERGÊNCIAS/EVENTOS
CREATE POLICY transfers_select ON public.transfers
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR public.user_has_location_access(from_location_id)
    OR public.user_has_location_access(to_location_id)
  );

CREATE POLICY transfer_lines_select ON public.transfer_lines
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.transfers t
      WHERE t.id = transfer_id
        AND (
          public.is_admin()
          OR public.user_has_location_access(t.from_location_id)
          OR public.user_has_location_access(t.to_location_id)
        )
    )
  );

CREATE POLICY transfer_divergences_select ON public.transfer_divergences
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.transfers t
      WHERE t.id = transfer_id
        AND (
          public.is_admin()
          OR public.user_has_location_access(t.from_location_id)
          OR public.user_has_location_access(t.to_location_id)
        )
    )
  );

CREATE POLICY transfer_events_select ON public.transfer_events
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.transfers t
      WHERE t.id = transfer_id
        AND (
          public.is_admin()
          OR public.user_has_location_access(t.from_location_id)
          OR public.user_has_location_access(t.to_location_id)
        )
    )
  );

-- IDEMPOTENCY KEYS
CREATE POLICY idempotency_keys_select ON public.idempotency_keys
  FOR SELECT TO authenticated
  USING (actor_id = auth.uid() OR public.is_admin());
