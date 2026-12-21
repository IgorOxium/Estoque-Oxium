-- OXIUM Estoque - Índices de desempenho e RPC agregada de repasse

-- Transferências: ordenação cronológica e filtro por direção/status
CREATE INDEX IF NOT EXISTS idx_transfers_created_at_desc
  ON public.transfers (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_transfers_dir_status
  ON public.transfers (direction, status);

-- Linhas, eventos e divergências de transferência: joins ordenados e filtrados
CREATE INDEX IF NOT EXISTS idx_transfer_divergences_transfer_status
  ON public.transfer_divergences (transfer_id, status);

CREATE INDEX IF NOT EXISTS idx_transfer_events_transfer_created
  ON public.transfer_events (transfer_id, created_at);

-- Solicitações de reposição: listagens paginadas no Admin e por PDV
CREATE INDEX IF NOT EXISTS idx_replenishment_requests_created_at
  ON public.replenishment_requests (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_replenishment_requests_pdv_created
  ON public.replenishment_requests (pdv_location_id, created_at DESC);

-- Inventário e saldos: ordenação, bloqueios parciais e consultas por local/SKU
CREATE INDEX IF NOT EXISTS idx_opening_inventories_created_at
  ON public.opening_inventories (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_inventory_counts_created_at
  ON public.inventory_counts (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_inventory_counts_status
  ON public.inventory_counts (status);

CREATE INDEX IF NOT EXISTS idx_inventory_balances_blocked_pos
  ON public.inventory_balances (location_id, lot_id)
  WHERE blocked_qty > 0;

CREATE INDEX IF NOT EXISTS idx_inventory_balances_loc_var
  ON public.inventory_balances (location_id, variant_id);

CREATE INDEX IF NOT EXISTS idx_inventory_movements_created_at
  ON public.inventory_movements (created_at DESC);

-- RPC agregada para calcular valor total e quantidade repassada por SKU e PDV direto no PostgreSQL
CREATE OR REPLACE FUNCTION public.rpc_admin_transfer_price_stats()
RETURNS TABLE (
  variant_id uuid,
  location_id uuid,
  total_qty integer,
  total_cents bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Apenas a administração pode consultar estatísticas consolidadas de repasse.';
  END IF;

  RETURN QUERY
  SELECT
    tl.variant_id,
    t.to_location_id AS location_id,
    SUM(GREATEST(0, tl.dispatched_qty - tl.returned_qty - tl.written_off_qty))::integer AS total_qty,
    SUM(
      GREATEST(0, tl.dispatched_qty - tl.returned_qty - tl.written_off_qty)::bigint
      * tl.transfer_unit_price_cents::bigint
    )::bigint AS total_cents
  FROM public.transfers t
  JOIN public.transfer_lines tl ON tl.transfer_id = t.id
  WHERE t.direction = 'central_to_pdv'
    AND t.status IN ('in_transit', 'partial_receipt', 'received', 'closed_with_issue')
    AND tl.transfer_unit_price_cents IS NOT NULL
    AND GREATEST(0, tl.dispatched_qty - tl.returned_qty - tl.written_off_qty) > 0
  GROUP BY tl.variant_id, t.to_location_id;
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_admin_transfer_price_stats() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_admin_transfer_price_stats() TO authenticated;
