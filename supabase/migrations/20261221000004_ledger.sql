-- SHELVES · Unified inventory transaction engine (stock ledger)
--
-- Rules
--  * stock_movements is append-only. No UPDATE, no DELETE, ever.
--  * stock_balances is derived; app.post_movement is the only writer and runs inside the
--    caller's database transaction with a row lock on the balance (no lost updates).
--  * Corrections are new movements that reference the movement they reverse.
--  * AI never calls this. Only human-confirmed workflows (count submit, incident post,
--    receipt post, transfer, reversal) do.

create type public.movement_type as enum (
  'opening_balance',
  'purchase_received',
  'direct_purchase_received',
  'department_transfer',
  'outlet_transfer',
  'consumption',
  'wastage',
  'breakage',
  'supplier_return',
  'count_adjustment',
  'correction'
);

create table public.stock_movements (
  id                   uuid primary key default gen_random_uuid(),
  org_id               uuid not null references public.organisations(id),
  outlet_id            uuid not null references public.outlets(id),
  department_id        uuid not null references public.departments(id),
  location_id          uuid not null references public.locations(id),
  stock_point_id       uuid not null references public.stock_points(id),
  item_id              uuid not null references public.items(id),
  movement_type        public.movement_type not null,
  qty                  numeric(18,4) not null check (qty <> 0),  -- signed, stock units
  entered_qty          numeric(18,4),                          -- what the person typed …
  entered_unit         text,                                   -- … and in which unit
  unit_cost            numeric(20,6) not null check (unit_cost >= 0),
  total_value          numeric(16,2) not null,                 -- signed
  qty_before           numeric(18,4) not null,
  qty_after            numeric(18,4) not null,
  avg_cost_after       numeric(20,6) not null,
  counterpart_location_id uuid references public.locations(id),  -- the other side of a transfer
  transfer_group_id    uuid,
  source_type          text not null check (source_type in (
                         'opening','count_session','incident','receipt','transfer','reversal','manual')),
  source_id            uuid,
  reason               text,
  approval_status      text not null default 'not_required' check (approval_status in ('not_required','approved')),
  approved_by          uuid references auth.users(id),
  reverses_movement_id uuid unique references public.stock_movements(id),  -- a movement can be reversed once
  actor_id             uuid references auth.users(id),
  idempotency_key      text not null,
  created_at           timestamptz not null default clock_timestamp(),
  unique (org_id, idempotency_key)
);
create index on public.stock_movements (stock_point_id, created_at);
create index on public.stock_movements (item_id, created_at desc);
create index on public.stock_movements (org_id, created_at desc);
create index on public.stock_movements (source_type, source_id);

create trigger movements_append_only before update or delete on public.stock_movements
  for each row execute function app.forbid_mutation();
create trigger movements_no_truncate before truncate on public.stock_movements
  for each statement execute function app.forbid_mutation();

-- ---------------------------------------------------------------------------
-- The single posting function
-- ---------------------------------------------------------------------------
create or replace function app.post_movement(
  p_stock_point    uuid,
  p_type           public.movement_type,
  p_qty            numeric,          -- signed, stock units
  p_unit_cost      numeric,          -- null → current average (or catalogue price for first receipt)
  p_source_type    text,
  p_source_id      uuid,
  p_reason         text,
  p_actor          uuid,
  p_idempotency_key text,
  p_entered_qty    numeric default null,
  p_entered_unit   text default null,
  p_approved_by    uuid default null,
  p_reverses       uuid default null,
  p_transfer_group uuid default null,
  p_counterpart    uuid default null
) returns public.stock_movements
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  sp        public.stock_points;
  bal       public.stock_balances;
  itm       public.items;
  v_cost    numeric;
  v_new_qty numeric;
  v_new_avg numeric;
  v_existing public.stock_movements;
  v_row     public.stock_movements;
