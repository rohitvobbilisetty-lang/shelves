-- SHELVES · Damage / wastage incident reporting
--
--  * The person states the quantity. Nothing infers it.
--  * Value is computed in the database from the item's average cost, never sent by the client.
--  * Approval policy (organisation-configurable):
--       - item flagged requires_approval        → approval
--       - estimated value ≥ incident threshold  → approval
--       - reason = missing_inventory            → approval
--       - otherwise                             → posts immediately
--    Owners' own reports post immediately. Nobody else approves their own report.

create type public.incident_reason as enum (
  'breakage', 'accidental_damage', 'spoilage', 'expired', 'spillage',
  'preparation_wastage', 'staff_consumption', 'missing_inventory', 'equipment_malfunction', 'other'
);

create table public.incidents (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null references public.organisations(id),
  outlet_id       uuid not null references public.outlets(id),
  department_id   uuid not null references public.departments(id),
  stock_point_id  uuid not null references public.stock_points(id),
  item_id         uuid not null references public.items(id),
  asset_id        uuid references public.assets(id),
  reason          public.incident_reason not null,
  qty             numeric(18,4) not null check (qty >= 0),   -- stock units
  entered_qty     numeric(18,4) not null,
  entered_unit    text not null,
  description     text,
  photo_paths     text[] not null default '{}',
  unit_cost       numeric(20,6) not null,
  estimated_value numeric(16,2) not null,
  status          text not null check (status in ('posted','pending_approval','approved','rejected')),
  approval_reason text,
  reported_by     uuid not null references auth.users(id),
  reported_at     timestamptz not null default now(),
  decided_by      uuid references auth.users(id),
  decided_at      timestamptz,
  decision_note   text,
  movement_id     uuid references public.stock_movements(id),
  client_ref      uuid not null,     -- idempotency: a double-tap does not report twice
  unique (org_id, client_ref),
  check (qty > 0 or reason = 'equipment_malfunction')
);
create index on public.incidents (org_id, reported_at desc);
create index on public.incidents (status) where status = 'pending_approval';

create or replace function app.incident_movement_type(p public.incident_reason)
returns public.movement_type language sql immutable as $$
  select case p
    when 'breakage' then 'breakage'
    when 'accidental_damage' then 'breakage'
    when 'staff_consumption' then 'consumption'
    else 'wastage' end::public.movement_type
$$;

create or replace function app.reason_label(p public.incident_reason)
returns text language sql immutable as $$
  select case p
    when 'breakage' then 'Breakage' when 'accidental_damage' then 'Accidental damage'
    when 'spoilage' then 'Spoilage' when 'expired' then 'Expired product'
    when 'spillage' then 'Spillage' when 'preparation_wastage' then 'Preparation wastage'
    when 'staff_consumption' then 'Staff consumption' when 'missing_inventory' then 'Missing inventory'
    when 'equipment_malfunction' then 'Equipment malfunction' else 'Other' end
$$;

create or replace function app.post_incident(p_incident uuid, p_approver uuid)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare inc public.incidents; m public.stock_movements;
begin
  select * into inc from public.incidents where id = p_incident;
  if inc.qty = 0 then return null; end if;
  m := app.post_movement(inc.stock_point_id, app.incident_movement_type(inc.reason), -inc.qty, null,
         'incident', inc.id, app.reason_label(inc.reason) || coalesce(': ' || inc.description, ''),
         inc.reported_by, 'incident:' || inc.id, inc.entered_qty, inc.entered_unit, p_approver);
  return m.id;
end $$;
revoke execute on function app.post_incident from public, authenticated;

