-- SHELVES · Row Level Security, grants, organisation bootstrap, catalogue change tracking
--
-- Model
--  * Every table has RLS on. Reads are filtered by app.can_view / app.is_member.
--  * Ledger, balances, counts, incidents, activity: NO direct writes from clients.
--    They change only through SECURITY DEFINER RPCs that validate permission and input.
--  * Configuration tables (structure, catalogue, suppliers) accept direct writes from
--    administrators in scope; triggers record those changes in the activity stream.

-- ---------------------------------------------------------------------------
-- Enable RLS everywhere
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['organisations','outlets','departments','locations','profiles','memberships',
    'categories','suppliers','items','stock_points','stock_balances','assets','supplier_items',
    'stock_movements','activity_events','notification_rules','notifications',
    'count_sessions','count_lines','incidents']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete, truncate on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;

-- configuration tables: admins may write directly (RLS decides where)
grant insert, update on public.outlets, public.departments, public.locations, public.categories,
  public.suppliers, public.items, public.stock_points, public.assets, public.notification_rules to authenticated;
grant update (name, currency_code, locale, timezone, incident_approval_threshold, count_variance_pct,
  count_variance_value, count_overdue_days) on public.organisations to authenticated;
grant update (full_name) on public.profiles to authenticated;

-- ---------------------------------------------------------------------------
-- Read policies
-- ---------------------------------------------------------------------------
create policy org_read on public.organisations for select using (app.is_member(id));
create policy org_admin on public.organisations for update using (app.can_admin(id)) with check (app.can_admin(id));

create policy outlet_read on public.outlets for select using (app.is_member(org_id));
create policy dept_read on public.departments for select using (app.is_member(org_id));
create policy loc_read on public.locations for select using (app.is_member(org_id));

create policy profile_read on public.profiles for select using (
  id = auth.uid() or exists (
    select 1 from public.memberships mine join public.memberships theirs on theirs.org_id = mine.org_id
     where mine.user_id = auth.uid() and theirs.user_id = profiles.id));
create policy profile_self on public.profiles for update using (id = auth.uid()) with check (id = auth.uid());

create policy membership_read on public.memberships for select using (
  user_id = auth.uid() or app.can_admin(org_id, outlet_id) or app.can_view(org_id, outlet_id, department_id));

-- catalogue master data is visible to everyone in the organisation (needed for search & matching)
create policy cat_read on public.categories for select using (app.is_member(org_id));
create policy sup_read on public.suppliers for select using (app.is_member(org_id));
create policy item_read on public.items for select using (app.is_member(org_id));
create policy supitem_read on public.supplier_items for select using (app.is_member(org_id));

-- stock is scoped to where it is held
create policy sp_read on public.stock_points for select using (app.can_view(org_id, outlet_id, department_id));
create policy bal_read on public.stock_balances for select using (exists (
  select 1 from public.stock_points sp where sp.id = stock_point_id and app.can_view(sp.org_id, sp.outlet_id, sp.department_id)));
create policy asset_read on public.assets for select using (exists (
  select 1 from public.stock_points sp where sp.id = stock_point_id and app.can_view(sp.org_id, sp.outlet_id, sp.department_id))
  or (stock_point_id is null and app.can_admin(org_id)));
create policy mov_read on public.stock_movements for select using (app.can_view(org_id, outlet_id, department_id));
create policy cs_read on public.count_sessions for select using (app.can_view(org_id, outlet_id, department_id));
create policy cl_read on public.count_lines for select using (exists (
  select 1 from public.count_sessions s where s.id = session_id and app.can_view(s.org_id, s.outlet_id, s.department_id)));
create policy inc_read on public.incidents for select using (
  reported_by = auth.uid() or app.can_view(org_id, outlet_id, department_id));

-- Activity: owner sees all; managers by outlet; department people by department; everyone sees their own
create policy activity_read on public.activity_events for select using (
  actor_id = auth.uid() or app.can_view(org_id, outlet_id, department_id));

create policy notif_read on public.notifications for select using (user_id = auth.uid());
create policy rules_read on public.notification_rules for select using (app.can_admin(org_id));

-- ---------------------------------------------------------------------------
-- Write policies for configuration
-- ---------------------------------------------------------------------------
create policy outlet_write on public.outlets for insert with check (app.can_admin(org_id));
create policy outlet_update on public.outlets for update using (app.can_admin(org_id, id)) with check (app.can_admin(org_id, id));
create policy dept_write on public.departments for insert with check (app.can_admin(org_id, outlet_id));
create policy dept_update on public.departments for update using (app.can_admin(org_id, outlet_id)) with check (app.can_admin(org_id, outlet_id));
create policy loc_write on public.locations for insert with check (app.can_admin(org_id, outlet_id) or app.can_approve(department_id));
create policy loc_update on public.locations for update using (app.can_admin(org_id, outlet_id) or app.can_approve(department_id))
  with check (app.can_admin(org_id, outlet_id) or app.can_approve(department_id));
