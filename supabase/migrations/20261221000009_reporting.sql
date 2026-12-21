-- SHELVES · Reporting (dashboards). All functions here are SECURITY INVOKER:
-- they read through RLS, so every role sees only the slice it is allowed to see.

create or replace view public.stock_overview with (security_invoker = true) as
select sp.id as stock_point_id, sp.org_id, sp.outlet_id, sp.department_id, sp.location_id,
       i.id as item_id, i.sku, i.name as item_name, i.stock_unit, i.status as item_status,
       c.name as category_name, c.kind as category_kind, pc.name as parent_category_name,
       l.name as location_name, d.name as department_name, o.name as outlet_name,
       sp.min_qty, sp.par_qty, sp.is_active,
       coalesce(b.qty, 0) as qty, coalesce(b.avg_cost, 0) as avg_cost,
       round(coalesce(b.qty, 0) * coalesce(b.avg_cost, 0), 2) as value,
       b.last_counted_at, b.last_movement_at,
       (sp.min_qty is not null and coalesce(b.qty, 0) < sp.min_qty) as is_low,
       i.photo_path, i.track_expiry, i.requires_approval
  from public.stock_points sp
  join public.items i on i.id = sp.item_id
  join public.categories c on c.id = i.category_id
  left join public.categories pc on pc.id = c.parent_id
  join public.locations l on l.id = sp.location_id
  join public.departments d on d.id = sp.department_id
  join public.outlets o on o.id = sp.outlet_id
  left join public.stock_balances b on b.stock_point_id = sp.id;
grant select on public.stock_overview to authenticated;

create or replace function public.dashboard(p_org uuid, p_outlet uuid default null, p_days int default 30)
returns jsonb language sql stable set search_path = public, pg_temp as $$
  with o as (select * from public.organisations where id = p_org),
  sp as (select * from public.stock_overview where org_id = p_org and is_active and item_status = 'active'
           and (p_outlet is null or outlet_id = p_outlet)),
  mv as (select * from public.stock_movements where org_id = p_org and (p_outlet is null or outlet_id = p_outlet)),
  win as (select * from mv where created_at >= now() - make_interval(days => p_days)),
  prev as (select * from mv where created_at >= now() - make_interval(days => p_days * 2)
             and created_at < now() - make_interval(days => p_days)),
  inc as (select * from public.incidents where org_id = p_org and (p_outlet is null or outlet_id = p_outlet)),
  flagged as (
    select cl.*, s.department_id, s.submitted_at from public.count_lines cl
      join public.count_sessions s on s.id = cl.session_id
     where s.org_id = p_org and s.status = 'submitted' and (p_outlet is null or s.outlet_id = p_outlet)
       and s.submitted_at >= now() - make_interval(days => p_days) and cl.is_flagged
  ),
  depts as (
    select d.id, d.name, d.outlet_id, ot.name as outlet_name
      from public.departments d join public.outlets ot on ot.id = d.outlet_id
     where d.org_id = p_org and d.is_active and (p_outlet is null or d.outlet_id = p_outlet)
       and exists (select 1 from sp where sp.department_id = d.id)
  ),
  days as (select generate_series((now() - make_interval(days => p_days - 1))::date, now()::date, '1 day')::date as day)
  select jsonb_build_object(
    'inventory_value', (select coalesce(sum(value), 0) from sp),
    'items', (select count(*) from sp),
    'low_stock', (select count(*) from sp where is_low),
    'purchases', (select coalesce(sum(total_value), 0) from win where movement_type in ('purchase_received','direct_purchase_received')),
    'purchases_prev', (select coalesce(sum(total_value), 0) from prev where movement_type in ('purchase_received','direct_purchase_received')),
    'wastage', (select coalesce(-sum(total_value), 0) from win where movement_type in ('wastage','breakage','consumption') and source_type = 'incident'),
    'wastage_prev', (select coalesce(-sum(total_value), 0) from prev where movement_type in ('wastage','breakage','consumption') and source_type = 'incident'),
    'usage', (select coalesce(-sum(total_value), 0) from win where movement_type = 'count_adjustment'),
    'unexplained', (select coalesce(sum(abs(round((variance_qty + coalesce(expected_usage, 0)) * avg_cost, 2))), 0) from flagged),
    'discrepancies', (select count(*) from flagged),
    'pending_approvals', (select count(*) from inc where status = 'pending_approval'),
    'pending_value', (select coalesce(sum(estimated_value), 0) from inc where status = 'pending_approval'),
    'open_counts', (select count(*) from public.count_sessions where org_id = p_org and status = 'in_progress' and (p_outlet is null or outlet_id = p_outlet)),
    'series', (
      select jsonb_agg(jsonb_build_object(
        'day', d.day,
        'value', (select coalesce(sum(total_value), 0) from mv where created_at < d.day + 1),
        'purchases', (select coalesce(sum(total_value), 0) from win where created_at::date = d.day and movement_type in ('purchase_received','direct_purchase_received')),
        'wastage', (select coalesce(-sum(total_value), 0) from win where created_at::date = d.day and source_type = 'incident')
      ) order by d.day) from days d),
    'departments', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', d.id, 'name', d.name, 'outlet', d.outlet_name,
        'value', (select coalesce(sum(value), 0) from sp where department_id = d.id),
        'items', (select count(*) from sp where department_id = d.id),
        'low', (select count(*) from sp where department_id = d.id and is_low),
        'last_count', (select max(submitted_at) from public.count_sessions where department_id = d.id and status = 'submitted'),
        'open_count', (select id from public.count_sessions where department_id = d.id and status = 'in_progress'),
        'wastage', (select coalesce(-sum(total_value), 0) from win where department_id = d.id and source_type = 'incident'),
        'unexplained', (select coalesce(sum(abs(round((variance_qty + coalesce(expected_usage, 0)) * avg_cost, 2))), 0) from flagged where department_id = d.id),
        'overdue', coalesce((select max(submitted_at) from public.count_sessions where department_id = d.id and status = 'submitted')
                     < now() - make_interval(days => (select count_overdue_days from o)), true)
      ) order by d.outlet_name, d.name), '[]') from depts d),
    'suppliers', (
      select coalesce(jsonb_agg(x order by (x->>'value')::numeric desc), '[]') from (
        select jsonb_build_object(
          'id', s.id, 'name', s.name,
          'deliveries', count(r.id),
          'value', coalesce(sum(r.invoice_total), 0),
          'mismatches', count(r.id) filter (where exists (select 1 from public.activity_events e where e.subject_id = r.id and e.event_type = 'receiving.mismatch')),
          'price_changes', (select count(*) from public.activity_events e join public.items i on i.id = e.subject_id
                             where e.event_type = 'supplier.price_changed' and i.default_supplier_id = s.id
                               and e.occurred_at >= now() - make_interval(days => p_days)),
          'last_delivery', max(r.posted_at)) as x
          from public.suppliers s
          join public.receipts r on r.supplier_id = s.id and r.status = 'posted'
               and r.posted_at >= now() - make_interval(days => p_days) and (p_outlet is null or r.outlet_id = p_outlet)
         where s.org_id = p_org
         group by s.id) t)
  )
$$;
grant execute on function public.dashboard to authenticated;
