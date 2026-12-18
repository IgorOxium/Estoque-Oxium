-- OXIUM Estoque - RPCs de Reposição, Transferências, Trânsito e Divergências

-- 1. Solicitação de Reposição
CREATE OR REPLACE FUNCTION public.rpc_create_replenishment_request(
  p_pdv_location_id uuid,
  p_variant_id uuid,
  p_requested_qty integer,
  p_notes text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_id uuid;
BEGIN
  IF NOT public.user_has_location_access(p_pdv_location_id) THEN
    RAISE EXCEPTION 'Sem permissão para solicitar reposição neste PDV.';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.locations WHERE id = p_pdv_location_id AND type = 'pdv' AND active = true) THEN
    RAISE EXCEPTION 'PDV inválido ou inativo.';
  END IF;

  IF p_requested_qty IS NULL OR p_requested_qty <= 0 THEN
    RAISE EXCEPTION 'Quantidade solicitada deve ser maior que zero.';
  END IF;

  INSERT INTO public.replenishment_requests(
    pdv_location_id, variant_id, requested_qty, notes, requested_by
  ) VALUES (
    p_pdv_location_id, p_variant_id, p_requested_qty, NULLIF(btrim(p_notes), ''), v_actor_id
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_respond_replenishment_request(
  p_request_id uuid,
  p_status text,
  p_admin_response text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Apenas a administração pode responder solicitações de reposição.';
  END IF;

  IF p_status NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'Status de resposta inválido.';
  END IF;

  UPDATE public.replenishment_requests
  SET status = p_status,
      admin_response = NULLIF(btrim(p_admin_response), ''),
      responded_by = auth.uid(),
      responded_at = now()
  WHERE id = p_request_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Solicitação não encontrada.';
  END IF;

  RETURN jsonb_build_object('ok', true, 'request_id', p_request_id, 'status', p_status);
END;
$$;

-- 2. Criar, Propor ou Revisar Transferência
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
    SET from_location_id = p_from_location_id,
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

-- 3. Aceite ou Recusa pelo PDV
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

-- 4. Cancelamento antes do despacho
CREATE OR REPLACE FUNCTION public.rpc_cancel_transfer(
  p_transfer_id uuid,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_transfer public.transfers;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Apenas a administração pode cancelar transferências.';
  END IF;

  IF p_reason IS NULL OR btrim(p_reason) = '' THEN
    RAISE EXCEPTION 'Motivo obrigatório para cancelamento.';
  END IF;

  SELECT * INTO v_transfer FROM public.transfers WHERE id = p_transfer_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transferência não encontrada.';
  END IF;

  IF v_transfer.status NOT IN ('draft', 'awaiting_acceptance', 'approved', 'rejected') THEN
    RAISE EXCEPTION 'Não é possível cancelar transferência após o despacho (status: %).', v_transfer.status;
  END IF;

  UPDATE public.transfers
  SET status = 'cancelled',
      decision_reason = btrim(p_reason)
  WHERE id = p_transfer_id;

  INSERT INTO public.transfer_events(transfer_id, event_type, version, reason, actor_id)
  VALUES (p_transfer_id, 'cancelled', v_transfer.version, btrim(p_reason), v_actor_id);

  RETURN jsonb_build_object('ok', true, 'transfer_id', p_transfer_id, 'status', 'cancelled');
END;
$$;

-- 5. Despacho Único Atômico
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
  v_cached := public.internal_check_idempotency(p_idempotency_key, 'dispatch_transfer', v_actor_id, v_payload);
  IF v_cached IS NOT NULL THEN
    RETURN v_cached;
  END IF;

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
        AND ul.active = true AND p.active = true
    ) THEN
      RAISE EXCEPTION 'Apenas o PDV de origem pode despachar remessa reversa.';
    END IF;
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

-- 6. Recebimento no Destino (em uma ou mais etapas)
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
  v_cached := public.internal_check_idempotency(p_idempotency_key, 'receive_transfer', v_actor_id, v_payload);
  IF v_cached IS NOT NULL THEN
    RETURN v_cached;
  END IF;

  SELECT * INTO v_transfer FROM public.transfers WHERE id = p_transfer_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transferência não encontrada.';
  END IF;

  IF v_transfer.direction = 'central_to_pdv' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.user_locations ul
      JOIN public.profiles p ON p.id = ul.user_id
      WHERE ul.user_id = v_actor_id AND ul.location_id = v_transfer.to_location_id
        AND ul.active = true AND p.active = true
    ) THEN
      RAISE EXCEPTION 'Apenas o responsável vinculado ao PDV de destino pode confirmar o recebimento.';
    END IF;
  ELSE
    IF NOT public.is_admin() THEN
      RAISE EXCEPTION 'Apenas a administração pode confirmar o recebimento de remessa reversa na Central.';
    END IF;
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
    ORDER BY (value->>'transfer_line_id')::uuid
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

-- 7. Relatar e Resolver Divergência (sem movimentar saldo)
CREATE OR REPLACE FUNCTION public.rpc_report_transfer_divergence(
  p_transfer_id uuid,
  p_transfer_line_id uuid,
  p_divergence_type text,
  p_reported_qty integer,
  p_reason text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_transfer public.transfers;
  v_div_id uuid;
BEGIN
  IF p_reason IS NULL OR btrim(p_reason) = '' THEN
    RAISE EXCEPTION 'Motivo obrigatório para relatar divergência.';
  END IF;

  SELECT * INTO v_transfer FROM public.transfers WHERE id = p_transfer_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transferência não encontrada.';
  END IF;

  IF NOT (public.is_admin() OR public.user_has_location_access(v_transfer.to_location_id)) THEN
    RAISE EXCEPTION 'Sem permissão para relatar divergência nesta transferência.';
  END IF;

  INSERT INTO public.transfer_divergences(
    transfer_id, transfer_line_id, divergence_type, reported_qty, reason, reported_by
  ) VALUES (
    p_transfer_id, p_transfer_line_id, p_divergence_type, COALESCE(p_reported_qty, 0), btrim(p_reason), v_actor_id
  )
  RETURNING id INTO v_div_id;

  INSERT INTO public.transfer_events(transfer_id, transfer_line_id, event_type, version, qty, reason, actor_id)
  VALUES (p_transfer_id, p_transfer_line_id, 'divergence_reported', v_transfer.version, p_reported_qty, btrim(p_reason), v_actor_id);

  RETURN v_div_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_resolve_transfer_divergence(
  p_divergence_id uuid,
  p_resolution_notes text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_div public.transfer_divergences;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Apenas a administração pode resolver divergências.';
  END IF;

  SELECT * INTO v_div FROM public.transfer_divergences WHERE id = p_divergence_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Divergência não encontrada.';
  END IF;

  UPDATE public.transfer_divergences
  SET status = 'resolved',
      resolved_by = auth.uid(),
      resolved_at = now(),
      resolution_notes = NULLIF(btrim(p_resolution_notes), '')
  WHERE id = p_divergence_id;

  INSERT INTO public.transfer_events(transfer_id, transfer_line_id, event_type, reason, actor_id)
  VALUES (v_div.transfer_id, v_div.transfer_line_id, 'divergence_resolved', NULLIF(btrim(p_resolution_notes), ''), auth.uid());

  RETURN jsonb_build_object('ok', true, 'divergence_id', p_divergence_id);
END;
$$;

-- 8. Regularizar Trânsito (Retorno físico à origem ou Baixa por perda)
CREATE OR REPLACE FUNCTION public.rpc_regularize_transit(
  p_transfer_id uuid,
  p_transfer_line_id uuid,
  p_action text,
  p_qty integer,
  p_as_blocked boolean,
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
    'transfer_id', p_transfer_id, 'transfer_line_id', p_transfer_line_id,
    'action', p_action, 'qty', p_qty, 'as_blocked', p_as_blocked, 'reason', p_reason
  );
  v_cached jsonb;
  v_transfer public.transfers;
  v_line record;
  v_pending integer;
  v_total_pending integer;
  v_new_status text;
  v_mov_type text;
  v_block boolean;
  v_res jsonb;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Apenas a administração pode regularizar saldo em trânsito.';
  END IF;

  IF p_action NOT IN ('return_to_origin', 'loss_writeoff') THEN
    RAISE EXCEPTION 'Ação de regularização inválida.';
  END IF;

  IF p_qty IS NULL OR p_qty <= 0 THEN
    RAISE EXCEPTION 'Quantidade deve ser um inteiro positivo.';
  END IF;

  IF p_reason IS NULL OR btrim(p_reason) = '' THEN
    RAISE EXCEPTION 'Motivo obrigatório para regularização de trânsito.';
  END IF;

  v_cached := public.internal_check_idempotency(p_idempotency_key, 'regularize_transit', v_actor_id, v_payload);
  IF v_cached IS NOT NULL THEN
    RETURN v_cached;
  END IF;

  SELECT * INTO v_transfer FROM public.transfers WHERE id = p_transfer_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transferência não encontrada.';
  END IF;

  IF v_transfer.status NOT IN ('in_transit', 'partial_receipt') THEN
    RAISE EXCEPTION 'Transferência não possui pendência em trânsito (status: %).', v_transfer.status;
  END IF;

  SELECT tl.*, l.expiration_date INTO v_line
  FROM public.transfer_lines tl
  JOIN public.lots l ON l.id = tl.lot_id
  WHERE tl.id = p_transfer_line_id AND tl.transfer_id = p_transfer_id
  FOR UPDATE OF tl;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Linha não pertence a esta transferência.';
  END IF;

  v_pending := v_line.dispatched_qty - v_line.received_qty - v_line.returned_qty - v_line.written_off_qty;
  IF p_qty > v_pending THEN
    RAISE EXCEPTION 'Quantidade (%) excede a pendência em trânsito (%) desta linha.', p_qty, v_pending;
  END IF;

  IF p_action = 'return_to_origin' THEN
    v_block := p_as_blocked OR (v_line.expiration_date < public.oxium_today());
    v_mov_type := CASE WHEN v_transfer.direction = 'central_to_pdv' THEN 'transfer_return_central' ELSE 'reverse_return_pdv' END;

    PERFORM public.internal_apply_balance_delta(
      v_transfer.from_location_id,
      v_line.variant_id,
      v_line.lot_id,
      CASE WHEN v_block THEN 0 ELSE p_qty END,
      CASE WHEN v_block THEN p_qty ELSE 0 END
    );

    UPDATE public.transfer_lines SET returned_qty = returned_qty + p_qty WHERE id = v_line.id;

    INSERT INTO public.inventory_movements(
      movement_type, location_id, variant_id, lot_id, qty,
      available_delta, blocked_delta, transit_delta,
      transfer_id, transfer_line_id, reference_code, reason, actor_id
    ) VALUES (
      v_mov_type, v_transfer.from_location_id, v_line.variant_id, v_line.lot_id, p_qty,
      CASE WHEN v_block THEN 0 ELSE p_qty END,
      CASE WHEN v_block THEN p_qty ELSE 0 END,
      -p_qty,
      v_transfer.id, v_line.id, v_transfer.code, btrim(p_reason), v_actor_id
    );

    INSERT INTO public.transfer_events(transfer_id, transfer_line_id, event_type, version, qty, reason, actor_id)
    VALUES (v_transfer.id, v_line.id, 'transit_return', v_transfer.version, p_qty, btrim(p_reason), v_actor_id);
  ELSE
    v_mov_type := CASE WHEN v_transfer.direction = 'central_to_pdv' THEN 'transfer_loss' ELSE 'reverse_loss' END;

    UPDATE public.transfer_lines SET written_off_qty = written_off_qty + p_qty WHERE id = v_line.id;

    INSERT INTO public.inventory_movements(
      movement_type, location_id, variant_id, lot_id, qty,
      available_delta, blocked_delta, transit_delta,
      transfer_id, transfer_line_id, reference_code, reason, actor_id
    ) VALUES (
      v_mov_type, NULL, v_line.variant_id, v_line.lot_id, p_qty,
      0, 0, -p_qty,
      v_transfer.id, v_line.id, v_transfer.code, btrim(p_reason), v_actor_id
    );

    INSERT INTO public.transfer_events(transfer_id, transfer_line_id, event_type, version, qty, reason, actor_id)
    VALUES (v_transfer.id, v_line.id, 'transit_loss', v_transfer.version, p_qty, btrim(p_reason), v_actor_id);
  END IF;

  SELECT COALESCE(SUM(dispatched_qty - received_qty - returned_qty - written_off_qty), 0)
  INTO v_total_pending
  FROM public.transfer_lines
  WHERE transfer_id = p_transfer_id;

  IF v_total_pending = 0 THEN
    v_new_status := 'closed_with_issue';
    UPDATE public.transfers SET status = v_new_status WHERE id = p_transfer_id;
  ELSE
    v_new_status := v_transfer.status;
  END IF;

  v_res := jsonb_build_object('ok', true, 'transfer_id', p_transfer_id, 'status', v_new_status, 'pending_total', v_total_pending);
  PERFORM public.internal_save_idempotency(p_idempotency_key, 'regularize_transit', v_actor_id, v_payload, v_res);
  RETURN v_res;
END;
$$;