begin
  if p_qty is null or p_qty = 0 then
    raise exception 'Movement quantity must be non-zero' using errcode = '22023';
  end if;
  if p_unit_cost is not null and p_unit_cost < 0 then
    raise exception 'Unit cost cannot be negative' using errcode = '22023';
  end if;

  select * into sp from public.stock_points where id = p_stock_point;
  if not found then raise exception 'Unknown stock point' using errcode = '23503'; end if;

  -- idempotency: replaying the same posting returns the original movement
  select * into v_existing from public.stock_movements
   where org_id = sp.org_id and idempotency_key = p_idempotency_key;
  if found then return v_existing; end if;

  select * into itm from public.items where id = sp.item_id;

  -- lock (or create, then lock) the balance row: serialises concurrent postings per stock point
  insert into public.stock_balances (stock_point_id, org_id) values (sp.id, sp.org_id)
  on conflict (stock_point_id) do nothing;
  select * into bal from public.stock_balances where stock_point_id = sp.id for update;

  v_new_qty := bal.qty + p_qty;

  if p_qty > 0 then
    v_cost := coalesce(p_unit_cost,
                       nullif(bal.avg_cost, 0),
                       itm.purchase_price / itm.purchase_factor,
                       0);
    if bal.qty <= 0 then
      v_new_avg := v_cost;                                 -- fresh layer
    else
      v_new_avg := (bal.qty * bal.avg_cost + p_qty * v_cost) / v_new_qty;
    end if;
  else
    v_cost := coalesce(p_unit_cost, bal.avg_cost);
    if p_unit_cost is not null and v_new_qty > 0 and p_unit_cost <> bal.avg_cost then
      -- removing stock at a specific cost (reversal of a receipt / supplier return)
      v_new_avg := greatest(0, (bal.qty * bal.avg_cost + p_qty * v_cost) / v_new_qty);
    else
      v_new_avg := bal.avg_cost;                           -- issues leave the average unchanged
    end if;
  end if;

  update public.stock_balances
     set qty = v_new_qty,
         avg_cost = round(v_new_avg, 6),
         last_movement_at = now(),
         last_counted_at = case when p_type = 'count_adjustment' then now() else last_counted_at end,
         version = version + 1
   where stock_point_id = sp.id;

  insert into public.stock_movements (
    org_id, outlet_id, department_id, location_id, stock_point_id, item_id, movement_type,
    qty, entered_qty, entered_unit, unit_cost, total_value, qty_before, qty_after, avg_cost_after,
    counterpart_location_id, transfer_group_id, source_type, source_id, reason,
    approval_status, approved_by, reverses_movement_id, actor_id, idempotency_key)
  values (
    sp.org_id, sp.outlet_id, sp.department_id, sp.location_id, sp.id, sp.item_id, p_type,
    p_qty, p_entered_qty, p_entered_unit, round(v_cost, 6), round(p_qty * v_cost, 2),
    bal.qty, v_new_qty, round(v_new_avg, 6),
    p_counterpart, p_transfer_group, p_source_type, p_source_id, p_reason,
    case when p_approved_by is null then 'not_required' else 'approved' end, p_approved_by,
    p_reverses, p_actor, p_idempotency_key)
  returning * into v_row;

  return v_row;
end $$;

revoke execute on function app.post_movement from public, authenticated;

-- ---------------------------------------------------------------------------
-- Public RPC: reverse a movement (manager action). Creates a correcting movement.
-- ---------------------------------------------------------------------------
create or replace function public.reverse_movement(p_movement_id uuid, p_reason text)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  m  public.stock_movements;
  r  public.stock_movements;
  v_orig_event uuid;
  v_item text;
