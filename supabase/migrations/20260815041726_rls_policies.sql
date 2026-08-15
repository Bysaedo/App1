-- ============================================================================
-- Row-Level Security — KitchenOps
--
-- This is the primary data protection in the system. The anon/publishable key
-- ships to every browser, so key secrecy protects nothing; these policies are
-- what actually stop one organization reading another's data. Every rule below
-- is enforced by Postgres itself, on every query, no matter what the client asks.
--
-- MODEL
--   Enabling RLS on a table denies everything by default. Access exists only
--   where a policy grants it. So the safe failure mode is "locked out", never
--   "leaked" — a table we forget to write policies for returns zero rows rather
--   than everyone's rows.
--
--   Every policy is scoped `to authenticated`. The `anon` role gets no policies
--   at all, so a signed-out visitor can read nothing, even holding a valid key.
--
--   Each business table carries organization_id, so every policy is the same
--   shape: "the row's organization must be one of mine". Uniform rules are
--   rules you can actually audit.
--
-- WHY UPDATE POLICIES CARRY BOTH `using` AND `with check`
--   `using` decides which existing rows you may target; `with check` decides
--   what the row is allowed to look like afterwards. With `using` alone, a user
--   could take one of their own rows and rewrite its organization_id — pushing
--   their data into another tenant. Both halves are required to close that.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Which organizations does the current user belong to?
--
-- SECURITY DEFINER is essential, not incidental: this function reads
-- memberships, and memberships itself has RLS. Running as the invoker, the
-- membership policy would be evaluated to decide the membership policy —
-- infinite recursion. Running as the owner bypasses RLS on that one lookup and
-- breaks the cycle.
--
-- Returns SETOF, not a single uuid: memberships permits a user to belong to
-- more than one organization, and a scalar `LIMIT 1` version would silently
-- pick one and hide the rest. SETOF stays correct for one org or many.
--
-- STABLE lets the planner evaluate it once per statement instead of per row.
-- search_path is pinned empty so an elevated function can't be redirected to a
-- caller-controlled table of the same name.
-- ----------------------------------------------------------------------------
create function public.user_organization_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.organization_id
  from public.memberships m
  where m.user_id = (select auth.uid())
$$;

comment on function public.user_organization_ids() is
  'Organizations the current user belongs to. SECURITY DEFINER to avoid RLS recursion on memberships; used by every tenant policy.';

-- ----------------------------------------------------------------------------
-- Turn RLS on everywhere, before writing a single policy.
-- ----------------------------------------------------------------------------
alter table public.organizations enable row level security;
alter table public.memberships enable row level security;
alter table public.suppliers enable row level security;
alter table public.categories enable row level security;
alter table public.products enable row level security;
alter table public.inventory_transactions enable row level security;
alter table public.purchase_orders enable row level security;
alter table public.purchase_order_lines enable row level security;
alter table public.counts enable row level security;

-- ----------------------------------------------------------------------------
-- organizations — read-only for members.
--
-- No insert/update/delete policies in v1: creating an organization is an
-- onboarding concern that belongs with auth (deferred), and it has to run
-- elevated anyway since a user has no membership until the org exists. Seed the
-- pilot org from the dashboard for now.
-- ----------------------------------------------------------------------------
create policy "Members can view their organization"
  on public.organizations for select to authenticated
  using (id in (select public.user_organization_ids()));

-- ----------------------------------------------------------------------------
-- memberships — a user sees only their own membership rows.
--
-- Read-only for the same reason as organizations: granting membership is an
-- invitation flow, which is Phase 1.5.
-- ----------------------------------------------------------------------------
create policy "Users can view their own memberships"
  on public.memberships for select to authenticated
  using (user_id = (select auth.uid()));

-- ----------------------------------------------------------------------------
-- suppliers
-- ----------------------------------------------------------------------------
create policy "Members can view their organization's suppliers"
  on public.suppliers for select to authenticated
  using (organization_id in (select public.user_organization_ids()));

create policy "Members can create suppliers in their organization"
  on public.suppliers for insert to authenticated
  with check (organization_id in (select public.user_organization_ids()));

create policy "Members can update their organization's suppliers"
  on public.suppliers for update to authenticated
  using (organization_id in (select public.user_organization_ids()))
  with check (organization_id in (select public.user_organization_ids()));

create policy "Members can delete their organization's suppliers"
  on public.suppliers for delete to authenticated
  using (organization_id in (select public.user_organization_ids()));

