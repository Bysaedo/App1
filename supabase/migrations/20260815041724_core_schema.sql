-- ============================================================================
-- Core schema — KitchenOps
--
-- Multi-tenant inventory schema. Every business table carries organization_id
-- so Row-Level Security can scope every row to exactly one organization.
--
-- TENANT INTEGRITY NOTE (the non-obvious part of this file):
-- Foreign keys between business tables are COMPOSITE — they include
-- organization_id, e.g.
--     FOREIGN KEY (product_id, organization_id)
--         REFERENCES products (id, organization_id)
-- rather than the simpler `REFERENCES products (id)`.
--
-- Why: RLS only checks the row you are writing. With a single-column FK,
-- org A could insert an inventory_transaction carrying its OWN organization_id
-- but a product_id belonging to org B. The RLS WITH CHECK would pass (the org
-- matches the writer's), and the stock trigger would then mutate org B's
-- product. The composite FK makes that pairing non-existent at the database
-- level, so the hole cannot be reached from any client, policy, or RPC.
--
-- Each composite FK needs a UNIQUE (id, organization_id) on its target table.
-- Those uniques are redundant with the primary key, but Postgres requires a
-- matching unique constraint to point a composite FK at.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- organizations — the paying account. One org = one venue's inventory.
-- ----------------------------------------------------------------------------
create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  created_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- memberships — links a Supabase auth user to an organization.
--
-- Deliberately NOT a public.users table: Supabase already owns auth.users, and
-- duplicating it invites the two copies to drift. A join table is also already
-- the right shape for Phase 1.5 multi-user without a rewrite.
-- No `role` column yet — roles are explicitly deferred.
-- ----------------------------------------------------------------------------
create table public.memberships (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (user_id, organization_id)
);

create index memberships_user_id_idx on public.memberships (user_id);
create index memberships_organization_id_idx on public.memberships (organization_id);

-- ----------------------------------------------------------------------------
-- suppliers — vendor-agnostic: just names the user types in.
-- ----------------------------------------------------------------------------
create table public.suppliers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (length(trim(name)) > 0),
  contact text,
  -- Nullable: a CHECK passes when the value is NULL, so "not recorded yet" is allowed.
  order_method text check (order_method in ('phone', 'email', 'rep')),
  created_at timestamptz not null default now(),
  unique (id, organization_id) -- composite FK target
);

create index suppliers_organization_id_idx on public.suppliers (organization_id);

-- ----------------------------------------------------------------------------
-- categories — Drinks / Food / Dry storage, with optional sub-groups.
--
-- parent_id supports the "with sub-groups" nesting described in the data model.
-- Self-referencing composite FK keeps a sub-group inside its parent's org.
-- ----------------------------------------------------------------------------
create table public.categories (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  parent_id uuid,
  name text not null check (length(trim(name)) > 0),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  unique (id, organization_id), -- composite FK target
  constraint categories_parent_fkey foreign key (parent_id, organization_id)
    references public.categories (id, organization_id) on delete restrict,
  constraint categories_no_self_parent check (parent_id is null or parent_id <> id)
);

create index categories_organization_id_idx on public.categories (organization_id);
create index categories_parent_id_idx on public.categories (parent_id);

-- ----------------------------------------------------------------------------
-- products — only what the venue actually stocks.
--
-- Unit fields are intentionally loose: stock_unit + optional pack_size for
-- everything, bottle_size_ml + pour_size_oz for liquor only. The data model is
-- expected to be refined once the pilot's spreadsheet is organized, so these
-- are plain nullable numerics rather than a rigid unit-conversion system.
--
-- Quantities are `numeric`, never integer — half a bottle is a real quantity.
-- ----------------------------------------------------------------------------
create table public.products (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  category_id uuid,
  supplier_id uuid,
  name text not null check (length(trim(name)) > 0),

  stock_unit text not null
    check (stock_unit in ('each', 'bottle', 'can', 'bag', 'box', 'case', 'tub', 'loaf')),
  pack_size numeric check (pack_size is null or pack_size > 0),
  bottle_size_ml numeric check (bottle_size_ml is null or bottle_size_ml > 0),
  pour_size_oz numeric check (pour_size_oz is null or pour_size_oz > 0),

  par_min numeric check (par_min is null or par_min >= 0),
  par_max numeric check (par_max is null or par_max >= 0),
  constraint products_par_range check (
    par_min is null or par_max is null or par_max >= par_min
  ),

  -- CACHE ONLY. The ledger in inventory_transactions is the source of truth;
  -- this column is maintained by a trigger (see the ledger migration) and is
  -- protected against direct writes. Never set this by hand.
  current_stock numeric not null default 0,

  created_at timestamptz not null default now(),

  unique (id, organization_id), -- composite FK target

  -- restrict, not cascade: deleting a category or supplier that is still in use
  -- should fail loudly rather than silently detach products.
  constraint products_category_fkey foreign key (category_id, organization_id)
    references public.categories (id, organization_id) on delete restrict,
  constraint products_supplier_fkey foreign key (supplier_id, organization_id)
    references public.suppliers (id, organization_id) on delete restrict
);

