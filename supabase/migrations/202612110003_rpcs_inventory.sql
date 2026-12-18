-- OXIUM Estoque - RPCs Transacionais de Inventário, Entradas, Saídas e Ajustes

-- Helpers internos de idempotência e saldo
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

CREATE OR REPLACE FUNCTION public.internal_save_idempotency(
  p_key text,
  p_action text,
  p_actor_id uuid,
  p_payload jsonb,
  p_response jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.idempotency_keys(key, action, actor_id, request_hash, response)
  VALUES (p_key, p_action, p_actor_id, md5(p_payload::text), p_response)
  ON CONFLICT (key, action, actor_id) DO NOTHING;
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

-- Desativação segura de Local e SKU
CREATE OR REPLACE FUNCTION public.rpc_deactivate_location(p_location_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Apenas a administração pode desativar locais.';
  END IF;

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

  UPDATE public.locations SET active = false WHERE id = p_location_id;
  RETURN jsonb_build_object('ok', true, 'location_id', p_location_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_deactivate_variant(p_variant_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Apenas a administração pode desativar SKUs.';
  END IF;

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

  UPDATE public.product_variants SET active = false WHERE id = p_variant_id;
  RETURN jsonb_build_object('ok', true, 'variant_id', p_variant_id);
END;
$$;

-- Abertura de Inventário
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
  IF NOT public.user_has_location_access(p_location_id) THEN
    RAISE EXCEPTION 'Sem permissão para registrar abertura neste local.';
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
  SET status = 'approved',
      approved_by = v_actor_id,
      approved_at = now()
  WHERE id = p_opening_id;

  v_res := jsonb_build_object('ok', true, 'opening_id', p_opening_id, 'movement_id', v_mov_id, 'counted_qty', v_rec.counted_qty);
  PERFORM public.internal_save_idempotency(p_idempotency_key, 'approve_opening', v_actor_id, v_payload, v_res);
  RETURN v_res;
END;
$$;

-- Entrada na Central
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
    'reference_code', p_reference_code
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

-- Registro de Venda / Saída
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
    'lot_id', p_lot_id, 'qty', p_qty, 'reference_code', p_reference_code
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

-- Bloqueio por Avaria ou Vencimento (mantém no físico, remove da disponibilidade)
CREATE OR REPLACE FUNCTION public.rpc_report_stock_block(
  p_location_id uuid,
  p_lot_id uuid,
  p_qty integer,
  p_block_type text,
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
  v_payload jsonb := jsonb_build_object(
    'location_id', p_location_id, 'lot_id', p_lot_id,
    'qty', p_qty, 'block_type', p_block_type, 'reason', p_reason
  );
  v_cached jsonb;
  v_lot public.lots;
  v_mov_id uuid;
  v_res jsonb;
BEGIN
  IF NOT public.user_has_location_access(p_location_id) THEN
    RAISE EXCEPTION 'Sem permissão para registrar ocorrência neste local.';
  END IF;

  IF p_block_type NOT IN ('damage_block', 'expiry_block') THEN
    RAISE EXCEPTION 'Tipo de bloqueio inválido.';
  END IF;

  IF p_reason IS NULL OR btrim(p_reason) = '' THEN
    RAISE EXCEPTION 'Motivo obrigatório para bloqueio de estoque.';
  END IF;

  IF p_qty IS NULL OR p_qty <= 0 THEN
    RAISE EXCEPTION 'Quantidade deve ser um inteiro positivo.';
  END IF;

  v_cached := public.internal_check_idempotency(p_idempotency_key, 'report_block', v_actor_id, v_payload);
  IF v_cached IS NOT NULL THEN
    RETURN v_cached;
  END IF;

  SELECT * INTO v_lot FROM public.lots WHERE id = p_lot_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Lote não encontrado.';
  END IF;

  PERFORM public.internal_apply_balance_delta(p_location_id, v_lot.variant_id, p_lot_id, -p_qty, p_qty);

  INSERT INTO public.inventory_movements(
    movement_type, location_id, variant_id, lot_id, qty,
    available_delta, blocked_delta, reason, actor_id
  ) VALUES (
    p_block_type, p_location_id, v_lot.variant_id, p_lot_id, p_qty,
    -p_qty, p_qty, btrim(p_reason), v_actor_id
  ) RETURNING id INTO v_mov_id;

  v_res := jsonb_build_object('ok', true, 'movement_id', v_mov_id);
  PERFORM public.internal_save_idempotency(p_idempotency_key, 'report_block', v_actor_id, v_payload, v_res);
  RETURN v_res;
END;
$$;

-- Baixa Física Posterior (reduz físico confirmado)
CREATE OR REPLACE FUNCTION public.rpc_physical_writeoff(
  p_location_id uuid,
  p_lot_id uuid,
  p_qty integer,
  p_from_blocked boolean,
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
  v_payload jsonb := jsonb_build_object(
    'location_id', p_location_id, 'lot_id', p_lot_id,
    'qty', p_qty, 'from_blocked', p_from_blocked, 'reason', p_reason
  );
  v_cached jsonb;
  v_lot public.lots;
  v_mov_id uuid;
  v_res jsonb;
BEGIN
  IF NOT public.user_has_location_access(p_location_id) THEN
    RAISE EXCEPTION 'Sem permissão para baixa física neste local.';
  END IF;

  IF p_reason IS NULL OR btrim(p_reason) = '' THEN
    RAISE EXCEPTION 'Motivo obrigatório para baixa física.';
  END IF;

  IF p_qty IS NULL OR p_qty <= 0 THEN
    RAISE EXCEPTION 'Quantidade deve ser um inteiro positivo.';
  END IF;

  v_cached := public.internal_check_idempotency(p_idempotency_key, 'physical_writeoff', v_actor_id, v_payload);
  IF v_cached IS NOT NULL THEN
    RETURN v_cached;
  END IF;

  SELECT * INTO v_lot FROM public.lots WHERE id = p_lot_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Lote não encontrado.';
  END IF;

  PERFORM public.internal_apply_balance_delta(
    p_location_id, v_lot.variant_id, p_lot_id,
    CASE WHEN p_from_blocked THEN 0 ELSE -p_qty END,
    CASE WHEN p_from_blocked THEN -p_qty ELSE 0 END
  );

  INSERT INTO public.inventory_movements(
    movement_type, location_id, variant_id, lot_id, qty,
    available_delta, blocked_delta, reason, actor_id
  ) VALUES (
    'physical_writeoff', p_location_id, v_lot.variant_id, p_lot_id, p_qty,
    CASE WHEN p_from_blocked THEN 0 ELSE -p_qty END,
    CASE WHEN p_from_blocked THEN -p_qty ELSE 0 END,
    btrim(p_reason), v_actor_id
  ) RETURNING id INTO v_mov_id;

  v_res := jsonb_build_object('ok', true, 'movement_id', v_mov_id);
  PERFORM public.internal_save_idempotency(p_idempotency_key, 'physical_writeoff', v_actor_id, v_payload, v_res);
  RETURN v_res;
END;
$$;

-- Devolução de Cliente (entra bloqueada) e Liberação Administrativa
CREATE OR REPLACE FUNCTION public.rpc_record_customer_return(
  p_location_id uuid,
  p_lot_id uuid,
  p_qty integer,
  p_reference_code text,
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
  v_payload jsonb := jsonb_build_object(
    'location_id', p_location_id, 'lot_id', p_lot_id,
    'qty', p_qty, 'reference_code', p_reference_code, 'reason', p_reason
  );
  v_cached jsonb;
  v_lot public.lots;
  v_mov_id uuid;
  v_res jsonb;
BEGIN
  IF NOT public.user_has_location_access(p_location_id) THEN
    RAISE EXCEPTION 'Sem permissão para registrar devolução neste local.';
  END IF;

  IF p_qty IS NULL OR p_qty <= 0 THEN
    RAISE EXCEPTION 'Quantidade deve ser um inteiro positivo.';
  END IF;

  v_cached := public.internal_check_idempotency(p_idempotency_key, 'customer_return', v_actor_id, v_payload);
  IF v_cached IS NOT NULL THEN
    RETURN v_cached;
  END IF;

  SELECT * INTO v_lot FROM public.lots WHERE id = p_lot_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Lote não encontrado.';
  END IF;

  PERFORM public.internal_apply_balance_delta(p_location_id, v_lot.variant_id, p_lot_id, 0, p_qty);

  INSERT INTO public.inventory_movements(
    movement_type, location_id, variant_id, lot_id, qty,
    available_delta, blocked_delta, reference_code, reason, actor_id
  ) VALUES (
    'customer_return_blocked', p_location_id, v_lot.variant_id, p_lot_id, p_qty,
    0, p_qty, NULLIF(btrim(p_reference_code), ''), COALESCE(NULLIF(btrim(p_reason), ''), 'Devolução de cliente (bloqueada)'), v_actor_id
  ) RETURNING id INTO v_mov_id;

  v_res := jsonb_build_object('ok', true, 'movement_id', v_mov_id);
  PERFORM public.internal_save_idempotency(p_idempotency_key, 'customer_return', v_actor_id, v_payload, v_res);
  RETURN v_res;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_release_blocked_stock(
  p_location_id uuid,
  p_lot_id uuid,
  p_qty integer,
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
  v_payload jsonb := jsonb_build_object(
    'location_id', p_location_id, 'lot_id', p_lot_id,
    'qty', p_qty, 'reason', p_reason
  );
  v_cached jsonb;
  v_lot public.lots;
  v_mov_id uuid;
  v_res jsonb;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Apenas a administração pode liberar estoque bloqueado.';
  END IF;

  IF p_qty IS NULL OR p_qty <= 0 THEN
    RAISE EXCEPTION 'Quantidade deve ser um inteiro positivo.';
  END IF;

  v_cached := public.internal_check_idempotency(p_idempotency_key, 'release_blocked', v_actor_id, v_payload);
  IF v_cached IS NOT NULL THEN
    RETURN v_cached;
  END IF;

  SELECT * INTO v_lot FROM public.lots WHERE id = p_lot_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Lote não encontrado.';
  END IF;

  IF v_lot.expiration_date < public.oxium_today() THEN
    RAISE EXCEPTION 'Não é possível liberar lote vencido (%).', v_lot.expiration_date;
  END IF;

  PERFORM public.internal_apply_balance_delta(p_location_id, v_lot.variant_id, p_lot_id, p_qty, -p_qty);

  INSERT INTO public.inventory_movements(
    movement_type, location_id, variant_id, lot_id, qty,
    available_delta, blocked_delta, reason, actor_id
  ) VALUES (
    'return_release', p_location_id, v_lot.variant_id, p_lot_id, p_qty,
    p_qty, -p_qty, COALESCE(NULLIF(btrim(p_reason), ''), 'Liberação após conferência'), v_actor_id
  ) RETURNING id INTO v_mov_id;

  v_res := jsonb_build_object('ok', true, 'movement_id', v_mov_id);
  PERFORM public.internal_save_idempotency(p_idempotency_key, 'release_blocked', v_actor_id, v_payload, v_res);
  RETURN v_res;
END;
$$;

-- Contagens Posteriores de Inventário e Aprovação com Checagem de Saldo Desatualizado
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
BEGIN
  IF NOT public.user_has_location_access(p_location_id) THEN
    RAISE EXCEPTION 'Sem permissão para registrar contagem neste local.';
  END IF;

  IF p_lot_id IS NOT NULL THEN
    SELECT COALESCE(available_qty, 0), COALESCE(blocked_qty, 0)
    INTO v_ref_avail, v_ref_blocked
    FROM public.inventory_balances
    WHERE location_id = p_location_id AND lot_id = p_lot_id;

    v_ref_avail := COALESCE(v_ref_avail, 0);
    v_ref_blocked := COALESCE(v_ref_blocked, 0);
  END IF;

  INSERT INTO public.inventory_counts(
    location_id, variant_id, lot_id, is_unidentified_lot, is_blocked,
    exception_type, reference_available_qty, reference_blocked_qty,
    counted_available_qty, counted_blocked_qty, status, reason, counted_by
  ) VALUES (
    p_location_id, p_variant_id, p_lot_id, p_is_unidentified_lot, (p_counted_blocked_qty > 0),
    COALESCE(p_exception_type, 'none'), v_ref_avail, v_ref_blocked,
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

  SELECT available_qty, blocked_qty INTO v_cur_avail, v_cur_blocked
  FROM public.inventory_balances
  WHERE location_id = v_cnt.location_id AND lot_id = v_cnt.lot_id
  FOR UPDATE;

  IF v_cur_avail <> v_cnt.reference_available_qty OR v_cur_blocked <> v_cnt.reference_blocked_qty THEN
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

-- Movimento Compensatório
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

  SELECT * INTO v_orig FROM public.inventory_movements WHERE id = p_original_movement_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Movimentação original não encontrada.';
  END IF;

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
