-- OXIUM Estoque - Perfil do usuário, dados fiscais do PDV (CNPJ), troca obrigatória de senha e pré-preparo de preços locais

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS must_change_password boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS password_updated_at timestamptz;

ALTER TABLE public.locations
  ADD COLUMN IF NOT EXISTS legal_name text,
  ADD COLUMN IF NOT EXISTS cnpj text,
  ADD COLUMN IF NOT EXISTS state_registration text,
  ADD COLUMN IF NOT EXISTS notes text;

-- Pré-preparo futuro para preços locais de saída por PDV e SKU (sem UI ativa nesta versão)
CREATE TABLE IF NOT EXISTS public.location_sku_prices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  location_id uuid NOT NULL REFERENCES public.locations(id) ON DELETE CASCADE,
  variant_id uuid NOT NULL REFERENCES public.product_variants(id) ON DELETE CASCADE,
  sale_price_cents integer NOT NULL CHECK (sale_price_cents >= 0),
  active boolean NOT NULL DEFAULT true,
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (location_id, variant_id)
);

CREATE TRIGGER trg_location_sku_prices_updated_at
  BEFORE UPDATE ON public.location_sku_prices
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.location_sku_prices ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS location_sku_prices_select ON public.location_sku_prices;
CREATE POLICY location_sku_prices_select ON public.location_sku_prices
  FOR SELECT TO authenticated
  USING (public.user_has_location_access(location_id));

DROP POLICY IF EXISTS location_sku_prices_write ON public.location_sku_prices;
CREATE POLICY location_sku_prices_write ON public.location_sku_prices
  FOR ALL TO authenticated
  USING (public.is_admin() OR public.user_has_location_access(location_id))
  WITH CHECK (public.is_admin() OR public.user_has_location_access(location_id));

REVOKE ALL ON TABLE public.location_sku_prices FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.location_sku_prices TO authenticated;

-- RPC segura para o responsável do PDV atualizar apenas os dados cadastrais/fiscais da própria unidade
CREATE OR REPLACE FUNCTION public.rpc_update_my_pdv_details(
  p_location_id uuid,
  p_legal_name text DEFAULT NULL,
  p_cnpj text DEFAULT NULL,
  p_city text DEFAULT NULL,
  p_address text DEFAULT NULL,
  p_responsible_name text DEFAULT NULL,
  p_phone text DEFAULT NULL,
  p_email text DEFAULT NULL,
  p_state_registration text DEFAULT NULL,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean_cnpj text;
BEGIN
  IF NOT public.is_active_user() THEN
    RAISE EXCEPTION 'Usuário inativo ou não autenticado.';
  END IF;

  IF NOT public.user_has_location_access(p_location_id) THEN
    RAISE EXCEPTION 'Sem permissão para editar os dados deste PDV.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.locations
    WHERE id = p_location_id AND active = true AND (type = 'pdv' OR public.is_admin())
  ) THEN
    RAISE EXCEPTION 'Local inválido ou inativo.';
  END IF;

  v_clean_cnpj := NULLIF(regexp_replace(COALESCE(p_cnpj, ''), '\D', '', 'g'), '');
  IF v_clean_cnpj IS NOT NULL AND length(v_clean_cnpj) <> 14 THEN
    RAISE EXCEPTION 'CNPJ inválido: informe exatamente 14 dígitos.';
  END IF;

  UPDATE public.locations
  SET legal_name = NULLIF(btrim(p_legal_name), ''),
      cnpj = NULLIF(btrim(p_cnpj), ''),
      city = NULLIF(btrim(p_city), ''),
      address = NULLIF(btrim(p_address), ''),
      responsible_name = NULLIF(btrim(p_responsible_name), ''),
      phone = NULLIF(btrim(p_phone), ''),
      email = NULLIF(btrim(p_email), ''),
      state_registration = NULLIF(btrim(p_state_registration), ''),
      notes = NULLIF(btrim(p_notes), '')
  WHERE id = p_location_id;

  RETURN jsonb_build_object('ok', true, 'location_id', p_location_id);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_update_my_pdv_details(uuid, text, text, text, text, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_update_my_pdv_details(uuid, text, text, text, text, text, text, text, text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
