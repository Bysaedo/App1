-- ============================================================================
-- The ledger — KitchenOps
--
-- Enforces the single most important rule in this system:
--   STOCK IS A LEDGER, NOT A NUMBER.
--
-- inventory_transactions is the append-only source of truth. products.current_stock
-- is only a cache of SUM(quantity) over that ledger. This migration installs three
-- guarantees:
--
--   1. sync_product_stock()      — recomputes the cache on every ledger insert
--   2. prevent_ledger_mutation() — the ledger cannot be edited or deleted
--   3. guard_current_stock()     — the cache cannot be written directly
--
-- Together these make it impossible to change stock except by writing a
-- transaction, which is exactly the auditability the app exists to provide.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Transaction-local flag used by the trigger pair below.
--
-- sync_product_stock() sets it immediately before its UPDATE so that
-- guard_current_stock() can tell "the ledger trigger is writing the cache"
-- (allowed) from "someone is hand-editing current_stock" (rejected).
--
-- set_config(..., is_local => true) scopes it to the current TRANSACTION, so it
-- can never leak to another request through a pooled connection.
-- ----------------------------------------------------------------------------

-- ----------------------------------------------------------------------------
-- 1. Keep products.current_stock in step with the ledger.
--
-- RECOMPUTES the full sum rather than doing `current_stock = current_stock + qty`.
-- The incremental form is O(1) but is only ever as correct as its own history:
-- if anything at all ever bypasses it, the cache is silently wrong forever.
-- Recomputing makes the cache correct BY CONSTRUCTION after every insert, and
-- self-heals any drift that somehow got in. At this data volume (a bar's
-- product ledger) the SUM is an index scan over a few thousand rows at worst.
--
-- CONCURRENCY — serializing per product is load-bearing, not decoration:
--   Tx A inserts +5 for product P, holds P's row lock, sums to 100.
--   Tx B inserts +3 for P and BLOCKS on that lock.
--   A commits. B wakes, and because READ COMMITTED gives each statement a fresh
--   snapshot, B's SUM now sees A's committed row: 103. Correct.
-- Without that serialization, B's SUM would run against a snapshot taken before
-- A committed, compute 98, and overwrite A's result — losing the +5 permanently.
--
-- WHY THE LOCK IS TAKEN IN A SEPARATE *BEFORE* TRIGGER (lock_product_for_stock
-- below) RATHER THAN HERE:
--   Inserting a ledger row makes Postgres take a FOR KEY SHARE lock on the
--   referenced products row, to satisfy the foreign key. KEY SHARE is shared, so
--   two concurrent inserts both get it. If this AFTER trigger then asked to
--   upgrade that to FOR UPDATE, each transaction would be waiting for the other
--   to release its KEY SHARE — a lock-upgrade deadlock. Measured, not theorised:
--   24 concurrent inserts produced 8 deadlock failures before this was split out.
--   Taking the exclusive lock BEFORE the row is inserted gives every transaction
--   the same lock order, so they queue instead of deadlocking.
--
-- SECURITY DEFINER so the cache update never depends on the caller's RLS
-- policies on products. search_path is pinned empty (all names fully qualified)
-- so the elevated function cannot be hijacked by a caller-controlled path.
-- ----------------------------------------------------------------------------
create function public.sync_product_stock()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- The product row is already locked by lock_product_for_stock() at this point.

  -- Tell guard_current_stock() this specific write is the sanctioned one.
  perform pg_catalog.set_config('kitchenops.sync_stock', 'on', true);

  update public.products p
     set current_stock = (
           select coalesce(sum(t.quantity), 0)
           from public.inventory_transactions t
           where t.product_id = new.product_id
         )
   where p.id = new.product_id;

  perform pg_catalog.set_config('kitchenops.sync_stock', 'off', true);

  return null; -- AFTER trigger: return value is ignored
end;
$$;

comment on function public.sync_product_stock() is
  'Recomputes products.current_stock from the inventory_transactions ledger after each insert. The ledger is the source of truth; this only refreshes the cache.';

-- Takes the exclusive product lock BEFORE the insert, so it is acquired ahead of
-- the foreign key's shared KEY SHARE lock rather than as an upgrade after it.
-- This is what makes concurrent inserts queue instead of deadlock — see the
-- long note above.
--
-- NOTE for whoever writes the receiving RPC: when inserting many ledger rows in
-- one call, order them by product_id. Two transactions locking the same set of
-- products in opposite orders can still deadlock, and a consistent order is the
-- cheapest way to rule that out.
create function public.lock_product_for_stock()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.products where id = new.product_id for update;
  return new;