create index products_organization_id_idx on public.products (organization_id);
create index products_category_id_idx on public.products (category_id);
create index products_supplier_id_idx on public.products (supplier_id);

-- ----------------------------------------------------------------------------
-- inventory_transactions — THE LEDGER. Append-only source of truth for stock.
--
-- Current stock is SUM(quantity) over a product's rows here. Nothing else is
-- authoritative. Corrections are written as new compensating rows (type
-- 'adjusted'), never by editing history — enforced in the ledger migration.
--
-- `quantity` is signed: received is positive, used is negative, adjusted and
-- counted go either way. No sign-per-type constraint, because reconciliation
-- deltas legitimately run both directions.
--
-- No user_id column — "who did what" attribution is Phase 1.5, deferred.
-- No 'sold' type — POS integration is Phase 2, deferred.
-- ----------------------------------------------------------------------------
create table public.inventory_transactions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  product_id uuid not null,
  type text not null check (type in ('received', 'used', 'adjusted', 'counted')),
  quantity numeric not null,
  occurred_at timestamptz not null default now(),
  source text,
  created_at timestamptz not null default now(),

  -- restrict: a product with ledger history cannot be deleted. The audit trail
  -- outranks convenience; retire products with a flag later if needed.
  constraint inventory_transactions_product_fkey foreign key (product_id, organization_id)
    references public.products (id, organization_id) on delete restrict
);

create index inventory_transactions_organization_id_idx
  on public.inventory_transactions (organization_id);
-- Drives the stock recompute in the ledger trigger; the hottest index here.
create index inventory_transactions_product_id_idx
  on public.inventory_transactions (product_id);
create index inventory_transactions_product_occurred_idx
  on public.inventory_transactions (product_id, occurred_at desc);

-- ----------------------------------------------------------------------------
-- purchase_orders — one order, one supplier. The app suggests; the user places.
-- ----------------------------------------------------------------------------
create table public.purchase_orders (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  supplier_id uuid not null,
  status text not null default 'suggested'
    check (status in ('suggested', 'placed', 'received')),
  created_at timestamptz not null default now(),

  unique (id, organization_id), -- composite FK target

  constraint purchase_orders_supplier_fkey foreign key (supplier_id, organization_id)
    references public.suppliers (id, organization_id) on delete restrict
);

create index purchase_orders_organization_id_idx on public.purchase_orders (organization_id);
create index purchase_orders_supplier_id_idx on public.purchase_orders (supplier_id);
create index purchase_orders_status_idx on public.purchase_orders (organization_id, status);

-- ----------------------------------------------------------------------------
-- purchase_order_lines — the items on an order.
--
-- Carries organization_id (a small denormalization) so it gets the same simple,
-- fast RLS policy as every other table instead of a per-row join to its parent.
-- The composite FK to purchase_orders keeps the two organization_ids in lockstep.
--
-- Three quantities, deliberately separate: what we suggested, what was actually
-- ordered (user-editable), and what physically arrived (short shipments are real).
-- ----------------------------------------------------------------------------
create table public.purchase_order_lines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  purchase_order_id uuid not null,
  product_id uuid not null,
  suggested_qty numeric check (suggested_qty is null or suggested_qty >= 0),
  ordered_qty numeric check (ordered_qty is null or ordered_qty >= 0),
  received_qty numeric check (received_qty is null or received_qty >= 0),
  created_at timestamptz not null default now(),

  -- cascade: deleting an order removes its lines, which have no meaning alone.
  constraint purchase_order_lines_order_fkey foreign key (purchase_order_id, organization_id)
    references public.purchase_orders (id, organization_id) on delete cascade,
  constraint purchase_order_lines_product_fkey foreign key (product_id, organization_id)
    references public.products (id, organization_id) on delete restrict,

  -- One line per product per order; edit the quantity instead of adding a row.
  unique (purchase_order_id, product_id)
);

create index purchase_order_lines_organization_id_idx
  on public.purchase_order_lines (organization_id);
create index purchase_order_lines_purchase_order_id_idx
  on public.purchase_order_lines (purchase_order_id);
create index purchase_order_lines_product_id_idx on public.purchase_order_lines (product_id);

-- ----------------------------------------------------------------------------
-- counts — the weekly physical count.
--
-- Stores what was physically counted, as observed. Turning a count into a
-- reconciling ledger transaction is business logic and lands with the counting
-- feature, not here.
-- ----------------------------------------------------------------------------
create table public.counts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  product_id uuid not null,
  counted_qty numeric not null check (counted_qty >= 0),
  counted_at timestamptz not null default now(),
  created_at timestamptz not null default now(),

  constraint counts_product_fkey foreign key (product_id, organization_id)
    references public.products (id, organization_id) on delete restrict
);

create index counts_organization_id_idx on public.counts (organization_id);
create index counts_product_id_idx on public.counts (product_id);
create index counts_product_counted_at_idx on public.counts (product_id, counted_at desc);
