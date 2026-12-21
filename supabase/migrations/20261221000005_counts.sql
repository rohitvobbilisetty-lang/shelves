-- SHELVES · Inventory count sessions
--
--  * One active session per department. A second person who starts a count in the same
--    department joins the open session (collaborative counting); each line records who
--    counted it. Different departments count in parallel.
--  * Blank ≠ zero. A line that was never entered (counted_qty is null) is ignored at submit.
--  * Each line snapshots the book quantity at the moment it is counted (expected_qty).
--    At submit the adjustment is (counted − expected), so deliveries or incidents posted
--    while the count is in progress are NOT wiped out by the count.
--  * Submission takes a row lock on the session; a second concurrent submit fails cleanly.

create table public.count_sessions (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid not null references public.organisations(id),
  outlet_id        uuid not null references public.outlets(id),
  department_id    uuid not null references public.departments(id),
  status           text not null default 'in_progress' check (status in ('in_progress','submitted','cancelled')),
  started_by       uuid not null references auth.users(id),
  started_at       timestamptz not null default now(),
  last_activity_at timestamptz not null default now(),
  submitted_by     uuid references auth.users(id),
  submitted_at     timestamptz,
  cancelled_by     uuid references auth.users(id),
  cancelled_at     timestamptz,
  items_total      int,
  items_counted    int,
  items_flagged    int,
  variance_value   numeric(16,2),    -- net value of adjustments
  variance_abs_value numeric(16,2),  -- sum of absolute adjustment values
  note             text
);
create unique index one_active_count_per_department
  on public.count_sessions (department_id) where status = 'in_progress';
create index on public.count_sessions (department_id, submitted_at desc);

create table public.count_lines (
  id             uuid primary key default gen_random_uuid(),
  session_id     uuid not null references public.count_sessions(id),
  org_id         uuid not null references public.organisations(id),
  stock_point_id uuid not null references public.stock_points(id),
  counted_qty    numeric(18,4) check (counted_qty is null or counted_qty >= 0),
  damaged_qty    numeric(18,4) check (damaged_qty is null or damaged_qty >= 0),  -- serviceware condition
  expected_qty   numeric(18,4),     -- book quantity when counted
  avg_cost       numeric(20,6),     -- cost snapshot for variance value
  expected_usage numeric(18,4),     -- normal consumption since the last count (learned from history)
  note           text,
  counted_by     uuid references auth.users(id),
  counted_at     timestamptz,
  -- filled at submit
  variance_qty   numeric(18,4),
  variance_value numeric(16,2),
  is_flagged     boolean,
  movement_id    uuid references public.stock_movements(id),
  unique (session_id, stock_point_id),
  check (damaged_qty is null or counted_qty is null or damaged_qty <= counted_qty)
);

-- lines of a closed session are frozen
create or replace function app.count_line_guard() returns trigger language plpgsql as $$
declare v_status text;
begin
  select status into v_status from public.count_sessions
   where id = coalesce(new.session_id, old.session_id);
  if v_status <> 'in_progress' and current_setting('shelves.posting_count', true) is distinct from 'on' then
    raise exception 'This count has been %; its lines can no longer change', v_status using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;
create trigger count_line_guard before update or delete on public.count_lines
  for each row execute function app.count_line_guard();

-- Is a variance material under the organisation's policy?
-- p_variance is counted − book. Normal usage explains part of a shortfall; the remainder
-- (unexplained) is judged against the organisation's percentage and value thresholds.
create or replace function app.is_material_variance(p_org uuid, p_expected numeric, p_variance numeric, p_cost numeric,
                                                    p_usage numeric default null)
returns boolean language sql stable set search_path = public, pg_temp as $$
  with v as (select coalesce(p_variance, 0) + coalesce(p_usage, 0) as unexplained)
  select coalesce(p_variance, 0) <> 0 and abs(v.unexplained) > 0 and
    case
      when p_usage is null then
        -- no usage history yet: only large gaps in both value and proportion are flagged
        abs(v.unexplained * coalesce(p_cost, 0)) >= o.count_variance_value
        and (coalesce(p_expected, 0) <= 0 or abs(v.unexplained) / p_expected * 100 >= o.count_variance_pct * 3)
      else
        abs(v.unexplained * coalesce(p_cost, 0)) >= o.count_variance_value
        or (p_expected > 0 and abs(v.unexplained) / p_expected * 100 >= o.count_variance_pct
            and abs(v.unexplained * coalesce(p_cost, 0)) >= o.count_variance_value / 5)
    end
    from public.organisations o, v where o.id = p_org