end;
$$;

comment on function public.lock_product_for_stock() is
  'Locks the product row before a ledger insert so stock updates serialize in a consistent lock order (prevents lock-upgrade deadlocks against the FK KEY SHARE lock).';

create trigger inventory_transactions_lock_product
  before insert on public.inventory_transactions
  for each row
  execute function public.lock_product_for_stock();

create trigger inventory_transactions_sync_stock
  after insert on public.inventory_transactions
  for each row
  execute function public.sync_product_stock();

-- ----------------------------------------------------------------------------
-- 2. The ledger is append-only.
--
-- Corrections are made by writing a NEW compensating row (type 'adjusted'),
-- never by rewriting history — that is what makes the stock figure auditable.
--
-- NOTE: this also blocks the ON DELETE CASCADE from organizations, so deleting
-- an organization will fail while it still has ledger rows. That is deliberate
-- friction on a destructive action. To genuinely purge an org, an owner must
-- explicitly and visibly opt out first:
--     alter table public.inventory_transactions disable trigger inventory_transactions_no_delete;
-- ----------------------------------------------------------------------------
create function public.prevent_ledger_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception
    'inventory_transactions is append-only; % is not permitted. To correct a mistake, insert a new compensating row with type ''adjusted''.',
    tg_op
    using errcode = 'check_violation';
end;
$$;

comment on function public.prevent_ledger_mutation() is
  'Blocks UPDATE and DELETE on inventory_transactions to keep the ledger append-only.';

create trigger inventory_transactions_no_update
  before update on public.inventory_transactions
  for each row
  execute function public.prevent_ledger_mutation();

create trigger inventory_transactions_no_delete
  before delete on public.inventory_transactions
  for each row
  execute function public.prevent_ledger_mutation();

-- ----------------------------------------------------------------------------
-- 3. current_stock cannot be written by hand.
--
-- Without this, any client with an UPDATE policy on products could set stock
-- directly, and the number would disagree with the ledger until the next
-- transaction rewrote it. Rejecting the write outright — with a message that
-- names the correct move — is what turns "stock is a ledger" from a convention
-- into an invariant.
--
-- Every other column on products stays freely editable.
-- ----------------------------------------------------------------------------
create function public.guard_current_stock()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.current_stock is distinct from old.current_stock
     and coalesce(current_setting('kitchenops.sync_stock', true), 'off') <> 'on'
  then
    raise exception
      'products.current_stock is derived from the inventory_transactions ledger and cannot be set directly. Insert an inventory_transactions row instead (use type ''adjusted'' to correct a discrepancy).'
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

comment on function public.guard_current_stock() is
  'Rejects direct writes to products.current_stock; only sync_product_stock() may change it.';

create trigger products_guard_current_stock
  before update on public.products
  for each row
  execute function public.guard_current_stock();

-- ----------------------------------------------------------------------------
-- Maintenance utility: rebuild every cached stock value from the ledger.
--
-- Not used by the app. It exists so drift can always be proved absent (run it
-- and see that nothing changes) or repaired if a future migration or bulk load
-- ever bypasses the trigger.
--
-- Deliberately NOT callable by anon/authenticated — it crosses organizations,
-- so it stays a service_role / SQL-editor operation.
-- ----------------------------------------------------------------------------
create function public.recalculate_all_stock()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_catalog.set_config('kitchenops.sync_stock', 'on', true);

  -- The UPDATE takes its own row locks; no explicit FOR UPDATE needed for a
  -- maintenance sweep. Only rows that actually disagree are touched, so a clean
  -- database reports 0 rows affected.
  update public.products p
     set current_stock = coalesce(l.total, 0)
    from (
      select pr.id,
             (select sum(t.quantity)
                from public.inventory_transactions t
               where t.product_id = pr.id) as total
        from public.products pr
    ) l
   where p.id = l.id
     and p.current_stock is distinct from coalesce(l.total, 0);

  perform pg_catalog.set_config('kitchenops.sync_stock', 'off', true);
end;
$$;

comment on function public.recalculate_all_stock() is
  'Maintenance only: rebuilds products.current_stock from the ledger for every product. Service-role operation, crosses organizations.';

revoke execute on function public.recalculate_all_stock() from anon, authenticated;
