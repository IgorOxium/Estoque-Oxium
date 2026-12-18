-- Correções locais de segurança e consistência. Aplicar somente após homologação.
-- Os arquivos 001–004 são preservados para instalações que já os aplicaram.
-- FKs falham explicitamente se já existirem associações de lote/SKU inconsistentes.
-- A correção é incremental: nunca cria uma base vazia por conta própria.
-- Verificar todos os pré-requisitos antes de executar qualquer alteração de schema.
DO $$
DECLARE
  v_missing_tables text;
  v_missing_functions text;
BEGIN
  SELECT string_agg(name, ', ' ORDER BY name) INTO v_missing_tables
  FROM unnest(ARRAY[
    'profiles', 'locations', 'user_locations', 'products', 'product_variants',
    'product_variant_costs', 'location_sku_thresholds', 'lots', 'inventory_balances',
    'replenishment_requests', 'transfers', 'transfer_lines', 'transfer_divergences',
    'transfer_events', 'inventory_movements', 'opening_inventories', 'inventory_counts',
    'idempotency_keys'
  ]) AS required(name)
  WHERE to_regclass('public.' || name) IS NULL;

  IF v_missing_tables IS NOT NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = 'A migration 005 exige as migrations 001–004 aplicadas neste banco.',
      DETAIL = 'Tabelas ausentes em public: ' || v_missing_tables,
      HINT = 'Confira o projeto selecionado. Em banco novo, aplique 001_schema, 002_rls, 003_rpcs_inventory e 004_rpcs_transfers, nessa ordem, antes da 005. O seed não cria o schema.';
  END IF;

  SELECT string_agg(signature, ', ' ORDER BY signature) INTO v_missing_functions
  FROM unnest(ARRAY[
    'public.user_has_any_active_location()',
    'public.rpc_record_sale(uuid,uuid,uuid,integer,text,text,text)',
    'public.rpc_report_transfer_divergence(uuid,uuid,text,integer,text)'
  ]) AS required(signature)
  WHERE to_regprocedure(signature) IS NULL;

  IF v_missing_functions IS NOT NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = 'As migrations de permissões e operações (002–004) estão incompletas neste banco.',
      DETAIL = 'Funções ausentes: ' || v_missing_functions,
      HINT = 'Confira o histórico e conclua as migrations anteriores antes da 005. Se o banco já contém dados, investigue o estado parcial em vez de repetir a migration 001.';
  END IF;
END;
$$;

ALTER TABLE public.lots ADD CONSTRAINT lots_id_variant_unique UNIQUE (id, variant_id);


ALTER TABLE public.inventory_balances DROP CONSTRAINT inventory_balances_lot_id_fkey;
ALTER TABLE public.inventory_balances ADD CONSTRAINT inventory_balances_lot_id_fkey
  FOREIGN KEY (lot_id, variant_id) REFERENCES public.lots(id, variant_id) ON DELETE RESTRICT;


ALTER TABLE public.inventory_movements DROP CONSTRAINT inventory_movements_lot_id_fkey;
ALTER TABLE public.inventory_movements ADD CONSTRAINT inventory_movements_lot_id_fkey
  FOREIGN KEY (lot_id, variant_id) REFERENCES public.lots(id, variant_id) ON DELETE RESTRICT;


ALTER TABLE public.opening_inventories DROP CONSTRAINT opening_inventories_lot_id_fkey;
ALTER TABLE public.opening_inventories ADD CONSTRAINT opening_inventories_lot_id_fkey
  FOREIGN KEY (lot_id, variant_id) REFERENCES public.lots(id, variant_id) ON DELETE RESTRICT;


ALTER TABLE public.inventory_counts DROP CONSTRAINT inventory_counts_lot_id_fkey;
ALTER TABLE public.inventory_counts ADD CONSTRAINT inventory_counts_lot_id_fkey
  FOREIGN KEY (lot_id, variant_id) REFERENCES public.lots(id, variant_id) ON DELETE RESTRICT;


ALTER TABLE public.transfer_lines DROP CONSTRAINT transfer_lines_lot_id_fkey;
ALTER TABLE public.transfer_lines ADD CONSTRAINT transfer_lines_lot_id_fkey
  FOREIGN KEY (lot_id, variant_id) REFERENCES public.lots(id, variant_id) ON DELETE RESTRICT;


-- Detectar inclusive alterações que retornem à quantidade original (problema ABA).
ALTER TABLE public.inventory_balances ADD COLUMN revision bigint NOT NULL DEFAULT 0;
ALTER TABLE public.inventory_counts ADD COLUMN reference_revision bigint NOT NULL DEFAULT 0;
UPDATE public.inventory_counts c SET reference_revision = b.revision
FROM public.inventory_balances b WHERE b.location_id=c.location_id AND b.lot_id=c.lot_id;
CREATE FUNCTION public.internal_increment_balance_revision() RETURNS trigger
LANGUAGE plpgsql SET search_path=public AS $$
BEGIN NEW.revision := OLD.revision + 1; RETURN NEW; END;
$$;
CREATE TRIGGER trg_balance_revision BEFORE UPDATE ON public.inventory_balances
FOR EACH ROW EXECUTE FUNCTION public.internal_increment_balance_revision();

