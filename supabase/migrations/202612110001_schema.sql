-- OXIUM Estoque - Schema Base, Constraints e Funções Auxiliares
-- gen_random_uuid() e md5() são nativos no PostgreSQL 13+ (Supabase e PGlite)

-- Função de data atual no fuso America/Sao_Paulo
CREATE OR REPLACE FUNCTION public.oxium_today()
RETURNS date
LANGUAGE sql
STABLE
AS $$
  SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date;
$$;

-- Trigger para atualizar updated_at
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- Trigger para impedir edição/exclusão em tabelas imutáveis de auditoria
CREATE OR REPLACE FUNCTION public.prevent_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Registros de auditoria são imutáveis e não podem ser alterados ou excluídos.';
END;
$$;

-- 1. Perfis de usuários (contas criadas exclusivamente por convite administrativo)
CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL UNIQUE,
  full_name text NOT NULL,
  role text NOT NULL CHECK (role IN ('admin', 'pdv')),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 2. Locais (Central e até 10 PDVs iniciais)
CREATE TABLE public.locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  type text NOT NULL CHECK (type IN ('central', 'pdv')),
  city text,
  address text,
  responsible_name text,
  phone text,
  email text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_locations_single_central
  ON public.locations (type)
  WHERE type = 'central';

CREATE TRIGGER trg_locations_updated_at
  BEFORE UPDATE ON public.locations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 3. Vínculos usuário <-> PDV
CREATE TABLE public.user_locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  location_id uuid NOT NULL REFERENCES public.locations(id) ON DELETE CASCADE,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, location_id)
);

CREATE INDEX idx_user_locations_user ON public.user_locations(user_id) WHERE active = true;
CREATE INDEX idx_user_locations_loc ON public.user_locations(location_id) WHERE active = true;

CREATE TRIGGER trg_user_locations_updated_at
  BEFORE UPDATE ON public.user_locations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 4. Produtos e Variantes (SKUs)
CREATE TABLE public.products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  category text NOT NULL,
  description text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_products_updated_at
  BEFORE UPDATE ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.product_variants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  sku text NOT NULL UNIQUE,
  flavor text NOT NULL,
  presentation text NOT NULL,
  reference_price_cents integer NOT NULL DEFAULT 0 CHECK (reference_price_cents >= 0),
  default_min_qty integer NOT NULL DEFAULT 0 CHECK (default_min_qty >= 0),
  default_max_qty integer CHECK (default_max_qty IS NULL OR default_max_qty >= default_min_qty),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_product_variants_updated_at
  BEFORE UPDATE ON public.product_variants
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Custo unitário isolado em tabela própria (acesso estrito à administração)
CREATE TABLE public.product_variant_costs (
  variant_id uuid PRIMARY KEY REFERENCES public.product_variants(id) ON DELETE CASCADE,
  unit_cost_cents integer NOT NULL DEFAULT 0 CHECK (unit_cost_cents >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_product_variant_costs_updated_at
  BEFORE UPDATE ON public.product_variant_costs
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Mínimo e máximo por SKU e local
CREATE TABLE public.location_sku_thresholds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  location_id uuid NOT NULL REFERENCES public.locations(id) ON DELETE CASCADE,
  variant_id uuid NOT NULL REFERENCES public.product_variants(id) ON DELETE CASCADE,
  min_qty integer NOT NULL CHECK (min_qty >= 0),
  max_qty integer CHECK (max_qty IS NULL OR max_qty >= min_qty),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (location_id, variant_id)
);

CREATE TRIGGER trg_location_sku_thresholds_updated_at
  BEFORE UPDATE ON public.location_sku_thresholds
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 5. Lotes
CREATE TABLE public.lots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  variant_id uuid NOT NULL REFERENCES public.product_variants(id) ON DELETE RESTRICT,
  lot_code text NOT NULL,
  expiration_date date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (variant_id, lot_code)
);

CREATE INDEX idx_lots_variant_exp ON public.lots(variant_id, expiration_date);

-- 6. Saldos Oficiais por Local e Lote
CREATE TABLE public.inventory_balances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  location_id uuid NOT NULL REFERENCES public.locations(id) ON DELETE RESTRICT,
  variant_id uuid NOT NULL REFERENCES public.product_variants(id) ON DELETE RESTRICT,
  lot_id uuid NOT NULL REFERENCES public.lots(id) ON DELETE RESTRICT,
  available_qty integer NOT NULL DEFAULT 0 CHECK (available_qty >= 0),
  blocked_qty integer NOT NULL DEFAULT 0 CHECK (blocked_qty >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (location_id, lot_id)
);

CREATE INDEX idx_inventory_balances_loc ON public.inventory_balances(location_id);
CREATE INDEX idx_inventory_balances_var ON public.inventory_balances(variant_id);