$$;

-- Clock used by usage estimates. Seeding historical demo data sets shelves.sim_now so
-- "days since last count" is measured in simulated time; in normal operation it is now().
-- (Clients cannot set it: only the workflow RPCs are exposed.)
create or replace function app.clock() returns timestamptz language sql stable as $$
  select coalesce(nullif(current_setting('shelves.sim_now', true), '')::timestamptz, now())
$$;

-- Normal daily usage of a stock point, learned from its own count history (last 6 weeks).
-- Without POS data, the gap between book and shelf at a count is mostly consumption; only
-- the part that normal usage does not explain is a discrepancy.
create or replace function app.usage_per_day(p_stock_point uuid)
returns numeric language sql stable security definer set search_path = public, pg_temp as $$
  with pts as (
    select s.submitted_at as at, cl.variance_qty
      from public.count_lines cl join public.count_sessions s on s.id = cl.session_id
     where cl.stock_point_id = p_stock_point and s.status = 'submitted' and cl.counted_qty is not null
       and s.submitted_at > app.clock() - interval '42 days'
    union all   -- the opening balance is the first known-good point
    select m.created_at, 0 from public.stock_movements m
     where m.stock_point_id = p_stock_point and m.movement_type = 'opening_balance'
       and m.created_at > app.clock() - interval '42 days'
  ), c as (
    select at as submitted_at, variance_qty, lag(at) over (order by at) as prev_at from pts
  )
  select case when sum(extract(epoch from submitted_at - prev_at)) > 86400
              then greatest(0, sum(-variance_qty) / (sum(extract(epoch from submitted_at - prev_at)) / 86400))
         end
    from c where prev_at is not null
$$;

create or replace function app.expected_usage(p_stock_point uuid)
returns numeric language sql stable security definer set search_path = public, pg_temp as $$
  -- null when there is no usage history yet (the variance check then becomes more lenient)
  select round(app.usage_per_day(p_stock_point)
               * extract(epoch from app.clock() - coalesce(b.last_counted_at,
                   (select min(created_at) from public.stock_movements where stock_point_id = p_stock_point))) / 86400, 4)
    from public.stock_balances b where b.stock_point_id = p_stock_point
$$;

-- ---------------------------------------------------------------------------
-- Start (or join) the department's count
-- ---------------------------------------------------------------------------
create or replace function public.start_count(p_department uuid)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare d public.departments; v_id uuid; v_new boolean := false;
begin
  select * into d from public.departments where id = p_department and is_active;
  if not found then raise exception 'Department not found' using errcode = 'P0002'; end if;
  perform app.require(app.can_operate(d.id), 'You are not assigned to this department');

  select id into v_id from public.count_sessions where department_id = d.id and status = 'in_progress';
  if v_id is null then
    begin
      insert into public.count_sessions (org_id, outlet_id, department_id, started_by)
      values (d.org_id, d.outlet_id, d.id, auth.uid()) returning id into v_id;
      v_new := true;
    exception when unique_violation then
      -- someone started one a moment ago: join it
      select id into v_id from public.count_sessions where department_id = d.id and status = 'in_progress';
    end;
  end if;

  if v_new then
    perform app.log_activity(d.org_id, d.outlet_id, d.id, auth.uid(), 'count.started', 'count',
      d.name || ' count started', null, 'info', 'in_progress', 'count_session', v_id,
      '{}', null, null, '{}', 'count.started:' || v_id);
  end if;
  return v_id;
end $$;

-- ---------------------------------------------------------------------------
-- Save one line (autosave). p_qty null clears the line back to "not counted".
-- ---------------------------------------------------------------------------
create or replace function public.save_count_line(
  p_session uuid, p_stock_point uuid, p_qty numeric, p_note text default null, p_damaged numeric default null)