create or replace function public.report_incident(
  p_stock_point uuid, p_reason public.incident_reason, p_qty numeric, p_unit text,
  p_description text, p_photo_paths text[], p_client_ref uuid, p_asset uuid default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  sp public.stock_points; itm public.items; org public.organisations; bal public.stock_balances;
  v_factor numeric; v_qty numeric; v_cost numeric; v_value numeric;
  v_needs text; v_status text; v_id uuid; v_mid uuid; v_dept text; v_is_owner boolean; v_existing public.incidents;
  p text;
begin
  select * into v_existing from public.incidents i
   where i.client_ref = p_client_ref and i.reported_by = auth.uid();
  if found then
    return jsonb_build_object('incident_id', v_existing.id, 'status', v_existing.status, 'duplicate', true);
  end if;

  select * into sp from public.stock_points where id = p_stock_point and is_active;
  if not found then raise exception 'Item not found in any of your departments' using errcode = 'P0002'; end if;
  perform app.require(app.can_operate(sp.department_id), 'You are not assigned to this department');
  select * into itm from public.items where id = sp.item_id;
  select * into org from public.organisations where id = sp.org_id;

  if p_qty is null or p_qty < 0 or (p_qty = 0 and p_reason <> 'equipment_malfunction') then
    raise exception 'Enter the quantity affected' using errcode = '22023';
  end if;
  -- unit conversion into stock units (stock / purchase / consumption units)
  v_factor := case coalesce(p_unit, itm.stock_unit)
                when itm.stock_unit then 1
                when itm.purchase_unit then itm.purchase_factor
                when itm.consumption_unit then itm.consumption_factor
              end;
  if v_factor is null then raise exception 'Unknown unit % for %', p_unit, itm.name using errcode = '22023'; end if;
  v_qty := round(p_qty * v_factor, 4);
  if not itm.allow_decimal and p_unit = itm.stock_unit and v_qty <> trunc(v_qty) then
    raise exception '% is tracked in whole %', itm.name, itm.stock_unit using errcode = '22023';
  end if;

  -- photos must live in this organisation's folder of the incident bucket
  foreach p in array coalesce(p_photo_paths, '{}') loop
    if split_part(p, '/', 1) <> sp.org_id::text then
      raise exception 'Invalid photo reference' using errcode = '22023';
    end if;
  end loop;

  select * into bal from public.stock_balances where stock_point_id = sp.id;
  v_cost  := coalesce(nullif(bal.avg_cost, 0), itm.purchase_price / itm.purchase_factor, 0);
  v_value := round(v_qty * v_cost, 2);

  v_is_owner := exists (select 1 from public.memberships where user_id = auth.uid() and org_id = sp.org_id
                         and role = 'owner' and is_active);
  v_needs := case
    when itm.requires_approval then 'Item requires approval for any adjustment'
    when v_value >= org.incident_approval_threshold then 'Value at or above approval threshold'
    when p_reason = 'missing_inventory' then 'Missing inventory is always reviewed'
  end;
  v_status := case when v_needs is not null and not v_is_owner then 'pending_approval' else 'posted' end;

  insert into public.incidents (org_id, outlet_id, department_id, stock_point_id, item_id, asset_id, reason, qty,
      entered_qty, entered_unit, description, photo_paths, unit_cost, estimated_value, status, approval_reason,
      reported_by, client_ref)
  values (sp.org_id, sp.outlet_id, sp.department_id, sp.id, itm.id, p_asset, p_reason, v_qty,
      p_qty, coalesce(p_unit, itm.stock_unit), nullif(trim(p_description), ''), coalesce(p_photo_paths, '{}'),
      v_cost, v_value, v_status, v_needs, auth.uid(), p_client_ref)
  returning id into v_id;

  if v_status = 'posted' then
    v_mid := app.post_incident(v_id, case when v_needs is not null then auth.uid() end);
    update public.incidents set movement_id = v_mid where id = v_id;
  end if;

  if p_asset is not null and p_reason in ('equipment_malfunction','breakage','accidental_damage') then
    update public.assets set condition = case when p_reason = 'equipment_malfunction' then 'out_of_service' else 'damaged' end
     where id = p_asset and org_id = sp.org_id;
  end if;

  select name into v_dept from public.departments where id = sp.department_id;
  perform app.log_activity(sp.org_id, sp.outlet_id, sp.department_id, auth.uid(),
    'incident.reported', 'incident',
    app.reason_label(p_reason) || ': ' || itm.name,
    coalesce(nullif(concat_ws(' — ',
        case when p_qty > 0 then app.fmt_num(p_qty) || ' ' || coalesce(p_unit, itm.stock_unit) end,
        nullif(trim(p_description), '')), ''), 'No quantity recorded'),
    case when v_value >= org.incident_approval_threshold * 2 then 'critical'
         when v_value >= org.incident_approval_threshold then 'warning'
         else 'info' end::public.activity_severity,
    v_status, 'incident', v_id, array[itm.id], v_mid,
    null, jsonb_build_object('reason', p_reason, 'qty', v_qty, 'value', v_value, 'photos', coalesce(array_length(p_photo_paths,1),0),
                             'qty_before', bal.qty, 'qty_after', case when v_mid is not null then coalesce(bal.qty,0) - v_qty end),
    'incident.reported:' || v_id);

  if v_status = 'pending_approval' then
    perform app.log_activity(sp.org_id, sp.outlet_id, sp.department_id, auth.uid(),
      'approval.requested', 'approval', 'Approval needed for ' || itm.name,
      v_needs || case when p_reason = 'missing_inventory' then '' else ': ' || lower(app.reason_label(p_reason)) end || case when v_value > 0 then ', ' || app.fmt_money(sp.org_id, v_value) else '' end,
      'notice', 'pending_approval', 'incident', v_id, array[itm.id], null, null,
      jsonb_build_object('value', v_value), 'approval.requested:incident:' || v_id);
  end if;

  return jsonb_build_object('incident_id', v_id, 'status', v_status, 'estimated_value', v_value,
                            'approval_reason', v_needs, 'movement_id', v_mid);
end $$;

create or replace function public.decide_incident(p_incident uuid, p_approve boolean, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare inc public.incidents; v_mid uuid; v_item text; v_owner boolean; v_req uuid;
begin
  select * into inc from public.incidents where id = p_incident for update;
  if not found then raise exception 'Incident not found' using errcode = 'P0002'; end if;
  perform app.require(app.can_approve(inc.department_id), 'You cannot approve incidents in this department');
  if inc.status <> 'pending_approval' then
    raise exception 'This incident has already been %', replace(inc.status, '_', ' ') using errcode = '40001';
  end if;
  v_owner := exists (select 1 from public.memberships where user_id = auth.uid() and org_id = inc.org_id
                      and role = 'owner' and is_active);
  if inc.reported_by = auth.uid() and not v_owner then
    raise exception 'You cannot approve your own report' using errcode = '42501';
  end if;
  if not p_approve and coalesce(trim(p_note), '') = '' then
    raise exception 'Add a note explaining the rejection' using errcode = '22023';
  end if;

  update public.incidents set status = case when p_approve then 'approved' else 'rejected' end,
         decided_by = auth.uid(), decided_at = now(), decision_note = nullif(trim(p_note), '')
   where id = inc.id;

  if p_approve then
    v_mid := app.post_incident(inc.id, auth.uid());
    update public.incidents set movement_id = v_mid where id = inc.id;
  end if;

  select name into v_item from public.items where id = inc.item_id;
  select id into v_req from public.activity_events where idempotency_key = 'approval.requested:incident:' || inc.id;
  perform app.log_activity(inc.org_id, inc.outlet_id, inc.department_id, auth.uid(),
    'approval.decided', 'approval',
    case when p_approve then 'Approved: ' else 'Rejected: ' end || lower(app.reason_label(inc.reason)) || ', ' || v_item,
    p_note, case when p_approve then 'info' else 'notice' end::public.activity_severity,
    case when p_approve then 'approved' else 'rejected' end, 'incident', inc.id, array[inc.item_id], v_mid, null,
    jsonb_build_object('value', inc.estimated_value, 'qty', inc.qty, 'approved', p_approve,
                       'qty_after', (select qty from public.stock_balances where stock_point_id = inc.stock_point_id)),
    'approval.decided:incident:' || inc.id, v_req);

  return jsonb_build_object('incident_id', inc.id, 'status', case when p_approve then 'approved' else 'rejected' end,
                            'movement_id', v_mid);
end $$;

-- Equipment condition / maintenance change
create or replace function public.update_asset(p_asset uuid, p_condition text, p_maintenance text, p_note text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare a public.assets; sp public.stock_points; v_item text;
begin
  select * into a from public.assets where id = p_asset for update;
  if not found then raise exception 'Asset not found' using errcode = 'P0002'; end if;
  select * into sp from public.stock_points where id = a.stock_point_id;
  perform app.require(app.can_operate(sp.department_id), 'Not permitted');
  update public.assets set condition = coalesce(p_condition, condition),
         maintenance_status = coalesce(p_maintenance, maintenance_status),
         last_serviced_on = case when p_maintenance = 'ok' and a.maintenance_status <> 'ok' then current_date else last_serviced_on end,
         notes = coalesce(nullif(trim(p_note), ''), notes)
   where id = a.id;
  select name into v_item from public.items where id = a.item_id;
  perform app.log_activity(a.org_id, sp.outlet_id, sp.department_id, auth.uid(),
    case when p_maintenance is distinct from a.maintenance_status then 'asset.maintenance' else 'asset.condition_changed' end,
    'asset', v_item || ' (' || a.asset_tag || ') ' || replace(coalesce(p_condition, a.condition), '_', ' ') || ', ' || replace(coalesce(p_maintenance, a.maintenance_status), '_', ' '),
    p_note,
    case when coalesce(p_condition, a.condition) in ('damaged','out_of_service') then 'warning' else 'info' end::public.activity_severity,
    coalesce(p_condition, a.condition), 'asset', a.id, array[a.item_id], null, null,
    jsonb_build_object('from', jsonb_build_object('condition', a.condition, 'maintenance', a.maintenance_status),
                       'to', jsonb_build_object('condition', coalesce(p_condition, a.condition), 'maintenance', coalesce(p_maintenance, a.maintenance_status))),
    'asset:' || a.id || ':' || extract(epoch from clock_timestamp()));
end $$;

-- ---------------------------------------------------------------------------
-- Storage buckets: incident photos and invoice documents (private)
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('incident-photos', 'incident-photos', false, 10485760, array['image/jpeg','image/png','image/webp','image/heic']),
       ('invoices', 'invoices', false, 15728640, array['image/jpeg','image/png','image/webp','image/heic','application/pdf']),
       ('item-photos', 'item-photos', false, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

-- first path segment is the organisation id; members of that organisation may upload and read
create policy "members upload org files" on storage.objects for insert to authenticated
  with check (bucket_id in ('incident-photos','invoices','item-photos')
              and app.is_member(((storage.foldername(name))[1])::uuid));
create policy "members read org files" on storage.objects for select to authenticated
  using (bucket_id in ('incident-photos','invoices','item-photos')
         and app.is_member(((storage.foldername(name))[1])::uuid));