begin
  select * into m from public.stock_movements where id = p_movement_id;
  if not found then raise exception 'Movement not found' using errcode = 'P0002'; end if;
  perform app.require(app.can_approve(m.department_id), 'Only a manager can reverse stock movements');
  if coalesce(trim(p_reason), '') = '' then
    raise exception 'A reason is required to reverse a movement' using errcode = '22023';
  end if;
  if m.reverses_movement_id is not null then
    raise exception 'A reversal cannot itself be reversed; post a new correction instead' using errcode = '22023';
  end if;
  if exists (select 1 from public.stock_movements where reverses_movement_id = m.id) then
    raise exception 'This movement has already been reversed' using errcode = '23505';
  end if;

  r := app.post_movement(m.stock_point_id, 'correction', -m.qty, m.unit_cost, 'reversal', m.id,
         p_reason, auth.uid(), 'reverse:' || m.id::text, -m.entered_qty, m.entered_unit,
         auth.uid(), m.id);

  select name into v_item from public.items where id = m.item_id;
  select id into v_orig_event from public.activity_events
   where movement_id = m.id order by occurred_at limit 1;

  perform app.log_activity(m.org_id, m.outlet_id, m.department_id, auth.uid(),
    'adjustment.reversed', 'adjustment',
    'Reversed ' || replace(m.movement_type::text, '_', ' ') || ' of ' || v_item,
    p_reason, 'notice', 'posted', 'movement', r.id, array[m.item_id], r.id, null,
    jsonb_build_object('reversed_movement_id', m.id, 'qty', r.qty, 'qty_before', r.qty_before,
                       'qty_after', r.qty_after, 'value', r.total_value),
    'adjustment.reversed:' || m.id, v_orig_event);
  return r.id;
end $$;

-- ---------------------------------------------------------------------------
-- Public RPC: transfer between locations (department or outlet transfer)
-- ---------------------------------------------------------------------------
create or replace function public.transfer_stock(
  p_from_stock_point uuid, p_to_location uuid, p_qty numeric, p_note text, p_client_ref uuid)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  src public.stock_points;
  dst_loc public.locations;
  dst_sp uuid;
  grp uuid := gen_random_uuid();
  out_m public.stock_movements;
  in_m  public.stock_movements;
  v_type public.movement_type;
  v_item text;
begin
  if p_qty is null or p_qty <= 0 then raise exception 'Quantity must be positive' using errcode='22023'; end if;
  select * into src from public.stock_points where id = p_from_stock_point;
  select * into dst_loc from public.locations where id = p_to_location;
  if src.id is null or dst_loc.id is null or src.org_id <> dst_loc.org_id then
    raise exception 'Invalid transfer' using errcode = '22023';
  end if;
  if src.location_id = dst_loc.id then raise exception 'Source and destination are the same' using errcode='22023'; end if;
  perform app.require(app.can_operate(src.department_id) and app.can_operate(dst_loc.department_id),
    'You need access to both departments to transfer stock');

  v_type := case when src.outlet_id = dst_loc.outlet_id then 'department_transfer' else 'outlet_transfer' end;

  insert into public.stock_points (org_id, item_id, location_id)
  values (src.org_id, src.item_id, dst_loc.id)
  on conflict (item_id, location_id) do update set is_active = true
  returning id into dst_sp;

  out_m := app.post_movement(src.id, v_type, -p_qty, null, 'transfer', grp, p_note, auth.uid(),
             'transfer-out:' || p_client_ref, p_qty, null, null, null, grp, dst_loc.id);
  -- inbound side carries the outbound cost so value moves with the goods
  in_m  := app.post_movement(dst_sp, v_type, p_qty, out_m.unit_cost, 'transfer', grp, p_note, auth.uid(),
             'transfer-in:' || p_client_ref, p_qty, null, null, null, grp, src.location_id);

  select name into v_item from public.items where id = src.item_id;
  perform app.log_activity(src.org_id, src.outlet_id, src.department_id, auth.uid(),
    'transfer.posted', 'transfer', 'Transferred ' || p_qty || ' × ' || v_item,
    p_note, 'info', 'posted', 'transfer', grp, array[src.item_id], out_m.id, null,
    jsonb_build_object('to_location_id', dst_loc.id, 'to_department_id', dst_loc.department_id,
                       'value', abs(out_m.total_value)),
    'transfer:' || p_client_ref);
  return grp;
end $$;
