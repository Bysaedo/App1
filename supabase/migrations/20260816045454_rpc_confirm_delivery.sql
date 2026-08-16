-- ============================================================================
-- confirm_delivery — KitchenOps
--
-- Receives a delivery: records what actually arrived on each line, writes the
-- matching ledger transactions, and closes the order. All of it, or none of it.
--
-- WHY THIS IS AN RPC AND NOT CLIENT CODE
-- Done from the browser this is four or more round trips — update each line,
-- insert each transaction, update the order. A dropped connection midway leaves
-- stock half-credited and an order that looks open but is partly received, and
-- there is no way to tell from the data which half happened. A function body is
-- a single transaction: the delivery either lands completely or not at all.
--
-- SECURITY INVOKER so the existing RLS policies do the tenant isolation. An
-- order belonging to another organization is simply invisible, so it reports
-- "not found" without leaking that it exists.
-- ============================================================================

create function public.confirm_delivery(p_purchase_order_id uuid, p_lines jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_status         text;
  v_expected_lines integer;
  v_provided       integer;
  v_distinct       integer;
  v_matched        integer;
  v_line           record;
  v_qty            numeric;
  v_transactions   integer := 0;
  v_total          numeric := 0;
begin
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then
    raise exception 'p_lines must be a JSON array of {line_id, received_qty} objects.'
      using errcode = 'invalid_parameter_value';
  end if;

  -- Lock the order for the whole operation. Two confirmations of the same
  -- delivery serialize here; the second wakes to find the status already
  -- 'received' and is rejected below, rather than crediting the stock twice.
  select po.status
    into v_status
    from public.purchase_orders po
   where po.id = p_purchase_order_id
   for update;

  if not found then
    raise exception 'Purchase order % was not found.', p_purchase_order_id
      using errcode = 'no_data_found';
  end if;

  if v_status <> 'placed' then
    raise exception
      'Purchase order % has status ''%'' and cannot be received. Only a placed order can be received.',
      p_purchase_order_id, v_status
      using errcode = 'invalid_parameter_value';
  end if;

  -- ---------------------------------------------------------------------
  -- Every line on the order must be accounted for, exactly once.
  --
  -- The alternative — treating an omitted line as "nothing arrived" — means a
  -- UI bug that drops a line silently records zero stock received and closes
  -- the order over it. Demanding the complete set turns that into a loud error.
  -- Duplicates are rejected for the same reason: [A, A] against an order of
  -- [A, B] would otherwise pass a naive count check while B was never written.
  -- ---------------------------------------------------------------------
  select count(*)
    into v_expected_lines
    from public.purchase_order_lines l
   where l.purchase_order_id = p_purchase_order_id;

  v_provided := jsonb_array_length(p_lines);

  select count(*), count(distinct (e.value->>'line_id')::uuid)
    into v_provided, v_distinct
    from jsonb_array_elements(p_lines) as e(value);

  select count(*)
    into v_matched
    from (
      select distinct (e.value->>'line_id')::uuid as line_id
        from jsonb_array_elements(p_lines) as e(value)
    ) provided
    join public.purchase_order_lines l
      on l.id = provided.line_id
     and l.purchase_order_id = p_purchase_order_id;

  if v_provided <> v_distinct then
    raise exception 'The same line appears more than once in the delivery.'
      using errcode = 'invalid_parameter_value';
  end if;

  if v_matched <> v_expected_lines or v_distinct <> v_expected_lines then
    raise exception
      'A delivery must confirm every line on the order exactly once: the order has % line(s), % were provided, % of which belong to it.',
      v_expected_lines, v_provided, v_matched
      using errcode = 'invalid_parameter_value';
  end if;

  -- ---------------------------------------------------------------------
  -- Apply the lines, ordered by product_id.
  --
  -- Not cosmetic. The ledger's BEFORE INSERT trigger takes an exclusive lock on
  -- each product row, so two deliveries touching the same products in opposite
  -- orders would deadlock. The ledger migration flags this exact hazard for
  -- whoever wrote this function; a consistent lock order removes it.
  -- ---------------------------------------------------------------------
  for v_line in
    select l.id              as line_id,
           l.product_id      as product_id,
           l.organization_id as organization_id,
           e.value->>'received_qty' as received_raw
      from jsonb_array_elements(p_lines) as e(value)
      join public.purchase_order_lines l
        on l.id = (e.value->>'line_id')::uuid
       and l.purchase_order_id = p_purchase_order_id
     order by l.product_id
  loop
    if v_line.received_raw is null then
      raise exception 'Line % is missing received_qty. Send 0 to record that nothing arrived.',
        v_line.line_id
        using errcode = 'invalid_parameter_value';
    end if;

    v_qty := v_line.received_raw::numeric;

    if v_qty < 0 then
      raise exception
        'Received quantity for line % is negative (%). A delivery cannot remove stock; record an adjustment instead.',
        v_line.line_id, v_qty
        using errcode = 'invalid_parameter_value';
    end if;

    -- Over-delivery is allowed: suppliers do send more than was ordered, and
    -- refusing to record it would leave the ledger disagreeing with the shelf.
    update public.purchase_order_lines
       set received_qty = v_qty
     where id = v_line.line_id;

    -- Zero is a legitimate short-shipment outcome. It is recorded on the line,
    -- but writes no ledger row — a zero-quantity transaction changes no stock
    -- and only adds noise to an audit trail that exists to be read.
    if v_qty > 0 then
      insert into public.inventory_transactions
        (organization_id, product_id, type, quantity, source)
      values
        (v_line.organization_id, v_line.product_id, 'received', v_qty,
         'purchase_order:' || p_purchase_order_id::text);

      v_transactions := v_transactions + 1;
      v_total := v_total + v_qty;
    end if;
  end loop;

  update public.purchase_orders
     set status = 'received'
   where id = p_purchase_order_id;

  return jsonb_build_object(
    'purchase_order_id', p_purchase_order_id,
    'lines_confirmed', v_expected_lines,
    'transactions_written', v_transactions,
    'total_received', v_total
  );
end;
$$;

comment on function public.confirm_delivery(uuid, jsonb) is
  'Receives a placed purchase order: records received quantities, writes received ledger rows, and closes the order — atomically. Requires every line exactly once.';