returns table (counted_qty numeric, expected_qty numeric, variance_qty numeric, variance_value numeric,
               is_flagged boolean, counted_at timestamptz, expected_usage numeric)
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.count_sessions; sp public.stock_points; itm public.items; bal public.stock_balances; l public.count_lines;
begin
  select * into s from public.count_sessions where id = p_session;
  if not found then raise exception 'Count not found' using errcode = 'P0002'; end if;
  perform app.require(app.can_operate(s.department_id), 'You are not assigned to this department');
  if s.status <> 'in_progress' then
    raise exception 'This count has already been %', s.status using errcode = '42501';
  end if;

  select * into sp from public.stock_points where id = p_stock_point;
  if sp.department_id is distinct from s.department_id then
    raise exception 'Item is not part of this department''s catalogue' using errcode = '22023';
  end if;
  select * into itm from public.items where id = sp.item_id;
  if p_qty is not null and p_qty < 0 then raise exception 'Quantity cannot be negative' using errcode = '22023'; end if;
  if p_qty is not null and not itm.allow_decimal and p_qty <> trunc(p_qty) then
    raise exception '% is counted in whole %', itm.name, itm.stock_unit using errcode = '22023';
  end if;
  if p_qty is not null and p_qty > 1e9 then raise exception 'Quantity is implausibly large' using errcode = '22023'; end if;

  select * into bal from public.stock_balances where stock_point_id = sp.id;

  insert into public.count_lines as cl (session_id, org_id, stock_point_id, counted_qty, damaged_qty, expected_qty,
                                  avg_cost, expected_usage, note, counted_by, counted_at)
  values (s.id, s.org_id, sp.id, p_qty, p_damaged, coalesce(bal.qty, 0),
          coalesce(nullif(bal.avg_cost,0), itm.purchase_price / itm.purchase_factor, 0), app.expected_usage(sp.id),
          nullif(trim(p_note), ''), auth.uid(), case when p_qty is null then null else now() end)
  on conflict (session_id, stock_point_id) do update set
     counted_qty  = excluded.counted_qty,
     damaged_qty  = excluded.damaged_qty,
     -- re-snapshot the book quantity only when the counted figure changes
     expected_qty = case when cl.counted_qty is distinct from excluded.counted_qty then excluded.expected_qty else cl.expected_qty end,
     avg_cost     = case when cl.counted_qty is distinct from excluded.counted_qty then excluded.avg_cost else cl.avg_cost end,
     expected_usage = case when cl.counted_qty is distinct from excluded.counted_qty then excluded.expected_usage else cl.expected_usage end,
     note         = excluded.note,
     counted_by   = case when cl.counted_qty is distinct from excluded.counted_qty then excluded.counted_by else cl.counted_by end,
     counted_at   = case when cl.counted_qty is distinct from excluded.counted_qty then excluded.counted_at else cl.counted_at end
  returning * into l;

  update public.count_sessions set last_activity_at = now() where id = s.id;

  return query select l.counted_qty, l.expected_qty,
    l.counted_qty - l.expected_qty,
    round((l.counted_qty - l.expected_qty) * l.avg_cost, 2),
    coalesce(app.is_material_variance(s.org_id, l.expected_qty, l.counted_qty - l.expected_qty, l.avg_cost, l.expected_usage), false),
    l.counted_at, l.expected_usage;
end $$;

-- ---------------------------------------------------------------------------
-- The count sheet: every active stock point in the department + this session's entries
-- ---------------------------------------------------------------------------
create or replace function public.count_sheet(p_session uuid)
returns table (
  stock_point_id uuid, item_id uuid, sku text, item_name text, category_name text, category_kind public.category_kind,
  location_id uuid, location_name text, location_sort int, stock_unit text, allow_decimal boolean, track_condition boolean,
  photo_path text, book_qty numeric, last_counted_at timestamptz, last_count_qty numeric,
  counted_qty numeric, damaged_qty numeric, expected_qty numeric, variance_qty numeric, variance_value numeric,
  is_flagged boolean, note text, counted_by_name text, counted_at timestamptz, expected_usage numeric, usage_per_day numeric)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare s public.count_sessions;