CREATE TRIGGER trg_inventory_balances_updated_at
  BEFORE UPDATE ON public.inventory_balances
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 7. Solicitações de Reposição (PDV -> Central)
CREATE TABLE public.replenishment_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pdv_location_id uuid NOT NULL REFERENCES public.locations(id) ON DELETE RESTRICT,
  variant_id uuid NOT NULL REFERENCES public.product_variants(id) ON DELETE RESTRICT,
  requested_qty integer NOT NULL CHECK (requested_qty > 0),
  notes text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'linked', 'approved', 'rejected', 'cancelled')),
  admin_response text,
  requested_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  responded_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  responded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_replenishment_requests_updated_at
  BEFORE UPDATE ON public.replenishment_requests
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 8. Transferências (Central -> PDV e Reversa PDV -> Central)
CREATE SEQUENCE IF NOT EXISTS public.transfer_code_seq START 1;

CREATE TABLE public.transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE DEFAULT ('TRF-' || to_char(now() AT TIME ZONE 'America/Sao_Paulo', 'YYYY') || '-' || lpad(nextval('public.transfer_code_seq')::text, 4, '0')),
  direction text NOT NULL DEFAULT 'central_to_pdv' CHECK (direction IN ('central_to_pdv', 'pdv_to_central')),
  from_location_id uuid NOT NULL REFERENCES public.locations(id) ON DELETE RESTRICT,
  to_location_id uuid NOT NULL REFERENCES public.locations(id) ON DELETE RESTRICT,
  replenishment_request_id uuid REFERENCES public.replenishment_requests(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN (
    'draft',
    'awaiting_acceptance',
    'approved',
    'rejected',
    'cancelled',
    'in_transit',
    'partial_receipt',
    'received',
    'closed_with_issue'
  )),
  version integer NOT NULL DEFAULT 1,
  notes text,
  decision_reason text,
  authorized_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  authorized_at timestamptz,
  decided_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  decided_at timestamptz,
  dispatched_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  dispatched_at timestamptz,
  created_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (from_location_id <> to_location_id)
);

CREATE INDEX idx_transfers_from ON public.transfers(from_location_id);
CREATE INDEX idx_transfers_to ON public.transfers(to_location_id);
CREATE INDEX idx_transfers_status ON public.transfers(status);

CREATE TRIGGER trg_transfers_updated_at
  BEFORE UPDATE ON public.transfers
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.transfer_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_id uuid NOT NULL REFERENCES public.transfers(id) ON DELETE CASCADE,
  variant_id uuid NOT NULL REFERENCES public.product_variants(id) ON DELETE RESTRICT,
  lot_id uuid NOT NULL REFERENCES public.lots(id) ON DELETE RESTRICT,
  proposed_qty integer NOT NULL CHECK (proposed_qty > 0),
  dispatched_qty integer NOT NULL DEFAULT 0 CHECK (dispatched_qty >= 0),
  received_qty integer NOT NULL DEFAULT 0 CHECK (received_qty >= 0),
  returned_qty integer NOT NULL DEFAULT 0 CHECK (returned_qty >= 0),
  written_off_qty integer NOT NULL DEFAULT 0 CHECK (written_off_qty >= 0),
  UNIQUE (transfer_id, lot_id),
  CONSTRAINT chk_transfer_line_transit CHECK (received_qty + returned_qty + written_off_qty <= dispatched_qty)
);

CREATE INDEX idx_transfer_lines_transfer ON public.transfer_lines(transfer_id);

-- Divergências de transferência (permite manter divergências abertas independentemente do estado)
CREATE TABLE public.transfer_divergences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_id uuid NOT NULL REFERENCES public.transfers(id) ON DELETE CASCADE,
  transfer_line_id uuid REFERENCES public.transfer_lines(id) ON DELETE CASCADE,
  divergence_type text NOT NULL CHECK (divergence_type IN ('shortage', 'wrong_lot', 'damaged', 'expired', 'zero_confirmed', 'other')),
  reported_qty integer NOT NULL DEFAULT 0 CHECK (reported_qty >= 0),
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  reported_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  reported_at timestamptz NOT NULL DEFAULT now(),
  resolved_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  resolved_at timestamptz,
  resolution_notes text
);

