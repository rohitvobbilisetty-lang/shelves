-- Activity feed with the CURRENT state of the record each event links to. Events are
-- immutable; their subject (an incident, a count, a receipt) moves on. The feed shows both.
create or replace view public.activity_feed with (security_invoker = true) as
select e.*,
       case e.subject_type
         when 'incident' then (select status from public.incidents where id = e.subject_id)
         when 'count_session' then (select status from public.count_sessions where id = e.subject_id)
         when 'receipt' then (select status from public.receipts where id = e.subject_id)
         when 'purchase_order' then (select status from public.purchase_orders where id = e.subject_id)
       end as current_status,
       p.full_name as actor_name,
       o.name as outlet_name,
       d.name as department_name
  from public.activity_events e
  left join public.profiles p on p.id = e.actor_id
  left join public.outlets o on o.id = e.outlet_id
  left join public.departments d on d.id = e.department_id;
grant select on public.activity_feed to authenticated;