create policy cat_write on public.categories for insert with check (app.can_admin(org_id));
create policy cat_update on public.categories for update using (app.can_admin(org_id)) with check (app.can_admin(org_id));
create policy sup_write on public.suppliers for insert with check (app.can_admin(org_id));
create policy sup_update on public.suppliers for update using (app.can_admin(org_id)) with check (app.can_admin(org_id));
create policy item_write on public.items for insert with check (app.can_admin(org_id));
create policy item_update on public.items for update using (app.can_admin(org_id)) with check (app.can_admin(org_id));
create policy sp_write on public.stock_points for insert with check (app.can_approve(
  (select department_id from public.locations where id = location_id)));
create policy sp_update on public.stock_points for update using (app.can_approve(department_id)) with check (app.can_approve(department_id));
create policy asset_write on public.assets for insert with check (app.can_admin(org_id));
create policy asset_update on public.assets for update using (app.can_admin(org_id)) with check (app.can_admin(org_id));
create policy rules_write on public.notification_rules for insert with check (app.can_admin(org_id));
create policy rules_update on public.notification_rules for update using (app.can_admin(org_id)) with check (app.can_admin(org_id));

-- a stock point needs its balance row from day one
create or replace function app.stock_point_balance() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.stock_balances (stock_point_id, org_id) values (new.id, new.org_id)
  on conflict do nothing;
  return new;
end $$;
create trigger stock_point_balance after insert on public.stock_points
  for each row execute function app.stock_point_balance();

-- ---------------------------------------------------------------------------
-- Catalogue / supplier change tracking → activity stream
-- ---------------------------------------------------------------------------
create or replace function app.track_item_change() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_changes jsonb := '{}'; k text;
begin
  if tg_op = 'INSERT' then
    perform app.log_activity(new.org_id, null, null, auth.uid(), 'catalogue.item_created', 'catalogue',
      'New item: ' || new.name, new.sku, 'info', new.status, 'item', new.id, array[new.id], null, null,
      jsonb_build_object('sku', new.sku), 'item.created:' || new.id);
    return new;
  end if;
  new.updated_at := now();
  foreach k in array array['name','sku','category_id','stock_unit','purchase_unit','purchase_factor',
    'consumption_unit','consumption_factor','default_supplier_id','requires_approval','status','min_qty','track_expiry','track_batch']
  loop
    if to_jsonb(old)->k is distinct from to_jsonb(new)->k then
      v_changes := v_changes || jsonb_build_object(k, jsonb_build_object('from', to_jsonb(old)->k, 'to', to_jsonb(new)->k));
    end if;
  end loop;
  -- price moves under 2% are noise; they update the catalogue without an event
  if old.purchase_price is distinct from new.purchase_price
     and (old.purchase_price is null or old.purchase_price = 0
          or abs(new.purchase_price - old.purchase_price) / old.purchase_price >= 0.02) then
    perform app.log_activity(new.org_id, null, null, auth.uid(), 'supplier.price_changed', 'supplier',
      'Price change: ' || new.name,
      app.fmt_money(new.org_id, old.purchase_price) || ' → ' || app.fmt_money(new.org_id, new.purchase_price) || ' per ' || new.purchase_unit
        || case when old.purchase_price > 0 then ' (' || case when new.purchase_price > old.purchase_price then '+' else '' end
             || round((new.purchase_price - old.purchase_price) / old.purchase_price * 100, 1) || '%)' else '' end,
      case when old.purchase_price > 0 and abs(new.purchase_price - old.purchase_price) / old.purchase_price >= 0.15
           then 'warning' else 'info' end::public.activity_severity,
      null, 'item', new.id, array[new.id], null, null,
      jsonb_build_object('from', old.purchase_price, 'to', new.purchase_price),
      'item.price:' || new.id || ':' || extract(epoch from clock_timestamp()));
  end if;
  if v_changes <> '{}' then
    perform app.log_activity(new.org_id, null, null, auth.uid(),
      case when old.status <> new.status and new.status = 'archived' then 'catalogue.item_archived' else 'catalogue.item_updated' end,
      'catalogue', 'Item updated: ' || new.name,
      (select string_agg(replace(key, '_', ' '), ', ') from jsonb_object_keys(v_changes) key),
      'info', new.status, 'item', new.id, array[new.id], null, null, jsonb_build_object('changes', v_changes),
      'item.updated:' || new.id || ':' || extract(epoch from clock_timestamp()));
  end if;
  return new;
end $$;
create trigger item_change_insert after insert on public.items for each row execute function app.track_item_change();
create trigger item_change_update before update on public.items for each row execute function app.track_item_change();

create or replace function app.track_supplier_change() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform app.log_activity(new.org_id, null, null, auth.uid(),
    case when tg_op = 'INSERT' then 'supplier.created' else 'supplier.updated' end, 'supplier',
    case when tg_op = 'INSERT' then 'New supplier: ' else 'Supplier updated: ' end || new.name,
    null, 'info', null, 'supplier', new.id, '{}', null, null, '{}',
    'supplier:' || new.id || ':' || extract(epoch from clock_timestamp()));
  return new;
