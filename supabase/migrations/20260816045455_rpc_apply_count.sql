-- ============================================================================
-- apply_count — KitchenOps
--
-- Reconciles a weekly physical count: records what was on the shelf, and writes
-- the ledger transactions that bring recorded stock in line with it.
--
-- THE DELTA IS THE POINT. The count itself is an observation, stored in
-- `counts`. What changes stock is a 'counted' transaction carrying the
-- DIFFERENCE between what the ledger believed and what was actually there.
-- Writing the counted quantity as the transaction would double the stock;
-- writing it into products.current_stock directly is refused outright by the
-- ledger triggers. The only honest move is a signed correction, which is also
-- what leaves an audit trail showing how far off the books had drifted.
--
-- Atomic for the same reason as confirm_delivery: a count is one act of
-- reconciliation across many products, and a half-applied count leaves the
-- venue with numbers that match neither the shelf nor the previous record.
-- ============================================================================

create function public.apply_count(
  p_organization_id uuid,
  p_counts jsonb,
  p_counted_at timestamptz default now()
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_entry       record;
  v_recorded    numeric;
  v_delta       numeric;
  v_counted     integer := 0;
  v_adjustments integer := 0;
  v_provided    integer;
  v_distinct    integer;
begin
  if p_counts is null or jsonb_typeof(p_counts) <> 'array' then
    raise exception 'p_counts must be a JSON array of {product_id, counted_qty} objects.'
      using errcode = 'invalid_parameter_value';
  end if;

  -- A product counted twice in one sheet is a data-entry error, and silently
  -- applying both would reconcile against the first delta and then again
  -- against the second.
  select count(*), count(distinct (e.value->>'product_id')::uuid)
    into v_provided, v_distinct
    from jsonb_array_elements(p_counts) as e(value);

  if v_provided <> v_distinct then
    raise exception 'The same product appears more than once in the count.'
      using errcode = 'invalid_parameter_value';
  end if;

  -- Ordered by product_id, for the same lock-ordering reason as confirm_delivery.
  for v_entry in
    select p.id              as product_id,
           p.organization_id as organization_id,
           e.value->>'counted_qty' as counted_raw
      from jsonb_array_elements(p_counts) as e(value)
      join public.products p
        on p.id = (e.value->>'product_id')::uuid
       and p.organization_id = p_organization_id
     order by p.id
  loop
    if v_entry.counted_raw is null then
      raise exception 'Product % is missing counted_qty.', v_entry.product_id
        using errcode = 'invalid_parameter_value';
    end if;

    if v_entry.counted_raw::numeric < 0 then
      raise exception 'Counted quantity for product % is negative (%). A shelf cannot hold less than nothing.',
        v_entry.product_id, v_entry.counted_raw::numeric
        using errcode = 'invalid_parameter_value';
    end if;

    -- Lock the product before reading its stock. Without this, a delivery
    -- landing between the read and the write would be counted twice: the
    -- delta was computed against a total that no longer holds.
    perform 1 from public.products where id = v_entry.product_id for update;

    -- Recomputed from the ledger rather than read from products.current_stock.
    -- The cache is provably equal to this sum — triggers maintain it and
    -- tests assert it — but this is the one operation whose entire job is to
    -- correct drift, and having it trust a cached figure to decide how much
    -- drift there is would be circular. One index scan is cheap insurance.
    select coalesce(sum(t.quantity), 0)
      into v_recorded
      from public.inventory_transactions t
     where t.product_id = v_entry.product_id;

    v_delta := v_entry.counted_raw::numeric - v_recorded;

    -- The observation is always recorded, even when it matches. "We counted and
    -- it was right" is information worth keeping.
    insert into public.counts (organization_id, product_id, counted_qty, counted_at)
    values (v_entry.organization_id, v_entry.product_id,
            v_entry.counted_raw::numeric, p_counted_at);

    v_counted := v_counted + 1;

    -- No drift, no transaction. A zero-quantity ledger row would change nothing
    -- and bury the real corrections among rows saying "nothing happened".
    if v_delta <> 0 then
      insert into public.inventory_transactions
        (organization_id, product_id, type, quantity, occurred_at, source)
      values (v_entry.organization_id, v_entry.product_id, 'counted', v_delta,
              p_counted_at, 'count');

      v_adjustments := v_adjustments + 1;
    end if;
  end loop;

  -- Reported back so a caller can tell "counted 40 products, 3 had drifted"
  -- from "counted nothing because the ids did not match anything".
  if v_counted <> v_provided then
    raise exception
      'Count referenced % product(s), but only % belong to organization %.',
      v_provided, v_counted, p_organization_id
      using errcode = 'invalid_parameter_value';
  end if;

  return jsonb_build_object(
    'organization_id', p_organization_id,
    'products_counted', v_counted,
    'adjustments_written', v_adjustments
  );
end;
$$;

comment on function public.apply_count(uuid, jsonb, timestamptz) is
  'Reconciles a physical count: records each observation and writes signed ''counted'' ledger transactions for the difference against recorded stock. Atomic.';