-- Eventos de transferência (100% imutável)
CREATE TABLE public.transfer_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_id uuid NOT NULL REFERENCES public.transfers(id) ON DELETE CASCADE,
  transfer_line_id uuid REFERENCES public.transfer_lines(id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (event_type IN (
    'created', 'proposed', 'revised', 'accepted', 'rejected', 'cancelled',
    'dispatched', 'received_partial', 'received_full',
    'divergence_reported', 'divergence_resolved',
    'transit_return', 'transit_loss'
  )),
  version integer NOT NULL DEFAULT 1,
  qty integer,
  reason text,
  snapshot jsonb,
  actor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_transfer_events_immutable
  BEFORE UPDATE OR DELETE ON public.transfer_events
  FOR EACH ROW EXECUTE FUNCTION public.prevent_mutation();

-- 9. Movimentações de Estoque (100% imutável)
CREATE TABLE public.inventory_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  movement_type text NOT NULL CHECK (movement_type IN (
    'opening',
    'central_entry',
    'transfer_dispatch',
    'transfer_receive',
    'transfer_return_central',
    'transfer_loss',
    'reverse_dispatch',
    'reverse_receive',
    'reverse_return_pdv',
    'reverse_loss',
    'sale',
    'damage_block',
    'expiry_block',
    'physical_writeoff',
    'customer_return_blocked',
    'return_release',
    'inventory_adjustment',
    'compensating_adjustment'
  )),
  location_id uuid REFERENCES public.locations(id) ON DELETE RESTRICT,
  variant_id uuid NOT NULL REFERENCES public.product_variants(id) ON DELETE RESTRICT,
  lot_id uuid NOT NULL REFERENCES public.lots(id) ON DELETE RESTRICT,
  qty integer NOT NULL CHECK (qty > 0),
  available_delta integer NOT NULL DEFAULT 0,
  blocked_delta integer NOT NULL DEFAULT 0,
  transit_delta integer NOT NULL DEFAULT 0,
  transfer_id uuid REFERENCES public.transfers(id) ON DELETE RESTRICT,
  transfer_line_id uuid REFERENCES public.transfer_lines(id) ON DELETE RESTRICT,
  reference_code text,
  reason text,
  original_movement_id uuid REFERENCES public.inventory_movements(id) ON DELETE RESTRICT,
  actor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_inventory_movements_loc ON public.inventory_movements(location_id, created_at DESC);
CREATE INDEX idx_inventory_movements_var ON public.inventory_movements(variant_id, created_at DESC);
CREATE INDEX idx_inventory_movements_transfer ON public.inventory_movements(transfer_id);

CREATE TRIGGER trg_inventory_movements_immutable
  BEFORE UPDATE OR DELETE ON public.inventory_movements
  FOR EACH ROW EXECUTE FUNCTION public.prevent_mutation();

-- 10. Abertura de Inventário (por local, SKU e lote)
CREATE TABLE public.opening_inventories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  location_id uuid NOT NULL REFERENCES public.locations(id) ON DELETE RESTRICT,
  variant_id uuid NOT NULL REFERENCES public.product_variants(id) ON DELETE RESTRICT,
  lot_id uuid REFERENCES public.lots(id) ON DELETE RESTRICT,
  is_unidentified_lot boolean NOT NULL DEFAULT false,
  is_blocked boolean NOT NULL DEFAULT false,
  block_reason text,
  estimated_qty integer CHECK (estimated_qty IS NULL OR estimated_qty >= 0),
  counted_qty integer CHECK (counted_qty IS NULL OR counted_qty >= 0),
  status text NOT NULL DEFAULT 'pending_count' CHECK (status IN (
    'pending_count',
    'counted',
    'approved',
    'rejected',
    'pending_lot_regularization'
  )),
  counted_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  counted_at timestamptz,
  approved_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  approved_at timestamptz,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_opening_inventories_loc ON public.opening_inventories(location_id, variant_id);

CREATE TRIGGER trg_opening_inventories_updated_at
  BEFORE UPDATE ON public.opening_inventories
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 11. Contagens e Ajustes Posteriores de Inventário
CREATE TABLE public.inventory_counts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  location_id uuid NOT NULL REFERENCES public.locations(id) ON DELETE RESTRICT,
  variant_id uuid NOT NULL REFERENCES public.product_variants(id) ON DELETE RESTRICT,
  lot_id uuid REFERENCES public.lots(id) ON DELETE RESTRICT,
  is_unidentified_lot boolean NOT NULL DEFAULT false,
  is_blocked boolean NOT NULL DEFAULT false,
  exception_type text NOT NULL DEFAULT 'none' CHECK (exception_type IN ('none', 'damage', 'expired', 'unidentified_lot')),
  reference_available_qty integer NOT NULL DEFAULT 0 CHECK (reference_available_qty >= 0),
  reference_blocked_qty integer NOT NULL DEFAULT 0 CHECK (reference_blocked_qty >= 0),
  counted_available_qty integer NOT NULL DEFAULT 0 CHECK (counted_available_qty >= 0),
  counted_blocked_qty integer NOT NULL DEFAULT 0 CHECK (counted_blocked_qty >= 0),
  status text NOT NULL DEFAULT 'pending_approval' CHECK (status IN ('pending_approval', 'approved', 'rejected', 'recount_required')),
  reason text,
  counted_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  counted_at timestamptz NOT NULL DEFAULT now(),
  approved_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_inventory_counts_updated_at
  BEFORE UPDATE ON public.inventory_counts
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 12. Chaves de Idempotência
CREATE TABLE public.idempotency_keys (
  key text NOT NULL,
  action text NOT NULL,
  actor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  request_hash text NOT NULL,
  response jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (key, action, actor_id)
);

-- 13. Funções de Segurança / Contexto de Usuário
CREATE OR REPLACE FUNCTION public.current_actor_id()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
  SELECT auth.uid();
$$;

CREATE OR REPLACE FUNCTION public.is_active_user()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid() AND p.active = true
  );
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid() AND p.active = true AND p.role = 'admin'
  );
$$;

CREATE OR REPLACE FUNCTION public.user_has_location_access(p_location_id uuid)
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
    WHERE p.id = auth.uid()
      AND p.active = true
      AND ul.active = true
      AND ul.location_id = p_location_id
  );
$$;