end $$;
create trigger supplier_change after insert or update on public.suppliers
  for each row execute function app.track_supplier_change();

-- ---------------------------------------------------------------------------
-- Organisation bootstrap (Stage 1): creator becomes owner
-- ---------------------------------------------------------------------------
create or replace function public.create_organisation(
  p_name text, p_currency text default 'INR', p_outlet text default 'Main outlet',
  p_departments text[] default array['Coffee','Kitchen','Floor'])
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_org uuid; v_outlet uuid; v_dept uuid; d text;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  insert into public.organisations (name, currency_code, created_by)
  values (trim(p_name), upper(coalesce(p_currency, 'INR')), auth.uid()) returning id into v_org;
  insert into public.memberships (org_id, user_id, role, created_by) values (v_org, auth.uid(), 'owner', auth.uid());
  insert into public.outlets (org_id, name) values (v_org, trim(p_outlet)) returning id into v_outlet;
  foreach d in array coalesce(p_departments, '{}') loop
    if trim(d) <> '' then
      insert into public.departments (org_id, outlet_id, name) values (v_org, v_outlet, trim(d)) returning id into v_dept;
      insert into public.locations (org_id, outlet_id, department_id, name, kind)
      values (v_org, v_outlet, v_dept, trim(d) || ' store', 'storage_room');
    end if;
  end loop;
  insert into public.categories (org_id, name, kind) values
    (v_org, 'Perishables', 'perishable'), (v_org, 'Dry goods', 'non_perishable'),
    (v_org, 'Beverages', 'beverage'), (v_org, 'Serviceware', 'serviceware'),
    (v_org, 'Consumables', 'consumable'), (v_org, 'Packaging', 'packaging'),
    (v_org, 'Equipment', 'equipment');
  perform app.seed_notification_rules(v_org);
  perform app.log_activity(v_org, null, null, auth.uid(), 'organisation.created', 'organisation',
    'Organisation created: ' || trim(p_name), null, 'info', null, 'organisation', v_org, '{}', null, null,
    jsonb_build_object('currency', upper(coalesce(p_currency, 'INR'))), 'org.created:' || v_org);
  return v_org;
end $$;

-- Add an existing user (by email) to the organisation. Account creation for new staff is
-- handled server-side with the service key, then this is called.
create or replace function public.add_member(
  p_org uuid, p_email text, p_role public.member_role, p_outlet uuid default null, p_department uuid default null,
  p_can_receive boolean default false, p_can_approve boolean default false)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_user uuid; v_id uuid;
begin
  perform app.require(app.can_admin(p_org, coalesce(p_outlet, (select outlet_id from public.departments where id = p_department))),
    'Only owners and managers can add people');
  if p_role = 'owner' then
    perform app.require(exists (select 1 from public.memberships where org_id = p_org and user_id = auth.uid() and role = 'owner'),
      'Only an owner can add another owner');
  end if;
  select id into v_user from auth.users where lower(email) = lower(trim(p_email));
  if v_user is null then raise exception 'No account exists for %', p_email using errcode = 'P0002'; end if;
  insert into public.memberships (org_id, user_id, role, outlet_id, department_id, can_receive, can_approve, created_by)
  values (p_org, v_user, p_role, p_outlet, p_department, p_can_receive, p_can_approve, auth.uid())
  on conflict do nothing returning id into v_id;
  perform app.log_activity(p_org, p_outlet, p_department, auth.uid(), 'organisation.member_added', 'organisation',
    'Member added: ' || p_email, replace(p_role::text, '_', ' '), 'info', null, 'membership', v_id, '{}', null, null,
    '{}', 'member:' || coalesce(v_id::text, gen_random_uuid()::text));
  return v_id;
end $$;

create or replace function public.mark_notifications_read(p_ids uuid[] default null)
returns int language plpgsql security definer set search_path = public, pg_temp as $$
declare n int;
begin
  update public.notifications set read_at = now()
   where user_id = auth.uid() and read_at is null and (p_ids is null or id = any(p_ids));
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------------------------------------------------------------------------
-- RPC grants: authenticated may call the public workflow functions only
-- ---------------------------------------------------------------------------
revoke execute on all functions in schema public from anon, public;
grant execute on function
  public.create_organisation, public.add_member, public.mark_notifications_read,
  public.start_count, public.save_count_line, public.count_sheet, public.submit_count, public.cancel_count,
  public.report_incident, public.decide_incident, public.update_asset,
  public.reverse_movement, public.transfer_stock
to authenticated;

-- private helpers: only what RLS policies need is callable by signed-in users
revoke execute on all functions in schema app from public, anon, authenticated;
grant execute on function app.can_view, app.is_member, app.can_operate, app.can_approve,
  app.can_receive, app.can_admin, app.require to authenticated;
