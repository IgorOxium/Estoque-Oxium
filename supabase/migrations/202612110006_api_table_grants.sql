-- Permissões explícitas para a Data API. Independente dos defaults do projeto.
-- RLS permanece habilitada. Saldos, remessas e auditoria continuam sem escrita direta.
DO $$
DECLARE
  v_table text;
  v_rls boolean;
  v_tables text[] := ARRAY[
    'profiles', 'locations', 'user_locations', 'products', 'product_variants',
    'product_variant_costs', 'location_sku_thresholds', 'lots', 'inventory_balances',
    'replenishment_requests', 'transfers', 'transfer_lines', 'transfer_divergences',
    'transfer_events', 'inventory_movements', 'opening_inventories', 'inventory_counts',
    'idempotency_keys'
  ];
BEGIN
  IF to_regprocedure('public.internal_guard_variant_deactivation()') IS NULL THEN
    RAISE EXCEPTION 'Aplique as migrations 001–005 antes da migration 006.';
  END IF;

  -- Conferir todos os objetos e a proteção de linhas antes de conceder privilégios.
  FOREACH v_table IN ARRAY v_tables LOOP
    IF to_regclass('public.' || v_table) IS NULL THEN
      RAISE EXCEPTION 'Tabela public.% ausente. Confira as migrations anteriores.', v_table;
    END IF;
    SELECT relrowsecurity INTO v_rls FROM pg_class WHERE oid=to_regclass('public.' || v_table);
    IF NOT v_rls THEN
      RAISE EXCEPTION 'A tabela public.% está sem RLS. Reative e revise as políticas antes de expor a tabela.', v_table;
    END IF;
  END LOOP;

  GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
  FOREACH v_table IN ARRAY v_tables LOOP
    -- Também normaliza instalações antigas com grants amplos, sem afetar o owner.
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated, service_role', v_table);
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO authenticated', v_table);
  END LOOP;

  -- Cadastros são editados pela administração através do cliente autenticado.
  -- As políticas existentes verificam public.is_admin() para cada escrita.
  GRANT INSERT, UPDATE ON TABLE
    public.profiles, public.locations, public.user_locations,
    public.products, public.product_variants, public.product_variant_costs,
    public.location_sku_thresholds, public.lots
  TO authenticated;

  -- A chave de servidor é usada no app somente para provisionar perfis e vínculos
  -- depois de criar/convidar a conta no Auth. Não precisa escrever em estoques.
  GRANT SELECT, INSERT, UPDATE ON TABLE public.profiles, public.user_locations TO service_role;

  -- A geração do código da remessa acontece dentro das RPCs SECURITY DEFINER.
  REVOKE ALL ON SEQUENCE public.transfer_code_seq FROM PUBLIC, anon, authenticated, service_role;
END;
$$;

NOTIFY pgrst, 'reload schema';
