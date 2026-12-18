-- OXIUM Estoque - Valor unitário negociado de repasse nas linhas de transferência
ALTER TABLE public.transfer_lines
  ADD COLUMN IF NOT EXISTS transfer_unit_price_cents integer
  CHECK (transfer_unit_price_cents IS NULL OR transfer_unit_price_cents >= 0);

CREATE OR REPLACE FUNCTION public.internal_propose_transfer(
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
  v_unit_price_cents integer;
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
  ) THEN
    RAISE EXCEPTION 'Solicitação não corresponde ao PDV/SKU da proposta.';
  END IF;

  IF p_from_location_id = p_to_location_id THEN
    RAISE EXCEPTION 'Origem e destino devem ser distintos.';
  END IF;

  IF p_lines IS NULL OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'Informe ao menos uma linha de SKU e lote.';
  END IF;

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

    SELECT jsonb_build_object(
      'version', v_transfer.version,
      'status', v_transfer.status,
      'from_location_id', v_transfer.from_location_id,
      'to_location_id', v_transfer.to_location_id,
      'notes', v_transfer.notes,
      'lines', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'variant_id', tl.variant_id,
          'lot_id', tl.lot_id,
          'proposed_qty', tl.proposed_qty,
          'unit_price_cents', tl.transfer_unit_price_cents
        ))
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

    v_unit_price_cents := NULLIF(btrim(COALESCE(v_line->>'unit_price_cents', '')), '')::integer;
    IF v_unit_price_cents IS NOT NULL AND v_unit_price_cents < 0 THEN
      RAISE EXCEPTION 'Valor unitário de repasse não pode ser negativo.';
    END IF;

    SELECT * INTO v_lot FROM public.lots WHERE id = (v_line->>'lot_id')::uuid;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Lote informado na linha não encontrado.';
    END IF;

    INSERT INTO public.transfer_lines(transfer_id, variant_id, lot_id, proposed_qty, transfer_unit_price_cents)
    VALUES (v_transfer.id, v_lot.variant_id, v_lot.id, v_qty, v_unit_price_cents);
  END LOOP;

  INSERT INTO public.transfer_events(transfer_id, event_type, version, reason, snapshot, actor_id)
  VALUES (v_transfer.id, v_event_type, v_transfer.version, NULLIF(btrim(p_notes), ''), v_snapshot, v_actor_id);

  RETURN jsonb_build_object('ok', true, 'transfer_id', v_transfer.id, 'code', v_transfer.code, 'status', v_transfer.status, 'version', v_transfer.version);
END;
$$;

REVOKE ALL ON FUNCTION public.internal_propose_transfer(text, uuid, uuid, uuid, text, jsonb, boolean, uuid) FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
