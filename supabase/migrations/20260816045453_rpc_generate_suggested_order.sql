-- ============================================================================
-- generate_suggested_order — KitchenOps
--
-- Finds every product at or below its reorder point and works out how much
-- would bring it back to par_max, ordered so the caller can group by supplier.
--
-- IT SUGGESTS. IT DOES NOT CREATE ANYTHING.
-- CLAUDE.md's second tenet is "suggest, don't automate": the app proposes an
-- order, the user places it. That is enforced structurally here rather than by
-- convention — the function is declared STABLE, and PostgreSQL refuses to let a
-- STABLE function execute INSERT, UPDATE or DELETE. Turning this into something
-- that writes a purchase order would require editing that keyword, which is a
-- deliberate act rather than an accident.
--
-- SECURITY INVOKER, not DEFINER. These RPCs act only on the caller's own data,
-- so running as the caller lets the existing RLS policies do the tenant
-- isolation. A DEFINER function would bypass RLS and have to re-implement that
-- check by hand, which is strictly more code and strictly more ways to be wrong.
-- search_path is still pinned and every name fully qualified.
-- ============================================================================

create function public.generate_suggested_order(p_organization_id uuid)
returns table (
  supplier_id uuid,
  supplier_name text,
  product_id uuid,
  product_name text,
  stock_unit text,
  current_stock numeric,
  par_min numeric,
  par_max numeric,
  suggested_qty numeric
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    s.id       as supplier_id,
    s.name     as supplier_name,
    p.id       as product_id,
    p.name     as product_name,
    p.stock_unit,
    p.current_stock,
    p.par_min,
    p.par_max,
    p.par_max - p.current_stock as suggested_qty
  from public.products p
  -- LEFT so products with no supplier still surface. They still need ordering;
  -- the user simply hasn't said who from yet, and hiding them would quietly
  -- drop items from the order.
  left join public.suppliers s
    on s.id = p.supplier_id
   and s.organization_id = p.organization_id
  where p.organization_id = p_organization_id
    -- Both par values are required. Without par_min there is no reorder point,
    -- and without par_max there is no target to order up to. A half-configured
    -- product is skipped rather than guessed at.
    and p.par_min is not null
    and p.par_max is not null
    -- At OR below: par_min is the level at which you reorder, not the level you
    -- may drop beneath before reordering.
    and p.current_stock <= p.par_min
    -- Excludes the case where a product sits exactly at a par_max equal to its
    -- par_min: due, but already at target, so there is nothing to order.
    and p.par_max - p.current_stock > 0
  -- Grouping happens in the caller; this just guarantees supplier rows arrive
  -- together and in a stable order. Unassigned products sort last.
  order by s.name nulls last, p.name
$$;

comment on function public.generate_suggested_order(uuid) is
  'Products at or below par_min with the quantity needed to reach par_max, ordered by supplier. Read-only by construction (STABLE): suggests an order, never creates one.';