CREATE OR REPLACE FUNCTION public.user_has_location_access(p_location_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
  -- A administração também consulta o histórico de locais inativos e trânsito sem local.
  SELECT public.is_admin() OR EXISTS (
    SELECT 1 FROM public.profiles p JOIN public.user_locations ul ON ul.user_id=p.id
    JOIN public.locations l ON l.id=ul.location_id
    WHERE p.id=auth.uid() AND p.active AND p.role='pdv' AND ul.active
      AND l.id=p_location_id AND l.active AND l.type='pdv');
$$;


CREATE OR REPLACE FUNCTION public.internal_check_idempotency(
  p_key text,
  p_action text,
  p_actor_id uuid,
  p_payload jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hash text;
  v_existing record;
BEGIN
  IF p_key IS NULL OR btrim(p_key) = '' THEN
    RAISE EXCEPTION 'Chave de idempotência obrigatória.';
  END IF;

  IF p_actor_id IS DISTINCT FROM auth.uid() OR NOT public.is_active_user() THEN
    RAISE EXCEPTION 'Usuário autenticado e ativo obrigatório.';
  END IF;
  -- O lock existe mesmo antes de a chave ser inserida. Reenvios simultâneos
  -- aguardam o primeiro commit e depois leem sua resposta na mesma transação.
  PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array(p_actor_id, p_action, p_key)::text, 0));
  v_hash := md5(p_payload::text);

  SELECT * INTO v_existing
  FROM public.idempotency_keys
  WHERE key = p_key AND action = p_action AND actor_id = p_actor_id
  FOR UPDATE;

  IF FOUND THEN
    IF v_existing.request_hash <> v_hash THEN
      RAISE EXCEPTION 'Chave de idempotência reutilizada com dados diferentes.';
    END IF;
    RETURN v_existing.response;
  END IF;

  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_upsert_opening_inventory(
  p_location_id uuid,
  p_variant_id uuid,
  p_lot_id uuid,
  p_is_unidentified_lot boolean,
  p_is_blocked boolean,
  p_block_reason text,
  p_estimated_qty integer,
  p_counted_qty integer,
  p_notes text,
  p_opening_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_status text;
  v_id uuid;
  v_existing public.opening_inventories;
BEGIN
  IF NOT public.user_has_location_access(p_location_id) OR NOT EXISTS (SELECT 1 FROM public.locations WHERE id=p_location_id AND active) THEN
    RAISE EXCEPTION 'Sem permissão para registrar abertura neste local.';
  END IF;

  IF p_lot_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.lots WHERE id=p_lot_id AND variant_id=p_variant_id
  ) THEN RAISE EXCEPTION 'O lote não pertence ao SKU informado.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.product_variants WHERE id=p_variant_id AND active) THEN
    RAISE EXCEPTION 'SKU inativo ou inexistente.';
  END IF;

  IF p_is_unidentified_lot AND p_lot_id IS NOT NULL THEN
    RAISE EXCEPTION 'Mercadoria sem identificação de lote não pode possuir lote vinculado.';
  END IF;

  IF p_counted_qty IS NOT NULL AND p_counted_qty > 0 AND NOT p_is_unidentified_lot AND p_lot_id IS NULL THEN
    RAISE EXCEPTION 'Informe o lote para quantidade contada maior que zero.';
  END IF;

  IF p_is_unidentified_lot THEN
    v_status := 'pending_lot_regularization';
  ELSIF p_counted_qty IS NOT NULL THEN
    v_status := 'counted';
  ELSE
    v_status := 'pending_count';
  END IF;

  IF p_opening_id IS NOT NULL THEN
    SELECT * INTO v_existing FROM public.opening_inventories WHERE id = p_opening_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Registro de abertura não encontrado.';
    END IF;
    IF v_existing.location_id <> p_location_id OR v_existing.variant_id <> p_variant_id
       OR NOT public.user_has_location_access(v_existing.location_id) THEN
      RAISE EXCEPTION 'Sem permissão para alterar a abertura deste local/SKU.';
    END IF;
    IF v_existing.status = 'approved' THEN
      RAISE EXCEPTION 'Abertura já aprovada não pode ser alterada.';
    END IF;

    UPDATE public.opening_inventories
    SET lot_id = p_lot_id,
        is_unidentified_lot = p_is_unidentified_lot,
        is_blocked = p_is_blocked,
        block_reason = p_block_reason,
        estimated_qty = p_estimated_qty,
        counted_qty = p_counted_qty,
        status = v_status,
        counted_by = CASE WHEN p_counted_qty IS NOT NULL THEN v_actor_id ELSE counted_by END,
        counted_at = CASE WHEN p_counted_qty IS NOT NULL THEN now() ELSE counted_at END,
        notes = p_notes
    WHERE id = p_opening_id
    RETURNING id INTO v_id;
  ELSE
    INSERT INTO public.opening_inventories(
      location_id, variant_id, lot_id, is_unidentified_lot, is_blocked, block_reason,
      estimated_qty, counted_qty, status, counted_by, counted_at, notes
    ) VALUES (
      p_location_id, p_variant_id, p_lot_id, p_is_unidentified_lot, p_is_blocked, p_block_reason,
      p_estimated_qty, p_counted_qty, v_status,
      CASE WHEN p_counted_qty IS NOT NULL THEN v_actor_id ELSE NULL END,
      CASE WHEN p_counted_qty IS NOT NULL THEN now() ELSE NULL END,
      p_notes
    )
    RETURNING id INTO v_id;
  END IF;

  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_regularize_opening_lot(
  p_opening_id uuid,
  p_lot_id uuid,
  p_is_blocked boolean DEFAULT false,
  p_block_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rec public.opening_inventories;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Apenas a administração pode regularizar lote pendente.';
  END IF;

  SELECT * INTO v_rec FROM public.opening_inventories WHERE id = p_opening_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Registro de abertura não encontrado.';
  END IF;
  IF v_rec.status = 'approved' THEN
    RAISE EXCEPTION 'Registro já aprovado.';
  END IF;
  IF p_lot_id IS NULL THEN
    RAISE EXCEPTION 'Lote obrigatório para regularização.';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.lots WHERE id=p_lot_id AND variant_id=v_rec.variant_id) THEN
    RAISE EXCEPTION 'O lote não pertence ao SKU da abertura.';
  END IF;
  UPDATE public.opening_inventories
  SET lot_id = p_lot_id,
      is_unidentified_lot = false,
      is_blocked = p_is_blocked,
      block_reason = COALESCE(p_block_reason, block_reason),
      status = CASE WHEN counted_qty IS NOT NULL THEN 'counted' ELSE 'pending_count' END
  WHERE id = p_opening_id;

  RETURN jsonb_build_object('ok', true, 'opening_id', p_opening_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_approve_opening_inventory(
  p_opening_id uuid,
  p_idempotency_key text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_payload jsonb := jsonb_build_object('opening_id', p_opening_id);
  v_cached jsonb;
  v_rec public.opening_inventories;
  v_mov_id uuid;
  v_res jsonb;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Apenas a administração pode aprovar abertura de inventário.';
  END IF;

  v_cached := public.internal_check_idempotency(p_idempotency_key, 'approve_opening', v_actor_id, v_payload);
  IF v_cached IS NOT NULL THEN
    RETURN v_cached;
  END IF;

  SELECT * INTO v_rec FROM public.opening_inventories WHERE id = p_opening_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Registro de abertura não encontrado.';
  END IF;

  IF v_rec.status <> 'counted' THEN
    RAISE EXCEPTION 'Apenas aberturas com status "counted" podem ser aprovadas (status atual: %).', v_rec.status;
  END IF;

  IF v_rec.is_unidentified_lot THEN
    RAISE EXCEPTION 'Regularize o lote antes de aprovar.';
  END IF;

  IF NOT public.user_has_location_access(v_rec.location_id) THEN
    RAISE EXCEPTION 'Local inativo ou indisponível para abertura.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.lots WHERE id=v_rec.lot_id AND expiration_date<public.oxium_today()) THEN
    v_rec.is_blocked := true;
  END IF;
  IF v_rec.counted_qty > 0 THEN
    IF v_rec.lot_id IS NULL THEN
      RAISE EXCEPTION 'Lote obrigatório para abertura com quantidade maior que zero.';
    END IF;

    PERFORM public.internal_apply_balance_delta(
      v_rec.location_id,
      v_rec.variant_id,
      v_rec.lot_id,
      CASE WHEN v_rec.is_blocked THEN 0 ELSE v_rec.counted_qty END,
      CASE WHEN v_rec.is_blocked THEN v_rec.counted_qty ELSE 0 END
    );

    INSERT INTO public.inventory_movements(
      movement_type, location_id, variant_id, lot_id, qty,
      available_delta, blocked_delta, reference_code, reason, actor_id
    ) VALUES (
      'opening', v_rec.location_id, v_rec.variant_id, v_rec.lot_id, v_rec.counted_qty,
      CASE WHEN v_rec.is_blocked THEN 0 ELSE v_rec.counted_qty END,
      CASE WHEN v_rec.is_blocked THEN v_rec.counted_qty ELSE 0 END,
      'ABERTURA-' || left(v_rec.id::text, 8),
      COALESCE(v_rec.block_reason, v_rec.notes, 'Abertura de inventário aprovada'),
      v_actor_id
    ) RETURNING id INTO v_mov_id;
  END IF;

  UPDATE public.opening_inventories
  SET status = 'approved', is_blocked = v_rec.is_blocked,
      approved_by = v_actor_id,
      approved_at = now()
  WHERE id = p_opening_id;

  v_res := jsonb_build_object('ok', true, 'opening_id', p_opening_id, 'movement_id', v_mov_id, 'counted_qty', v_rec.counted_qty);
  PERFORM public.internal_save_idempotency(p_idempotency_key, 'approve_opening', v_actor_id, v_payload, v_res);
  RETURN v_res;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_submit_inventory_count(
  p_location_id uuid,
  p_variant_id uuid,
  p_lot_id uuid,
  p_counted_available_qty integer,
  p_counted_blocked_qty integer,
  p_exception_type text,
  p_is_unidentified_lot boolean,
  p_reason text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_ref_avail integer := 0;
  v_ref_blocked integer := 0;
  v_id uuid;
  v_ref_revision bigint := 0;
BEGIN
  IF NOT public.user_has_location_access(p_location_id) OR NOT EXISTS (SELECT 1 FROM public.locations WHERE id=p_location_id AND active) THEN
    RAISE EXCEPTION 'Sem permissão para registrar contagem neste local.';
  END IF;

  IF p_lot_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.lots WHERE id=p_lot_id AND variant_id=p_variant_id) THEN
    RAISE EXCEPTION 'O lote não pertence ao SKU informado.';
  END IF;
  IF p_is_unidentified_lot AND p_lot_id IS NOT NULL THEN
    RAISE EXCEPTION 'Mercadoria sem identificação não pode possuir lote vinculado.';
  END IF;
  IF p_lot_id IS NOT NULL THEN
    SELECT available_qty, blocked_qty, revision
    INTO v_ref_avail, v_ref_blocked, v_ref_revision
    FROM public.inventory_balances
    WHERE location_id = p_location_id AND lot_id = p_lot_id FOR UPDATE;

    v_ref_avail := COALESCE(v_ref_avail, 0);
    v_ref_blocked := COALESCE(v_ref_blocked, 0);
  END IF;

  INSERT INTO public.inventory_counts(
    location_id, variant_id, lot_id, is_unidentified_lot, is_blocked,
    exception_type, reference_available_qty, reference_blocked_qty, reference_revision,
    counted_available_qty, counted_blocked_qty, status, reason, counted_by
  ) VALUES (
    p_location_id, p_variant_id, p_lot_id, p_is_unidentified_lot, (p_counted_blocked_qty > 0),
    COALESCE(p_exception_type, 'none'), v_ref_avail, v_ref_blocked, COALESCE(v_ref_revision, 0),
    p_counted_available_qty, p_counted_blocked_qty, 'pending_approval', p_reason, v_actor_id
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_approve_inventory_count(
  p_count_id uuid,
  p_idempotency_key text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_payload jsonb := jsonb_build_object('count_id', p_count_id);
  v_cached jsonb;
  v_cnt public.inventory_counts;
  v_cur_avail integer := 0;
  v_cur_revision bigint;
  v_cur_blocked integer := 0;
  v_avail_diff integer;
  v_blocked_diff integer;
  v_total_abs integer;
  v_mov_id uuid;
  v_res jsonb;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Apenas a administração pode aprovar ajustes de inventário.';
  END IF;

  v_cached := public.internal_check_idempotency(p_idempotency_key, 'approve_inventory_count', v_actor_id, v_payload);
  IF v_cached IS NOT NULL THEN
    RETURN v_cached;
  END IF;

  SELECT * INTO v_cnt FROM public.inventory_counts WHERE id = p_count_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Contagem não encontrada.';
  END IF;

  IF v_cnt.status <> 'pending_approval' THEN
    RAISE EXCEPTION 'Contagem não está pendente de aprovação (status: %).', v_cnt.status;
  END IF;

  IF v_cnt.is_unidentified_lot OR v_cnt.lot_id IS NULL THEN
    RAISE EXCEPTION 'Regularize o lote antes de aprovar o ajuste.';
  END IF;

  INSERT INTO public.inventory_balances(location_id, variant_id, lot_id, available_qty, blocked_qty)
  VALUES (v_cnt.location_id, v_cnt.variant_id, v_cnt.lot_id, 0, 0)
  ON CONFLICT (location_id, lot_id) DO NOTHING;

  SELECT available_qty, blocked_qty, revision INTO v_cur_avail, v_cur_blocked, v_cur_revision
  FROM public.inventory_balances
  WHERE location_id = v_cnt.location_id AND lot_id = v_cnt.lot_id
  FOR UPDATE;

  IF v_cur_revision <> v_cnt.reference_revision OR v_cur_avail <> v_cnt.reference_available_qty OR v_cur_blocked <> v_cnt.reference_blocked_qty THEN
    UPDATE public.inventory_counts
    SET status = 'recount_required'
    WHERE id = p_count_id;

    v_res := jsonb_build_object(
      'ok', false,
      'status', 'recount_required',
      'message', 'O saldo do lote foi alterado após a contagem. Solicite nova conferência antes de ajustar.'
    );
    PERFORM public.internal_save_idempotency(p_idempotency_key, 'approve_inventory_count', v_actor_id, v_payload, v_res);
    RETURN v_res;
  END IF;

  v_avail_diff := v_cnt.counted_available_qty - v_cnt.reference_available_qty;
  v_blocked_diff := v_cnt.counted_blocked_qty - v_cnt.reference_blocked_qty;
  v_total_abs := abs(v_avail_diff) + abs(v_blocked_diff);

  IF v_avail_diff <> 0 OR v_blocked_diff <> 0 THEN
    PERFORM public.internal_apply_balance_delta(
      v_cnt.location_id, v_cnt.variant_id, v_cnt.lot_id, v_avail_diff, v_blocked_diff
    );

    INSERT INTO public.inventory_movements(
      movement_type, location_id, variant_id, lot_id, qty,
      available_delta, blocked_delta, reference_code, reason, actor_id
    ) VALUES (
      'inventory_adjustment', v_cnt.location_id, v_cnt.variant_id, v_cnt.lot_id,
      GREATEST(v_total_abs, 1), v_avail_diff, v_blocked_diff,
      'CONTAGEM-' || left(v_cnt.id::text, 8),
      COALESCE(NULLIF(btrim(v_cnt.reason), ''), 'Ajuste de inventário aprovado'),
      v_actor_id
    ) RETURNING id INTO v_mov_id;
  END IF;

  UPDATE public.inventory_counts
  SET status = 'approved',
      approved_by = v_actor_id,
      approved_at = now()
  WHERE id = p_count_id;

  v_res := jsonb_build_object(
    'ok', true,
    'status', 'approved',
    'movement_id', v_mov_id,
    'available_diff', v_avail_diff,
    'blocked_diff', v_blocked_diff
  );
  PERFORM public.internal_save_idempotency(p_idempotency_key, 'approve_inventory_count', v_actor_id, v_payload, v_res);
  RETURN v_res;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_create_compensating_adjustment(
  p_original_movement_id uuid,
  p_reason text,
  p_idempotency_key text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_payload jsonb := jsonb_build_object('original_movement_id', p_original_movement_id, 'reason', p_reason);
  v_cached jsonb;
  v_orig public.inventory_movements;
  v_mov_id uuid;
  v_res jsonb;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Apenas a administração pode lançar movimento compensatório.';
  END IF;

  IF p_reason IS NULL OR btrim(p_reason) = '' THEN
    RAISE EXCEPTION 'Justificativa obrigatória para movimento compensatório.';
  END IF;

  v_cached := public.internal_check_idempotency(p_idempotency_key, 'compensating_adjustment', v_actor_id, v_payload);
  IF v_cached IS NOT NULL THEN
    RETURN v_cached;
  END IF;

  SELECT * INTO v_orig FROM public.inventory_movements WHERE id = p_original_movement_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Movimentação original não encontrada.';
  END IF;

  IF v_orig.transfer_id IS NOT NULL OR v_orig.transit_delta <> 0 THEN
    RAISE EXCEPTION 'Movimentação de remessa deve ser regularizada no fluxo de transferências, com retorno ou baixa; não permite compensação direta.';
  END IF;
  IF v_orig.movement_type = 'compensating_adjustment' OR EXISTS (
    SELECT 1 FROM public.inventory_movements WHERE original_movement_id=v_orig.id AND movement_type='compensating_adjustment'
  ) THEN RAISE EXCEPTION 'Movimentação já compensada ou de compensação.'; END IF;
  IF v_orig.location_id IS NULL THEN
    RAISE EXCEPTION 'Movimentação sem local físico não pode ser compensada diretamente.';
  END IF;

  PERFORM public.internal_apply_balance_delta(
    v_orig.location_id, v_orig.variant_id, v_orig.lot_id,
    -v_orig.available_delta, -v_orig.blocked_delta
  );

  INSERT INTO public.inventory_movements(
    movement_type, location_id, variant_id, lot_id, qty,
    available_delta, blocked_delta, reference_code, reason, original_movement_id, actor_id
  ) VALUES (
    'compensating_adjustment', v_orig.location_id, v_orig.variant_id, v_orig.lot_id, v_orig.qty,
    -v_orig.available_delta, -v_orig.blocked_delta,
    'COMP-' || left(v_orig.id::text, 8), btrim(p_reason), v_orig.id, v_actor_id
  ) RETURNING id INTO v_mov_id;

  v_res := jsonb_build_object('ok', true, 'movement_id', v_mov_id, 'original_movement_id', v_orig.id);
  PERFORM public.internal_save_idempotency(p_idempotency_key, 'compensating_adjustment', v_actor_id, v_payload, v_res);
  RETURN v_res;
END;
$$;

CREATE UNIQUE INDEX uq_movement_single_compensation ON public.inventory_movements(original_movement_id)
WHERE movement_type='compensating_adjustment';

CREATE OR REPLACE FUNCTION public.rpc_propose_transfer(
  p_direction text,
  p_from_location_id uuid,
  p_to_location_id uuid,
  p_replenishment_request_id uuid,
  p_notes text,
  p_lines jsonb,
  p_submit boolean DEFAULT true,
  p_transfer_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_transfer public.transfers;
  v_line jsonb;
  v_lot public.lots;
  v_qty integer;
  v_new_status text;
  v_snapshot jsonb;
  v_event_type text;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Apenas a administração pode propor ou revisar transferências.';
  END IF;

  IF p_direction NOT IN ('central_to_pdv', 'pdv_to_central') THEN
    RAISE EXCEPTION 'Direção de transferência inválida.';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.locations WHERE id=p_from_location_id AND active
      AND type=CASE WHEN p_direction='central_to_pdv' THEN 'central' ELSE 'pdv' END)
     OR NOT EXISTS (SELECT 1 FROM public.locations WHERE id=p_to_location_id AND active
      AND type=CASE WHEN p_direction='central_to_pdv' THEN 'pdv' ELSE 'central' END) THEN
    RAISE EXCEPTION 'Origem/destino inválido ou inativo para a direção da remessa.';
  END IF;
  IF p_replenishment_request_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.replenishment_requests r WHERE r.id=p_replenishment_request_id
    AND p_direction='central_to_pdv' AND r.pdv_location_id=p_to_location_id
    AND EXISTS (SELECT 1 FROM jsonb_array_elements(p_lines) x JOIN public.lots l ON l.id=(x->>'lot_id')::uuid WHERE l.variant_id=r.variant_id)
  ) THEN RAISE EXCEPTION 'Solicitação não corresponde ao PDV/SKU da proposta.'; END IF;
  IF p_from_location_id = p_to_location_id THEN
    RAISE EXCEPTION 'Origem e destino devem ser distintos.';
  END IF;

  IF p_lines IS NULL OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'Informe ao menos uma linha de SKU e lote.';
  END IF;

  -- Para remessa reversa autorizada pela administração, pode ir direto para approved ou awaiting_acceptance
  IF p_submit THEN
    v_new_status := CASE WHEN p_direction = 'pdv_to_central' THEN 'approved' ELSE 'awaiting_acceptance' END;
  ELSE
    v_new_status := 'draft';
  END IF;

  IF p_transfer_id IS NOT NULL THEN
    SELECT * INTO v_transfer FROM public.transfers WHERE id = p_transfer_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Transferência não encontrada.';
    END IF;

    IF v_transfer.status IN ('in_transit', 'partial_receipt', 'received', 'closed_with_issue', 'cancelled') THEN
      RAISE EXCEPTION 'Transferência no estado "%" não pode ser alterada.', v_transfer.status;
    END IF;

    -- Preservar snapshot da versão anterior
    SELECT jsonb_build_object(
      'version', v_transfer.version,
      'status', v_transfer.status,
      'from_location_id', v_transfer.from_location_id,
      'to_location_id', v_transfer.to_location_id,
      'notes', v_transfer.notes,
      'lines', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('variant_id', tl.variant_id, 'lot_id', tl.lot_id, 'proposed_qty', tl.proposed_qty))
        FROM public.transfer_lines tl WHERE tl.transfer_id = v_transfer.id
      ), '[]'::jsonb)
    ) INTO v_snapshot;

    UPDATE public.transfers
    SET direction = p_direction,
        replenishment_request_id = p_replenishment_request_id,
        from_location_id = p_from_location_id,
        to_location_id = p_to_location_id,
        notes = NULLIF(btrim(p_notes), ''),
        status = v_new_status,
        version = v_transfer.version + 1,
        authorized_by = CASE WHEN p_submit THEN v_actor_id ELSE authorized_by END,
        authorized_at = CASE WHEN p_submit THEN now() ELSE authorized_at END,
        decided_by = NULL,
        decided_at = NULL,
        decision_reason = NULL
    WHERE id = p_transfer_id
    RETURNING * INTO v_transfer;

    DELETE FROM public.transfer_lines WHERE transfer_id = p_transfer_id;
    v_event_type := 'revised';
  ELSE
    INSERT INTO public.transfers(
      direction, from_location_id, to_location_id, replenishment_request_id,
      status, notes, authorized_by, authorized_at, created_by
    ) VALUES (
      p_direction, p_from_location_id, p_to_location_id, p_replenishment_request_id,
      v_new_status, NULLIF(btrim(p_notes), ''),
      CASE WHEN p_submit THEN v_actor_id ELSE NULL END,
      CASE WHEN p_submit THEN now() ELSE NULL END,
      v_actor_id
    )
    RETURNING * INTO v_transfer;

    IF p_replenishment_request_id IS NOT NULL THEN
      UPDATE public.replenishment_requests
      SET status = 'linked', responded_by = v_actor_id, responded_at = now()
      WHERE id = p_replenishment_request_id AND status = 'pending';
    END IF;

    v_event_type := CASE WHEN p_submit THEN 'proposed' ELSE 'created' END;
  END IF;

  FOR v_line IN SELECT * FROM jsonb_array_elements(p_lines)
  LOOP
    v_qty := (v_line->>'qty')::integer;
    IF v_qty IS NULL OR v_qty <= 0 THEN
      RAISE EXCEPTION 'Quantidade proposta deve ser um inteiro positivo.';
    END IF;

    SELECT * INTO v_lot FROM public.lots WHERE id = (v_line->>'lot_id')::uuid;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Lote informado na linha não encontrado.';
    END IF;

    INSERT INTO public.transfer_lines(transfer_id, variant_id, lot_id, proposed_qty)
    VALUES (v_transfer.id, v_lot.variant_id, v_lot.id, v_qty);
  END LOOP;

  INSERT INTO public.transfer_events(transfer_id, event_type, version, reason, snapshot, actor_id)
  VALUES (v_transfer.id, v_event_type, v_transfer.version, NULLIF(btrim(p_notes), ''), v_snapshot, v_actor_id);

  RETURN jsonb_build_object('ok', true, 'transfer_id', v_transfer.id, 'code', v_transfer.code, 'status', v_transfer.status, 'version', v_transfer.version);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_decide_transfer(
  p_transfer_id uuid,
  p_accept boolean,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_transfer public.transfers;
  v_new_status text;
BEGIN
  SELECT * INTO v_transfer FROM public.transfers WHERE id = p_transfer_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transferência não encontrada.';
  END IF;

  IF v_transfer.status <> 'awaiting_acceptance' THEN
    RAISE EXCEPTION 'Transferência não está aguardando aceite (status: %).', v_transfer.status;
  END IF;

  -- Apenas usuário com vínculo ativo no PDV de destino pode aceitar/recusar (admin não aceita em nome do parceiro)
  IF NOT EXISTS (
    SELECT 1 FROM public.user_locations ul
    JOIN public.profiles p ON p.id = ul.user_id
    WHERE ul.user_id = v_actor_id
      AND ul.location_id = v_transfer.to_location_id
      AND ul.active = true
      AND p.active = true
  ) THEN
    RAISE EXCEPTION 'Apenas o responsável vinculado ao PDV de destino pode aceitar ou recusar esta proposta.';
  END IF;

  IF NOT p_accept AND (p_reason IS NULL OR btrim(p_reason) = '') THEN
    RAISE EXCEPTION 'Motivo obrigatório ao recusar uma proposta.';
  END IF;

  v_new_status := CASE WHEN p_accept THEN 'approved' ELSE 'rejected' END;

  UPDATE public.transfers
  SET status = v_new_status,
      decided_by = v_actor_id,
      decided_at = now(),
      decision_reason = CASE WHEN p_accept THEN NULL ELSE btrim(p_reason) END
  WHERE id = p_transfer_id;

  INSERT INTO public.transfer_events(transfer_id, event_type, version, reason, actor_id)
  VALUES (
    p_transfer_id,
    CASE WHEN p_accept THEN 'accepted' ELSE 'rejected' END,
    v_transfer.version,
    NULLIF(btrim(p_reason), ''),
    v_actor_id
  );

  RETURN jsonb_build_object('ok', true, 'transfer_id', p_transfer_id, 'status', v_new_status);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_dispatch_transfer(
  p_transfer_id uuid,
  p_idempotency_key text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_payload jsonb := jsonb_build_object('transfer_id', p_transfer_id);
  v_cached jsonb;
  v_transfer public.transfers;
  v_line record;
  v_mov_type text;
  v_res jsonb;
BEGIN

  SELECT * INTO v_transfer FROM public.transfers WHERE id = p_transfer_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transferência não encontrada.';
  END IF;

  IF v_transfer.direction = 'central_to_pdv' THEN
    IF NOT public.is_admin() THEN
      RAISE EXCEPTION 'Apenas a administração pode despachar transferências da Central.';
    END IF;
  ELSE
    IF NOT EXISTS (
      SELECT 1 FROM public.user_locations ul
      JOIN public.profiles p ON p.id = ul.user_id
      WHERE ul.user_id = v_actor_id AND ul.location_id = v_transfer.from_location_id
        AND ul.active = true AND p.active = true AND p.role = 'pdv'
        AND EXISTS (SELECT 1 FROM public.locations l WHERE l.id=v_transfer.from_location_id AND l.active AND l.type='pdv')
    ) THEN
      RAISE EXCEPTION 'Apenas o PDV de origem pode despachar remessa reversa.';
    END IF;
  END IF;

  v_cached := public.internal_check_idempotency(p_idempotency_key, 'dispatch_transfer', v_actor_id, v_payload);
  IF v_cached IS NOT NULL THEN
    RETURN v_cached;
  END IF;

  IF v_transfer.status <> 'approved' THEN
    RAISE EXCEPTION 'Transferência precisa estar aprovada para ser despachada (status atual: %).', v_transfer.status;
  END IF;

  v_mov_type := CASE WHEN v_transfer.direction = 'central_to_pdv' THEN 'transfer_dispatch' ELSE 'reverse_dispatch' END;

  -- Lock em ordem estável (lot_id) e revalidação integral antes de movimentar
  FOR v_line IN
    SELECT tl.*, l.lot_code, l.expiration_date
    FROM public.transfer_lines tl
    JOIN public.lots l ON l.id = tl.lot_id
    WHERE tl.transfer_id = p_transfer_id
    ORDER BY tl.lot_id
    FOR UPDATE OF tl
  LOOP
    IF v_line.expiration_date < public.oxium_today() THEN
      RAISE EXCEPTION 'Despacho bloqueado: o lote % está vencido (%).', v_line.lot_code, v_line.expiration_date;
    END IF;

    PERFORM public.internal_apply_balance_delta(
      v_transfer.from_location_id, v_line.variant_id, v_line.lot_id, -v_line.proposed_qty, 0
    );

    UPDATE public.transfer_lines
    SET dispatched_qty = v_line.proposed_qty
    WHERE id = v_line.id;

    INSERT INTO public.inventory_movements(
      movement_type, location_id, variant_id, lot_id, qty,
      available_delta, blocked_delta, transit_delta,
      transfer_id, transfer_line_id, reference_code, reason, actor_id
    ) VALUES (
      v_mov_type, v_transfer.from_location_id, v_line.variant_id, v_line.lot_id, v_line.proposed_qty,
      -v_line.proposed_qty, 0, v_line.proposed_qty,
      v_transfer.id, v_line.id, v_transfer.code, 'Despacho de transferência', v_actor_id
    );
  END LOOP;

  UPDATE public.transfers
  SET status = 'in_transit',
      dispatched_by = v_actor_id,
      dispatched_at = now()
  WHERE id = p_transfer_id;

  INSERT INTO public.transfer_events(transfer_id, event_type, version, actor_id)
  VALUES (p_transfer_id, 'dispatched', v_transfer.version, v_actor_id);

  v_res := jsonb_build_object('ok', true, 'transfer_id', p_transfer_id, 'status', 'in_transit');
  PERFORM public.internal_save_idempotency(p_idempotency_key, 'dispatch_transfer', v_actor_id, v_payload, v_res);
  RETURN v_res;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_receive_transfer(
  p_transfer_id uuid,
  p_items jsonb,
  p_allow_expired_blocked boolean DEFAULT false,
  p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_payload jsonb := jsonb_build_object(
    'transfer_id', p_transfer_id, 'items', p_items, 'allow_expired_blocked', p_allow_expired_blocked
  );
  v_cached jsonb;
  v_transfer public.transfers;
  v_item jsonb;
  v_line record;
  v_qty integer;
  v_pending integer;
  v_total_pending integer;
  v_total_issues integer;
  v_new_status text;
  v_mov_type text;
  v_is_expired boolean;
  v_res jsonb;
BEGIN

  SELECT * INTO v_transfer FROM public.transfers WHERE id = p_transfer_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transferência não encontrada.';
  END IF;

  IF v_transfer.direction = 'central_to_pdv' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.user_locations ul
      JOIN public.profiles p ON p.id = ul.user_id
      WHERE ul.user_id = v_actor_id AND ul.location_id = v_transfer.to_location_id
        AND ul.active = true AND p.active = true AND p.role = 'pdv'
        AND EXISTS (SELECT 1 FROM public.locations l WHERE l.id=v_transfer.to_location_id AND l.active AND l.type='pdv')
    ) THEN
      RAISE EXCEPTION 'Apenas o responsável vinculado ao PDV de destino pode confirmar o recebimento.';
    END IF;
  ELSE
    IF NOT public.is_admin() THEN
      RAISE EXCEPTION 'Apenas a administração pode confirmar o recebimento de remessa reversa na Central.';
    END IF;
  END IF;

  v_cached := public.internal_check_idempotency(p_idempotency_key, 'receive_transfer', v_actor_id, v_payload);
  IF v_cached IS NOT NULL THEN
    RETURN v_cached;
  END IF;

  IF v_transfer.status NOT IN ('in_transit', 'partial_receipt') THEN
    RAISE EXCEPTION 'Transferência não está disponível para recebimento (status: %).', v_transfer.status;
  END IF;

  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Informe ao menos um item para recebimento.';
  END IF;

  v_mov_type := CASE WHEN v_transfer.direction = 'central_to_pdv' THEN 'transfer_receive' ELSE 'reverse_receive' END;

  -- Ordena itens por transfer_line_id para evitar deadlock
  FOR v_item IN
    SELECT value FROM jsonb_array_elements(p_items)
    ORDER BY (SELECT tl.lot_id FROM public.transfer_lines tl WHERE tl.id=(value->>'transfer_line_id')::uuid), (value->>'transfer_line_id')::uuid
  LOOP
    v_qty := (v_item->>'qty')::integer;
    IF v_qty IS NULL OR v_qty <= 0 THEN
      CONTINUE;
    END IF;

    SELECT tl.*, l.lot_code, l.expiration_date INTO v_line
    FROM public.transfer_lines tl
    JOIN public.lots l ON l.id = tl.lot_id
    WHERE tl.id = (v_item->>'transfer_line_id')::uuid
      AND tl.transfer_id = p_transfer_id
    FOR UPDATE OF tl;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Linha de transferência não pertence a esta remessa.';
    END IF;

    v_pending := v_line.dispatched_qty - v_line.received_qty - v_line.returned_qty - v_line.written_off_qty;
    IF v_qty > v_pending THEN
      RAISE EXCEPTION 'Quantidade recebida (%) excede a pendência em trânsito (%) para o lote %.', v_qty, v_pending, v_line.lot_code;
    END IF;

    v_is_expired := (v_line.expiration_date < public.oxium_today());
    IF v_is_expired AND NOT p_allow_expired_blocked THEN
      RAISE EXCEPTION 'O lote % venceu em trânsito (%). Confirme a chegada como bloqueado.', v_line.lot_code, v_line.expiration_date;
    END IF;

    PERFORM public.internal_apply_balance_delta(
      v_transfer.to_location_id,
      v_line.variant_id,
      v_line.lot_id,
      CASE WHEN v_is_expired THEN 0 ELSE v_qty END,
      CASE WHEN v_is_expired THEN v_qty ELSE 0 END
    );

    UPDATE public.transfer_lines
    SET received_qty = received_qty + v_qty
    WHERE id = v_line.id;

    INSERT INTO public.inventory_movements(
      movement_type, location_id, variant_id, lot_id, qty,
      available_delta, blocked_delta, transit_delta,
      transfer_id, transfer_line_id, reference_code, reason, actor_id
    ) VALUES (
      v_mov_type, v_transfer.to_location_id, v_line.variant_id, v_line.lot_id, v_qty,
      CASE WHEN v_is_expired THEN 0 ELSE v_qty END,
      CASE WHEN v_is_expired THEN v_qty ELSE 0 END,
      -v_qty,
      v_transfer.id, v_line.id, v_transfer.code,
      CASE WHEN v_is_expired THEN 'Recebimento de lote vencido em trânsito (bloqueado)' ELSE 'Recebimento confirmado' END,
      v_actor_id
    );
  END LOOP;

  SELECT
    COALESCE(SUM(dispatched_qty - received_qty - returned_qty - written_off_qty), 0),
    COALESCE(SUM(returned_qty + written_off_qty), 0)
  INTO v_total_pending, v_total_issues
  FROM public.transfer_lines
  WHERE transfer_id = p_transfer_id;

  IF v_total_pending = 0 AND v_total_issues = 0 THEN
    v_new_status := 'received';
  ELSIF v_total_pending = 0 AND v_total_issues > 0 THEN
    v_new_status := 'closed_with_issue';
  ELSE
    v_new_status := 'partial_receipt';
  END IF;

  UPDATE public.transfers SET status = v_new_status WHERE id = p_transfer_id;

  INSERT INTO public.transfer_events(transfer_id, event_type, version, actor_id)
  VALUES (
    p_transfer_id,
    CASE WHEN v_new_status = 'received' THEN 'received_full' ELSE 'received_partial' END,
    v_transfer.version,
    v_actor_id
  );

  v_res := jsonb_build_object('ok', true, 'transfer_id', p_transfer_id, 'status', v_new_status, 'pending_total', v_total_pending);
  PERFORM public.internal_save_idempotency(p_idempotency_key, 'receive_transfer', v_actor_id, v_payload, v_res);
  RETURN v_res;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_central_entry(
  p_variant_id uuid,
  p_lot_code text,
  p_expiration_date date,
  p_qty integer,
  p_reference_code text,
  p_notes text,
  p_idempotency_key text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_payload jsonb := jsonb_build_object(
    'variant_id', p_variant_id, 'lot_code', p_lot_code,
    'expiration_date', p_expiration_date, 'qty', p_qty,
    'reference_code', p_reference_code, 'notes', p_notes
  );
  v_cached jsonb;
  v_central_id uuid;
  v_lot public.lots;
  v_mov_id uuid;
  v_res jsonb;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Apenas a administração pode registrar entradas na Central.';
  END IF;

  v_cached := public.internal_check_idempotency(p_idempotency_key, 'central_entry', v_actor_id, v_payload);
  IF v_cached IS NOT NULL THEN
    RETURN v_cached;
  END IF;

  IF p_qty IS NULL OR p_qty <= 0 THEN
    RAISE EXCEPTION 'Quantidade deve ser um inteiro positivo.';
  END IF;

  SELECT id INTO v_central_id FROM public.locations WHERE type = 'central' AND active = true LIMIT 1;
  IF v_central_id IS NULL THEN
    RAISE EXCEPTION 'Local Central ativo não encontrado.';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.product_variants WHERE id = p_variant_id AND active = true) THEN
    RAISE EXCEPTION 'SKU inativo ou não encontrado.';
  END IF;

  SELECT * INTO v_lot FROM public.lots WHERE variant_id = p_variant_id AND lot_code = btrim(p_lot_code);
  IF FOUND THEN
    IF v_lot.expiration_date <> p_expiration_date THEN
      RAISE EXCEPTION 'Lote % já cadastrado com validade % (informado %).', p_lot_code, v_lot.expiration_date, p_expiration_date;
    END IF;
  ELSE
    INSERT INTO public.lots(variant_id, lot_code, expiration_date)
    VALUES (p_variant_id, btrim(p_lot_code), p_expiration_date)
    RETURNING * INTO v_lot;
  END IF;

  PERFORM public.internal_apply_balance_delta(v_central_id, p_variant_id, v_lot.id, p_qty, 0);

  INSERT INTO public.inventory_movements(
    movement_type, location_id, variant_id, lot_id, qty,
    available_delta, blocked_delta, reference_code, reason, actor_id
  ) VALUES (
    'central_entry', v_central_id, p_variant_id, v_lot.id, p_qty,
    p_qty, 0, NULLIF(btrim(p_reference_code), ''), COALESCE(NULLIF(btrim(p_notes), ''), 'Entrada na Central'), v_actor_id
  ) RETURNING id INTO v_mov_id;

  v_res := jsonb_build_object('ok', true, 'movement_id', v_mov_id, 'lot_id', v_lot.id);
  PERFORM public.internal_save_idempotency(p_idempotency_key, 'central_entry', v_actor_id, v_payload, v_res);
  RETURN v_res;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_record_sale(
  p_location_id uuid,
  p_variant_id uuid,
  p_lot_id uuid,
  p_qty integer,
  p_reference_code text,
  p_notes text,
  p_idempotency_key text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_payload jsonb := jsonb_build_object(
    'location_id', p_location_id, 'variant_id', p_variant_id,
    'lot_id', p_lot_id, 'qty', p_qty, 'reference_code', p_reference_code, 'notes', p_notes
  );
  v_cached jsonb;
  v_lot public.lots;
  v_mov_id uuid;
  v_res jsonb;
BEGIN
  IF NOT public.user_has_location_access(p_location_id) THEN
    RAISE EXCEPTION 'Sem permissão para registrar venda neste local.';
  END IF;

  v_cached := public.internal_check_idempotency(p_idempotency_key, 'record_sale', v_actor_id, v_payload);
  IF v_cached IS NOT NULL THEN
    RETURN v_cached;
  END IF;

  IF p_qty IS NULL OR p_qty <= 0 THEN
    RAISE EXCEPTION 'Quantidade deve ser um inteiro positivo.';
  END IF;

  SELECT * INTO v_lot FROM public.lots WHERE id = p_lot_id AND variant_id = p_variant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Lote não encontrado para este SKU.';
  END IF;

  IF v_lot.expiration_date < public.oxium_today() THEN
    RAISE EXCEPTION 'Venda bloqueada: o lote % está vencido (%).', v_lot.lot_code, v_lot.expiration_date;
  END IF;

  PERFORM public.internal_apply_balance_delta(p_location_id, p_variant_id, p_lot_id, -p_qty, 0);

  INSERT INTO public.inventory_movements(
    movement_type, location_id, variant_id, lot_id, qty,
    available_delta, blocked_delta, reference_code, reason, actor_id
  ) VALUES (
    'sale', p_location_id, p_variant_id, p_lot_id, p_qty,
    -p_qty, 0, NULLIF(btrim(p_reference_code), ''), COALESCE(NULLIF(btrim(p_notes), ''), 'Saída por venda'), v_actor_id
  ) RETURNING id INTO v_mov_id;

  v_res := jsonb_build_object('ok', true, 'movement_id', v_mov_id);
  PERFORM public.internal_save_idempotency(p_idempotency_key, 'record_sale', v_actor_id, v_payload, v_res);
  RETURN v_res;
END;
$$;

-- A chave também cobre propostas, aberturas e ocorrências sem movimentação imediata.
ALTER FUNCTION public.rpc_upsert_opening_inventory(uuid, uuid, uuid, boolean, boolean, text, integer, integer, text, uuid) RENAME TO internal_upsert_opening_inventory;
CREATE FUNCTION public.rpc_upsert_opening_inventory(
  p_location_id uuid,
  p_variant_id uuid,
  p_lot_id uuid,
  p_is_unidentified_lot boolean,
  p_is_blocked boolean,
  p_block_reason text,
  p_estimated_qty integer,
  p_counted_qty integer,
  p_notes text,
  p_opening_id uuid DEFAULT NULL,
  p_idempotency_key text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE
  v_payload jsonb := jsonb_build_object('p_location_id', p_location_id, 'p_variant_id', p_variant_id, 'p_lot_id', p_lot_id, 'p_is_unidentified_lot', p_is_unidentified_lot, 'p_is_blocked', p_is_blocked, 'p_block_reason', p_block_reason, 'p_estimated_qty', p_estimated_qty, 'p_counted_qty', p_counted_qty, 'p_notes', p_notes, 'p_opening_id', p_opening_id);
  v_cached jsonb;
  v_result uuid;
BEGIN
  IF NOT (public.user_has_location_access(p_location_id)) THEN RAISE EXCEPTION 'Sem permissão para esta operação no local/destino informado.'; END IF;
  v_cached := public.internal_check_idempotency(p_idempotency_key, 'rpc_upsert_opening_inventory', auth.uid(), v_payload);
  IF v_cached IS NOT NULL THEN RETURN (v_cached->>'id')::uuid; END IF;
  v_result := public.internal_upsert_opening_inventory(p_location_id, p_variant_id, p_lot_id, p_is_unidentified_lot, p_is_blocked, p_block_reason, p_estimated_qty, p_counted_qty, p_notes, p_opening_id);
  PERFORM public.internal_save_idempotency(p_idempotency_key, 'rpc_upsert_opening_inventory', auth.uid(), v_payload, jsonb_build_object('id', v_result));
  RETURN v_result;
END;
$$;


-- A chave também cobre propostas, aberturas e ocorrências sem movimentação imediata.
ALTER FUNCTION public.rpc_submit_inventory_count(uuid, uuid, uuid, integer, integer, text, boolean, text) RENAME TO internal_submit_inventory_count;
CREATE FUNCTION public.rpc_submit_inventory_count(
  p_location_id uuid,
  p_variant_id uuid,
  p_lot_id uuid,
  p_counted_available_qty integer,
  p_counted_blocked_qty integer,
  p_exception_type text,
  p_is_unidentified_lot boolean,
  p_reason text,
  p_idempotency_key text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE
  v_payload jsonb := jsonb_build_object('p_location_id', p_location_id, 'p_variant_id', p_variant_id, 'p_lot_id', p_lot_id, 'p_counted_available_qty', p_counted_available_qty, 'p_counted_blocked_qty', p_counted_blocked_qty, 'p_exception_type', p_exception_type, 'p_is_unidentified_lot', p_is_unidentified_lot, 'p_reason', p_reason);
  v_cached jsonb;
  v_result uuid;
BEGIN
  IF NOT (public.user_has_location_access(p_location_id)) THEN RAISE EXCEPTION 'Sem permissão para esta operação no local/destino informado.'; END IF;
  v_cached := public.internal_check_idempotency(p_idempotency_key, 'rpc_submit_inventory_count', auth.uid(), v_payload);
  IF v_cached IS NOT NULL THEN RETURN (v_cached->>'id')::uuid; END IF;
  v_result := public.internal_submit_inventory_count(p_location_id, p_variant_id, p_lot_id, p_counted_available_qty, p_counted_blocked_qty, p_exception_type, p_is_unidentified_lot, p_reason);
  PERFORM public.internal_save_idempotency(p_idempotency_key, 'rpc_submit_inventory_count', auth.uid(), v_payload, jsonb_build_object('id', v_result));
  RETURN v_result;
END;
$$;


-- A chave também cobre propostas, aberturas e ocorrências sem movimentação imediata.
ALTER FUNCTION public.rpc_create_replenishment_request(uuid, uuid, integer, text) RENAME TO internal_create_replenishment_request;
CREATE FUNCTION public.rpc_create_replenishment_request(
  p_pdv_location_id uuid,
  p_variant_id uuid,
  p_requested_qty integer,
  p_notes text DEFAULT NULL,
  p_idempotency_key text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE
  v_payload jsonb := jsonb_build_object('p_pdv_location_id', p_pdv_location_id, 'p_variant_id', p_variant_id, 'p_requested_qty', p_requested_qty, 'p_notes', p_notes);
  v_cached jsonb;
  v_result uuid;
BEGIN
  IF NOT (public.user_has_location_access(p_pdv_location_id)) THEN RAISE EXCEPTION 'Sem permissão para esta operação no local/destino informado.'; END IF;
  v_cached := public.internal_check_idempotency(p_idempotency_key, 'rpc_create_replenishment_request', auth.uid(), v_payload);
  IF v_cached IS NOT NULL THEN RETURN (v_cached->>'id')::uuid; END IF;
  v_result := public.internal_create_replenishment_request(p_pdv_location_id, p_variant_id, p_requested_qty, p_notes);
  PERFORM public.internal_save_idempotency(p_idempotency_key, 'rpc_create_replenishment_request', auth.uid(), v_payload, jsonb_build_object('id', v_result));
  RETURN v_result;
END;
$$;


-- A chave também cobre propostas, aberturas e ocorrências sem movimentação imediata.
ALTER FUNCTION public.rpc_propose_transfer(text, uuid, uuid, uuid, text, jsonb, boolean, uuid) RENAME TO internal_propose_transfer;
CREATE FUNCTION public.rpc_propose_transfer(
  p_direction text,
  p_from_location_id uuid,
  p_to_location_id uuid,
  p_replenishment_request_id uuid,
  p_notes text,
  p_lines jsonb,
  p_submit boolean DEFAULT true,
  p_transfer_id uuid DEFAULT NULL,
  p_idempotency_key text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE
  v_payload jsonb := jsonb_build_object('p_direction', p_direction, 'p_from_location_id', p_from_location_id, 'p_to_location_id', p_to_location_id, 'p_replenishment_request_id', p_replenishment_request_id, 'p_notes', p_notes, 'p_lines', p_lines, 'p_submit', p_submit, 'p_transfer_id', p_transfer_id);
  v_cached jsonb;
  v_result jsonb;
BEGIN
  IF NOT (public.is_admin()) THEN RAISE EXCEPTION 'Sem permissão para esta operação no local/destino informado.'; END IF;
  v_cached := public.internal_check_idempotency(p_idempotency_key, 'rpc_propose_transfer', auth.uid(), v_payload);
  IF v_cached IS NOT NULL THEN RETURN v_cached; END IF;
  v_result := public.internal_propose_transfer(p_direction, p_from_location_id, p_to_location_id, p_replenishment_request_id, p_notes, p_lines, p_submit, p_transfer_id);
  PERFORM public.internal_save_idempotency(p_idempotency_key, 'rpc_propose_transfer', auth.uid(), v_payload, v_result);
  RETURN v_result;
END;
$$;


-- A chave também cobre propostas, aberturas e ocorrências sem movimentação imediata.
ALTER FUNCTION public.rpc_respond_replenishment_request(uuid, text, text) RENAME TO internal_respond_replenishment_request;
CREATE FUNCTION public.rpc_respond_replenishment_request(
  p_request_id uuid,
  p_status text,
  p_admin_response text DEFAULT NULL,
  p_idempotency_key text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE
  v_payload jsonb := jsonb_build_object('p_request_id', p_request_id, 'p_status', p_status, 'p_admin_response', p_admin_response);
  v_cached jsonb;
  v_result jsonb;
BEGIN
  IF NOT (public.is_admin()) THEN RAISE EXCEPTION 'Sem permissão para esta operação no local/destino informado.'; END IF;
  v_cached := public.internal_check_idempotency(p_idempotency_key, 'rpc_respond_replenishment_request', auth.uid(), v_payload);
  IF v_cached IS NOT NULL THEN RETURN v_cached; END IF;
  v_result := public.internal_respond_replenishment_request(p_request_id, p_status, p_admin_response);
  PERFORM public.internal_save_idempotency(p_idempotency_key, 'rpc_respond_replenishment_request', auth.uid(), v_payload, v_result);
  RETURN v_result;
END;
$$;


-- A chave também cobre propostas, aberturas e ocorrências sem movimentação imediata.
ALTER FUNCTION public.rpc_cancel_transfer(uuid, text) RENAME TO internal_cancel_transfer;
CREATE FUNCTION public.rpc_cancel_transfer(
  p_transfer_id uuid,
  p_reason text,
  p_idempotency_key text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE
  v_payload jsonb := jsonb_build_object('p_transfer_id', p_transfer_id, 'p_reason', p_reason);
  v_cached jsonb;
  v_result jsonb;
BEGIN
  IF NOT (public.is_admin()) THEN RAISE EXCEPTION 'Sem permissão para esta operação no local/destino informado.'; END IF;
  v_cached := public.internal_check_idempotency(p_idempotency_key, 'rpc_cancel_transfer', auth.uid(), v_payload);
  IF v_cached IS NOT NULL THEN RETURN v_cached; END IF;
  v_result := public.internal_cancel_transfer(p_transfer_id, p_reason);
  PERFORM public.internal_save_idempotency(p_idempotency_key, 'rpc_cancel_transfer', auth.uid(), v_payload, v_result);
  RETURN v_result;
END;
$$;


-- A chave também cobre propostas, aberturas e ocorrências sem movimentação imediata.
ALTER FUNCTION public.rpc_regularize_opening_lot(uuid, uuid, boolean, text) RENAME TO internal_regularize_opening_lot;
CREATE FUNCTION public.rpc_regularize_opening_lot(
  p_opening_id uuid,
  p_lot_id uuid,
  p_is_blocked boolean DEFAULT false,
  p_block_reason text DEFAULT NULL,
  p_idempotency_key text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE
  v_payload jsonb := jsonb_build_object('p_opening_id', p_opening_id, 'p_lot_id', p_lot_id, 'p_is_blocked', p_is_blocked, 'p_block_reason', p_block_reason);
  v_cached jsonb;
  v_result jsonb;
BEGIN
  IF NOT (public.is_admin()) THEN RAISE EXCEPTION 'Sem permissão para esta operação no local/destino informado.'; END IF;
  v_cached := public.internal_check_idempotency(p_idempotency_key, 'rpc_regularize_opening_lot', auth.uid(), v_payload);
  IF v_cached IS NOT NULL THEN RETURN v_cached; END IF;
  v_result := public.internal_regularize_opening_lot(p_opening_id, p_lot_id, p_is_blocked, p_block_reason);
  PERFORM public.internal_save_idempotency(p_idempotency_key, 'rpc_regularize_opening_lot', auth.uid(), v_payload, v_result);
  RETURN v_result;
END;
$$;


-- A chave também cobre propostas, aberturas e ocorrências sem movimentação imediata.
ALTER FUNCTION public.rpc_resolve_transfer_divergence(uuid, text) RENAME TO internal_resolve_transfer_divergence;
CREATE FUNCTION public.rpc_resolve_transfer_divergence(
  p_divergence_id uuid,
  p_resolution_notes text,
  p_idempotency_key text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE
  v_payload jsonb := jsonb_build_object('p_divergence_id', p_divergence_id, 'p_resolution_notes', p_resolution_notes);
  v_cached jsonb;
  v_result jsonb;
BEGIN
  IF NOT (public.is_admin()) THEN RAISE EXCEPTION 'Sem permissão para esta operação no local/destino informado.'; END IF;
  v_cached := public.internal_check_idempotency(p_idempotency_key, 'rpc_resolve_transfer_divergence', auth.uid(), v_payload);
  IF v_cached IS NOT NULL THEN RETURN v_cached; END IF;
  v_result := public.internal_resolve_transfer_divergence(p_divergence_id, p_resolution_notes);
  PERFORM public.internal_save_idempotency(p_idempotency_key, 'rpc_resolve_transfer_divergence', auth.uid(), v_payload, v_result);
  RETURN v_result;
END;
$$;


-- A chave também cobre propostas, aberturas e ocorrências sem movimentação imediata.
ALTER FUNCTION public.rpc_report_transfer_divergence(uuid, uuid, text, integer, text) RENAME TO internal_report_transfer_divergence;
CREATE FUNCTION public.rpc_report_transfer_divergence(
  p_transfer_id uuid,
  p_transfer_line_id uuid,
  p_divergence_type text,
  p_reported_qty integer,
  p_reason text,
  p_idempotency_key text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE
  v_payload jsonb := jsonb_build_object('p_transfer_id', p_transfer_id, 'p_transfer_line_id', p_transfer_line_id, 'p_divergence_type', p_divergence_type, 'p_reported_qty', p_reported_qty, 'p_reason', p_reason);
  v_cached jsonb;
  v_result uuid;
BEGIN
  IF NOT (public.is_admin() OR EXISTS (SELECT 1 FROM public.transfers t WHERE t.id=p_transfer_id AND public.user_has_location_access(t.to_location_id))) THEN RAISE EXCEPTION 'Sem permissão para esta operação no local/destino informado.'; END IF;
  v_cached := public.internal_check_idempotency(p_idempotency_key, 'rpc_report_transfer_divergence', auth.uid(), v_payload);
  IF v_cached IS NOT NULL THEN RETURN (v_cached->>'id')::uuid; END IF;
  v_result := public.internal_report_transfer_divergence(p_transfer_id, p_transfer_line_id, p_divergence_type, p_reported_qty, p_reason);
  PERFORM public.internal_save_idempotency(p_idempotency_key, 'rpc_report_transfer_divergence', auth.uid(), v_payload, jsonb_build_object('id', v_result));
  RETURN v_result;
END;
$$;


-- A chave também cobre propostas, aberturas e ocorrências sem movimentação imediata.
ALTER FUNCTION public.rpc_decide_transfer(uuid, boolean, text) RENAME TO internal_decide_transfer;
CREATE FUNCTION public.rpc_decide_transfer(
  p_transfer_id uuid,
  p_accept boolean,
  p_reason text DEFAULT NULL,
  p_idempotency_key text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE
  v_payload jsonb := jsonb_build_object('p_transfer_id', p_transfer_id, 'p_accept', p_accept, 'p_reason', p_reason);
  v_cached jsonb;
  v_result jsonb;
BEGIN
  IF NOT (EXISTS (SELECT 1 FROM public.transfers t WHERE t.id=p_transfer_id AND ((t.direction='pdv_to_central' AND public.is_admin()) OR (t.direction='central_to_pdv' AND NOT public.is_admin() AND public.user_has_location_access(t.to_location_id))))) THEN RAISE EXCEPTION 'Sem permissão para esta operação no local/destino informado.'; END IF;
  v_cached := public.internal_check_idempotency(p_idempotency_key, 'rpc_decide_transfer', auth.uid(), v_payload);
  IF v_cached IS NOT NULL THEN RETURN v_cached; END IF;
  v_result := public.internal_decide_transfer(p_transfer_id, p_accept, p_reason);
  PERFORM public.internal_save_idempotency(p_idempotency_key, 'rpc_decide_transfer', auth.uid(), v_payload, v_result);
  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.internal_apply_balance_delta(
  p_location_id uuid,
  p_variant_id uuid,
  p_lot_id uuid,
  p_available_delta integer,
  p_blocked_delta integer
)
RETURNS public.inventory_balances
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_bal public.inventory_balances;
  v_new_avail integer;
  v_new_blocked integer;
BEGIN
  -- Os locks impedem desativação de catálogo concorrente com uma entrada de saldo.
  PERFORM 1 FROM public.locations WHERE id=p_location_id AND active FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Local inativo ou inexistente.'; END IF;
  PERFORM 1 FROM public.product_variants WHERE id=p_variant_id AND active FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SKU inativo ou inexistente.'; END IF;
  INSERT INTO public.inventory_balances(location_id, variant_id, lot_id, available_qty, blocked_qty)
  VALUES (p_location_id, p_variant_id, p_lot_id, 0, 0)
  ON CONFLICT (location_id, lot_id) DO NOTHING;

  SELECT * INTO v_bal
  FROM public.inventory_balances
  WHERE location_id = p_location_id AND lot_id = p_lot_id
  FOR UPDATE;

  v_new_avail := v_bal.available_qty + p_available_delta;
  v_new_blocked := v_bal.blocked_qty + p_blocked_delta;

  IF v_new_avail < 0 THEN
    RAISE EXCEPTION 'Saldo vendável insuficiente no local para esta operação (disponível: %, solicitado: %).', v_bal.available_qty, abs(p_available_delta);
  END IF;

  IF v_new_blocked < 0 THEN
    RAISE EXCEPTION 'Saldo bloqueado insuficiente no local para esta operação (bloqueado: %, solicitado: %).', v_bal.blocked_qty, abs(p_blocked_delta);
  END IF;

  UPDATE public.inventory_balances
  SET available_qty = v_new_avail,
      blocked_qty = v_new_blocked
  WHERE id = v_bal.id
  RETURNING * INTO v_bal;

  RETURN v_bal;
END;
$$;

CREATE FUNCTION public.internal_guard_location_deactivation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE p_location_id uuid := NEW.id;
BEGIN
  IF NEW.active OR NOT OLD.active THEN RETURN NEW; END IF;
  IF EXISTS (
    SELECT 1 FROM public.inventory_balances
    WHERE location_id = p_location_id AND (available_qty > 0 OR blocked_qty > 0)
  ) THEN
    RAISE EXCEPTION 'Não é possível desativar local com saldo em estoque.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.transfers
    WHERE (from_location_id = p_location_id OR to_location_id = p_location_id)
      AND status IN ('draft', 'awaiting_acceptance', 'approved', 'in_transit', 'partial_receipt')
  ) THEN
    RAISE EXCEPTION 'Não é possível desativar local com transferências em aberto.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.opening_inventories
    WHERE location_id = p_location_id
      AND status IN ('pending_count', 'counted', 'pending_lot_regularization')
  ) OR EXISTS (
    SELECT 1 FROM public.inventory_counts
    WHERE location_id = p_location_id AND status IN ('pending_approval', 'recount_required')
  ) OR EXISTS (
    SELECT 1 FROM public.replenishment_requests
    WHERE pdv_location_id = p_location_id AND status IN ('pending', 'linked')
  ) THEN
    RAISE EXCEPTION 'Não é possível desativar local com pendências operacionais.';
  END IF;


  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_guard_location_deactivation BEFORE UPDATE OF active ON public.locations
FOR EACH ROW EXECUTE FUNCTION public.internal_guard_location_deactivation();


CREATE FUNCTION public.internal_guard_variant_deactivation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE p_variant_id uuid := NEW.id;
BEGIN
  IF NEW.active OR NOT OLD.active THEN RETURN NEW; END IF;
  IF EXISTS (
    SELECT 1 FROM public.inventory_balances
    WHERE variant_id = p_variant_id AND (available_qty > 0 OR blocked_qty > 0)
  ) THEN
    RAISE EXCEPTION 'Não é possível desativar SKU com saldo em estoque.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.transfer_lines tl
    JOIN public.transfers t ON t.id = tl.transfer_id
    WHERE tl.variant_id = p_variant_id
      AND t.status IN ('draft', 'awaiting_acceptance', 'approved', 'in_transit', 'partial_receipt')
  ) THEN
    RAISE EXCEPTION 'Não é possível desativar SKU com transferências em aberto.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.opening_inventories
    WHERE variant_id = p_variant_id
      AND status IN ('pending_count', 'counted', 'pending_lot_regularization')
  ) OR EXISTS (
    SELECT 1 FROM public.inventory_counts
    WHERE variant_id = p_variant_id AND status IN ('pending_approval', 'recount_required')
  ) OR EXISTS (
    SELECT 1 FROM public.replenishment_requests
    WHERE variant_id = p_variant_id AND status IN ('pending', 'linked')
  ) THEN
    RAISE EXCEPTION 'Não é possível desativar SKU com pendências operacionais.';
  END IF;


  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_guard_variant_deactivation BEFORE UPDATE OF active ON public.product_variants
FOR EACH ROW EXECUTE FUNCTION public.internal_guard_variant_deactivation();

-- Funções de trigger e auxiliares não são endpoints de escrita.
-- Revogar PUBLIC também é necessário: revogar apenas authenticated não basta.
DO $$
DECLARE f record;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS signature, p.proname FROM pg_proc p
    JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'
    AND (p.proname LIKE 'internal\_%' ESCAPE '\' OR p.proname LIKE 'rpc\_%' ESCAPE '\'
      OR p.proname IN ('is_admin','is_active_user','current_actor_id','user_has_location_access','user_has_any_active_location','oxium_today','prevent_mutation','set_updated_at'))
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated',f.signature);
    IF f.proname LIKE 'rpc\_%' ESCAPE '\' OR f.proname IN ('is_admin','is_active_user','current_actor_id','user_has_location_access','user_has_any_active_location','oxium_today') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated',f.signature);
    END IF;
  END LOOP;
END;
$$;
NOTIFY pgrst, 'reload schema';