-- ----------------------------------------------------------------------------
-- categories
-- ----------------------------------------------------------------------------
create policy "Members can view their organization's categories"
  on public.categories for select to authenticated
  using (organization_id in (select public.user_organization_ids()));

create policy "Members can create categories in their organization"
  on public.categories for insert to authenticated
  with check (organization_id in (select public.user_organization_ids()));

create policy "Members can update their organization's categories"
  on public.categories for update to authenticated
  using (organization_id in (select public.user_organization_ids()))
  with check (organization_id in (select public.user_organization_ids()));

create policy "Members can delete their organization's categories"
  on public.categories for delete to authenticated
  using (organization_id in (select public.user_organization_ids()));

-- ----------------------------------------------------------------------------
-- products
--
-- UPDATE is permitted here, but products.current_stock is separately protected
-- by guard_current_stock() in the ledger migration — RLS says which rows you
-- may edit, the trigger says stock isn't one of the things you may edit.
-- ----------------------------------------------------------------------------
create policy "Members can view their organization's products"
  on public.products for select to authenticated
  using (organization_id in (select public.user_organization_ids()));

create policy "Members can create products in their organization"
  on public.products for insert to authenticated
  with check (organization_id in (select public.user_organization_ids()));

create policy "Members can update their organization's products"
  on public.products for update to authenticated
  using (organization_id in (select public.user_organization_ids()))
  with check (organization_id in (select public.user_organization_ids()));

create policy "Members can delete their organization's products"
  on public.products for delete to authenticated
  using (organization_id in (select public.user_organization_ids()));

-- ----------------------------------------------------------------------------
-- inventory_transactions — SELECT and INSERT only.
--
-- The absence of UPDATE and DELETE policies is the point: with RLS on, no
-- policy means no access, so the ledger is append-only at the policy layer as
-- well as at the trigger layer. Two independent mechanisms, because this is the
-- table whose integrity the whole product depends on.
-- ----------------------------------------------------------------------------
create policy "Members can view their organization's inventory transactions"
  on public.inventory_transactions for select to authenticated
  using (organization_id in (select public.user_organization_ids()));

create policy "Members can record inventory transactions in their organization"
  on public.inventory_transactions for insert to authenticated
  with check (organization_id in (select public.user_organization_ids()));

-- ----------------------------------------------------------------------------
-- purchase_orders
-- ----------------------------------------------------------------------------
create policy "Members can view their organization's purchase orders"
  on public.purchase_orders for select to authenticated
  using (organization_id in (select public.user_organization_ids()));

create policy "Members can create purchase orders in their organization"
  on public.purchase_orders for insert to authenticated
  with check (organization_id in (select public.user_organization_ids()));

create policy "Members can update their organization's purchase orders"
  on public.purchase_orders for update to authenticated
  using (organization_id in (select public.user_organization_ids()))
  with check (organization_id in (select public.user_organization_ids()));

create policy "Members can delete their organization's purchase orders"
  on public.purchase_orders for delete to authenticated
  using (organization_id in (select public.user_organization_ids()));

-- ----------------------------------------------------------------------------
-- purchase_order_lines
-- ----------------------------------------------------------------------------
create policy "Members can view their organization's purchase order lines"
  on public.purchase_order_lines for select to authenticated
  using (organization_id in (select public.user_organization_ids()));

create policy "Members can create purchase order lines in their organization"
  on public.purchase_order_lines for insert to authenticated
  with check (organization_id in (select public.user_organization_ids()));

create policy "Members can update their organization's purchase order lines"
  on public.purchase_order_lines for update to authenticated
  using (organization_id in (select public.user_organization_ids()))
  with check (organization_id in (select public.user_organization_ids()));

create policy "Members can delete their organization's purchase order lines"
  on public.purchase_order_lines for delete to authenticated
  using (organization_id in (select public.user_organization_ids()));

-- ----------------------------------------------------------------------------
-- counts — raw physical observations, editable while being taken.
-- ----------------------------------------------------------------------------
create policy "Members can view their organization's counts"
  on public.counts for select to authenticated
  using (organization_id in (select public.user_organization_ids()));

create policy "Members can record counts in their organization"
  on public.counts for insert to authenticated
  with check (organization_id in (select public.user_organization_ids()));

create policy "Members can update their organization's counts"
  on public.counts for update to authenticated
  using (organization_id in (select public.user_organization_ids()))
  with check (organization_id in (select public.user_organization_ids()));

create policy "Members can delete their organization's counts"
  on public.counts for delete to authenticated
  using (organization_id in (select public.user_organization_ids()));
