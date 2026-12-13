-- ============================================================================
-- Function EXECUTE grants — KitchenOps
--
-- THE BUG THIS FIXES
--   The ledger migration ran
--       revoke execute on function public.recalculate_all_stock() from anon, authenticated;
--   intending that only the service role could call it. It had no effect.
--   Postgres grants EXECUTE on every new function to PUBLIC, the role every
--   other role belongs to, and anon and authenticated inherit through it. So
--   anyone holding the publishable key, signed in or not, could call a
--   SECURITY DEFINER function that sweeps every organization's products and
--   ledger. It returns nothing and only rewrites a cache the triggers already
--   keep correct, so no data leaked; but it was a cross-organization operation
--   open to the world. Found by tests/db/guest-isolation.test.ts.
--
--   The same default (plus Supabase's own default privileges) left every
--   function here executable by anon. None of them should be.
--
-- THE RULE FROM HERE
--   A signed-out visitor can call no function in this schema.
--   authenticated keeps exactly what signed-in users need:
--     - user_organization_ids(): every RLS policy calls it, as the querying
--       user. All policies are `to authenticated`, so anon never evaluates one.
--     - the three RPCs the app calls. They are SECURITY INVOKER, so RLS
--       decides what each call can touch.
--   service_role and postgres are untouched everywhere.
--
--   Trigger functions are revoked from PUBLIC and anon too. That cannot break
--   a trigger: Postgres checks EXECUTE when a trigger is created, not each time
--   it fires.
--
--   tests/db/function-grants.test.ts proves a signed-out client can run none
--   of the functions the API serves, and that a signed-in user can still run
--   the ones the app needs. It reads the function list from the live API, so a
--   new function that slips back to the default fails it.
-- ============================================================================

-- RPCs the app calls: signed-in users only.
revoke execute on function public.apply_count(uuid, jsonb, timestamptz) from public, anon;
revoke execute on function public.confirm_delivery(uuid, jsonb) from public, anon;
revoke execute on function public.generate_suggested_order(uuid) from public, anon;

grant execute on function public.apply_count(uuid, jsonb, timestamptz) to authenticated;
grant execute on function public.confirm_delivery(uuid, jsonb) to authenticated;
grant execute on function public.generate_suggested_order(uuid) to authenticated;

-- Used by every RLS policy, all of which are `to authenticated`.
revoke execute on function public.user_organization_ids() from public, anon;
grant execute on function public.user_organization_ids() to authenticated;

-- Maintenance only: service role and the SQL editor. The line the ledger
-- migration was missing.
revoke execute on function public.recalculate_all_stock() from public, anon, authenticated;

-- Trigger functions: never called directly by anyone.
revoke execute on function public.guard_current_stock() from public, anon;
revoke execute on function public.lock_product_for_stock() from public, anon;
revoke execute on function public.prevent_ledger_mutation() from public, anon;
revoke execute on function public.sync_product_stock() from public, anon;

-- ----------------------------------------------------------------------------
-- New functions start closed to signed-out callers.
--
-- Migrations run as postgres, which owns every function here. Two defaults
-- would otherwise hand each new function to the world again:
--   - Supabase's default privileges for postgres in schema public grant
--     EXECUTE to anon (and authenticated, and service_role).
--   - Postgres's built-in default grants EXECUTE to PUBLIC. That one is not
--     per-schema, so it can only be revoked for the role as a whole: it
--     applies to functions postgres creates in any schema from now on.
--
-- authenticated keeps its default, so a new RPC still works for signed-in
-- users without an extra grant. Functions created by other roles (Supabase's
-- own, as supabase_admin) are not covered; tests/db/function-grants.test.ts is
-- the backstop for anything this misses.
-- ----------------------------------------------------------------------------
alter default privileges for role postgres in schema public
  revoke execute on functions from anon;

alter default privileges for role postgres
  revoke execute on functions from public;