begin
  select * into s from public.count_sessions where id = p_session;
  if not found then raise exception 'Count not found' using errcode = 'P0002'; end if;
  perform app.require(app.can_view(s.org_id, s.outlet_id, s.department_id), 'Not permitted');

  return query
  select sp.id, i.id, i.sku, i.name, c.name, c.kind, loc.id, loc.name, loc.sort_order, i.stock_unit, i.allow_decimal,
         i.track_condition, i.photo_path,
         coalesce(b.qty, 0), b.last_counted_at,
         (select cl2.counted_qty from public.count_lines cl2 join public.count_sessions s2 on s2.id = cl2.session_id
           where cl2.stock_point_id = sp.id and s2.status = 'submitted' and cl2.counted_qty is not null
           order by s2.submitted_at desc limit 1),
         cl.counted_qty, cl.damaged_qty, cl.expected_qty,
         case when s.status = 'submitted' then cl.variance_qty else cl.counted_qty - cl.expected_qty end,
         case when s.status = 'submitted' then cl.variance_value else round((cl.counted_qty - cl.expected_qty) * cl.avg_cost, 2) end,
         case when s.status = 'submitted' then cl.is_flagged
              else coalesce(app.is_material_variance(s.org_id, cl.expected_qty, cl.counted_qty - cl.expected_qty, cl.avg_cost, cl.expected_usage), false) end,
         cl.note, pr.full_name, cl.counted_at,
         case when cl.id is not null then cl.expected_usage when s.status = 'in_progress' then app.expected_usage(sp.id) end,
         case when s.status = 'in_progress' then app.usage_per_day(sp.id) end
    from public.stock_points sp
    join public.items i on i.id = sp.item_id
    join public.categories c on c.id = i.category_id
    join public.locations loc on loc.id = sp.location_id
    left join public.stock_balances b on b.stock_point_id = sp.id
    left join public.count_lines cl on cl.session_id = s.id and cl.stock_point_id = sp.id
    left join public.profiles pr on pr.id = cl.counted_by
   where sp.department_id = s.department_id
     and ((sp.is_active and i.status = 'active' and s.status = 'in_progress') or cl.id is not null)
   order by loc.sort_order, loc.name, sp.sort_order, i.name;
end $$;

-- ---------------------------------------------------------------------------
-- Submit: post count adjustments for every counted line, atomically
-- ---------------------------------------------------------------------------
create or replace function public.submit_count(p_session uuid, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  s public.count_sessions;
  d public.departments;
  l record;
  m public.stock_movements;
  v_total int; v_counted int := 0; v_flagged int := 0;
  v_net numeric := 0; v_abs numeric := 0;
  v_var numeric; v_val numeric; v_flag boolean;
  v_flag_items jsonb := '[]';
  v_item_ids uuid[] := '{}';
  v_event uuid;
begin
  select * into s from public.count_sessions where id = p_session for update;   -- serialise submits
  if not found then raise exception 'Count not found' using errcode = 'P0002'; end if;
  perform app.require(app.can_operate(s.department_id), 'You are not assigned to this department');
  if s.status <> 'in_progress' then
    raise exception 'This count has already been %', s.status using errcode = '40001';
  end if;
  select * into d from public.departments where id = s.department_id;

  select count(*) into v_total from public.stock_points sp join public.items i on i.id = sp.item_id
   where sp.department_id = s.department_id and sp.is_active and i.status = 'active';

  perform set_config('shelves.posting_count', 'on', true);

  for l in
    select cl.*, i.name as item_name, i.id as item_id, i.stock_unit as item_unit
      from public.count_lines cl
      join public.stock_points sp on sp.id = cl.stock_point_id
      join public.items i on i.id = sp.item_id
     where cl.session_id = s.id and cl.counted_qty is not null
     order by cl.counted_at
  loop
    v_counted := v_counted + 1;
    v_var  := l.counted_qty - l.expected_qty;
    v_val  := round(v_var * l.avg_cost, 2);
    v_flag := coalesce(app.is_material_variance(s.org_id, l.expected_qty, v_var, l.avg_cost, l.expected_usage), false);
    m := null;
    if v_var <> 0 then
      m := app.post_movement(l.stock_point_id, 'count_adjustment', v_var, null, 'count_session', s.id,
             coalesce(l.note, 'Physical count'), auth.uid(), 'count-line:' || l.id, l.counted_qty, null);
      v_val := m.total_value;
      v_item_ids := v_item_ids || l.item_id;
    else
      update public.stock_balances set last_counted_at = now() where stock_point_id = l.stock_point_id;
    end if;
    update public.count_lines set variance_qty = v_var, variance_value = v_val, is_flagged = v_flag,
           movement_id = m.id where id = l.id;
    v_net := v_net + v_val;
    v_abs := v_abs + abs(v_val);
    if v_flag then
      v_flagged := v_flagged + 1;
      v_flag_items := v_flag_items || jsonb_build_object('item_id', l.item_id, 'name', l.item_name, 'unit', l.item_unit,
        'expected', l.expected_qty, 'counted', l.counted_qty, 'variance', v_var, 'value', v_val, 'note', l.note,
        'expected_usage', l.expected_usage, 'unexplained', v_var + coalesce(l.expected_usage, 0),
        'unexplained_value', round((v_var + coalesce(l.expected_usage, 0)) * l.avg_cost, 2));
    end if;
  end loop;

  if v_counted = 0 then
    raise exception 'Nothing has been counted yet' using errcode = '22023';
  end if;

  update public.count_sessions set status = 'submitted', submitted_by = auth.uid(), submitted_at = now(),
         items_total = v_total, items_counted = v_counted, items_flagged = v_flagged,
         variance_value = v_net, variance_abs_value = v_abs, note = nullif(trim(p_note), '')
   where id = s.id;

  v_event := app.log_activity(s.org_id, s.outlet_id, s.department_id, auth.uid(), 'count.submitted', 'count',
    d.name || ' count submitted',
    v_counted || ' of ' || v_total || ' items counted' ||
      case when v_flagged > 0 then ', ' || v_flagged || ' discrepanc' || case when v_flagged = 1 then 'y' else 'ies' end else '' end,
    'info', 'submitted', 'count_session', s.id, v_item_ids, null, null,
    jsonb_build_object('items_total', v_total, 'items_counted', v_counted, 'items_flagged', v_flagged,
                       'variance_value', v_net, 'variance_abs_value', v_abs, 'partial', v_counted < v_total),
    'count.submitted:' || s.id);

  if v_flagged > 0 then
    perform app.log_activity(s.org_id, s.outlet_id, s.department_id, auth.uid(), 'count.discrepancy', 'count',
      v_flagged || ' stock discrepanc' || case when v_flagged = 1 then 'y' else 'ies' end || ' in ' || d.name,
      (select string_agg((x->>'name') || ' ' || app.fmt_num(abs((x->>'unexplained')::numeric)) || ' ' || (x->>'unit')
              || case when (x->>'unexplained')::numeric > 0 then ' more than expected' else ' missing' end, ', ')
         from jsonb_array_elements(v_flag_items) x),
      case when (select sum(abs((x->>'unexplained_value')::numeric)) from jsonb_array_elements(v_flag_items) x)
                >= (select count_variance_value * 5 from public.organisations where id = s.org_id)
           then 'critical' else 'warning' end::public.activity_severity,
      'submitted', 'count_session', s.id,
      (select array_agg((x->>'item_id')::uuid) from jsonb_array_elements(v_flag_items) x), null, null,
      jsonb_build_object('lines', v_flag_items), 'count.discrepancy:' || s.id, null);
  end if;

  return jsonb_build_object('session_id', s.id, 'items_counted', v_counted, 'items_total', v_total,
                            'items_flagged', v_flagged, 'variance_value', v_net, 'event_id', v_event);
end $$;

create or replace function public.cancel_count(p_session uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.count_sessions; d public.departments;
begin
  select * into s from public.count_sessions where id = p_session for update;
  if not found then raise exception 'Count not found' using errcode = 'P0002'; end if;
  perform app.require(s.started_by = auth.uid() or app.can_approve(s.department_id),
    'Only the person who started this count or a manager can discard it');
  if s.status <> 'in_progress' then raise exception 'This count has already been %', s.status using errcode = '40001'; end if;
  update public.count_sessions set status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now(),
         note = nullif(trim(p_reason), '') where id = s.id;
  select * into d from public.departments where id = s.department_id;
  perform app.log_activity(s.org_id, s.outlet_id, s.department_id, auth.uid(), 'count.cancelled', 'count',
    d.name || ' count discarded', p_reason, 'info', 'cancelled', 'count_session', s.id,
    '{}', null, null, '{}', 'count.cancelled:' || s.id);
end $$;
