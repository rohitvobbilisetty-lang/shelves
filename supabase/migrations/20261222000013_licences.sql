-- SHELVES · Licences: cafés are created by the platform admin, not by public sign-up.
-- A café whose licence is suspended or has run out keeps its data, but nobody in it can read or change anything.

-- ---------------------------------------------------------------------------
-- Platform admins (the people who sell licences). No API access to the table itself.
-- ---------------------------------------------------------------------------
create table public.platform_admins (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.platform_admins enable row level security;
revoke all on public.platform_admins from anon, authenticated;

create or replace function app.is_platform_admin()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.platform_admins where user_id = auth.uid())
$$;

-- ---------------------------------------------------------------------------
-- Licence on the organisation
-- ---------------------------------------------------------------------------
alter table public.organisations
  add column licence_status text not null default 'active' check (licence_status in ('active', 'suspended')),
  add column licensed_until date,
  add column licence_note   text check (licence_note is null or length(licence_note) <= 500);
grant select (licence_status, licensed_until) on public.organisations to authenticated;

-- Members can always read their own organisation's row (name, licence), so the app can explain a lockout.
create or replace function app.belongs_to(p_org uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.memberships m where m.user_id = auth.uid() and m.is_active and m.org_id = p_org)
$$;
grant execute on function app.belongs_to to authenticated;

create or replace function app.org_licensed(p_org uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.organisations o
     where o.id = p_org and o.licence_status = 'active'
       and (o.licensed_until is null or o.licensed_until >= (now() at time zone o.timezone)::date))
$$;

drop policy org_read on public.organisations;
create policy org_read on public.organisations for select using (app.belongs_to(id));

-- ---------------------------------------------------------------------------
-- Every scope check now also requires a live licence. All RLS policies and workflow
-- functions go through these, so a lapsed café is locked out everywhere at once.
-- ---------------------------------------------------------------------------
create or replace function app.can_view(p_org uuid, p_outlet uuid, p_dept uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select app.org_licensed(p_org) and exists (
    select 1 from public.memberships m
     where m.user_id = auth.uid() and m.is_active and m.org_id = p_org
       and (
         m.role = 'owner'
         or (m.role = 'manager' and m.outlet_id is null)
         or (m.role in ('manager','outlet_manager') and m.outlet_id = p_outlet)
         or (m.role in ('department_manager','staff') and m.department_id = p_dept)
       )
  )
$$;

create or replace function app.is_member(p_org uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select app.org_licensed(p_org) and exists (select 1 from public.memberships m
                  where m.user_id = auth.uid() and m.is_active and m.org_id = p_org)
$$;

create or replace function app.can_operate(p_dept uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.departments d
    join public.memberships m on m.org_id = d.org_id and m.user_id = auth.uid() and m.is_active
     where d.id = p_dept and app.org_licensed(d.org_id) and (
       m.role = 'owner'
       or (m.role = 'manager' and (m.outlet_id is null or m.outlet_id = d.outlet_id))
       or (m.role = 'outlet_manager' and m.outlet_id = d.outlet_id)
       or (m.role in ('department_manager','staff') and m.department_id = d.id)
     )
  )
$$;

create or replace function app.can_approve(p_dept uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.departments d
    join public.memberships m on m.org_id = d.org_id and m.user_id = auth.uid() and m.is_active
     where d.id = p_dept and app.org_licensed(d.org_id) and (
       m.role = 'owner'
       or (m.role = 'manager' and (m.outlet_id is null or m.outlet_id = d.outlet_id))
       or (m.role = 'outlet_manager' and m.outlet_id = d.outlet_id)
       or (m.role = 'department_manager' and m.department_id = d.id)
       or (m.role = 'staff' and m.department_id = d.id and m.can_approve)
     )
  )
$$;

create or replace function app.can_receive(p_dept uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select app.can_approve(p_dept) or exists (
    select 1 from public.memberships m
     where m.user_id = auth.uid() and m.is_active and m.department_id = p_dept and m.can_receive
       and app.org_licensed(m.org_id)
  )
$$;

create or replace function app.can_admin(p_org uuid, p_outlet uuid default null)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select app.org_licensed(p_org) and exists (
    select 1 from public.memberships m
     where m.user_id = auth.uid() and m.is_active and m.org_id = p_org and (
       m.role = 'owner'
       or (m.role = 'manager' and (m.outlet_id is null or m.outlet_id = p_outlet))
       or (p_outlet is not null and m.role = 'outlet_manager' and m.outlet_id = p_outlet)
     )
  )
$$;

-- notifications are personal, but a locked café's alerts are locked too
drop policy notif_read on public.notifications;
create policy notif_read on public.notifications for select using (user_id = auth.uid() and app.org_licensed(org_id));

-- ---------------------------------------------------------------------------
-- Creating a café: platform admins only, for a named owner
-- ---------------------------------------------------------------------------
drop function public.create_organisation(text, text, text, text[]);
create function public.create_organisation(
  p_name text, p_currency text default 'INR', p_outlet text default 'Main outlet',
  p_departments text[] default array['Coffee','Kitchen','Floor'],
  p_owner uuid default null, p_licensed_until date default null,
  p_locale text default 'en-IN', p_timezone text default 'Asia/Kolkata')
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_org uuid; v_outlet uuid; v_dept uuid; d text; v_owner uuid := coalesce(p_owner, auth.uid());
begin
  perform app.require(app.is_platform_admin(), 'Only SHELVES can create a new business');
  perform app.require(exists (select 1 from auth.users where id = v_owner), 'Owner account not found');
  perform app.require(exists (select 1 from pg_timezone_names where name = p_timezone), 'Unknown time zone');
  insert into public.organisations (name, currency_code, created_by, licensed_until, locale, timezone)
  values (trim(p_name), upper(coalesce(p_currency, 'INR')), auth.uid(), p_licensed_until, coalesce(p_locale, 'en-IN'), p_timezone)
  returning id into v_org;
  insert into public.memberships (org_id, user_id, role, created_by) values (v_org, v_owner, 'owner', auth.uid());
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
  perform app.log_activity(v_org, null, null, v_owner, 'organisation.created', 'organisation',
    'Organisation created: ' || trim(p_name), null, 'info', null, 'organisation', v_org, '{}', null, null,
    jsonb_build_object('currency', upper(coalesce(p_currency, 'INR'))), 'org.created:' || v_org);
  return v_org;
end $$;

-- Licence changes are logged in the café's own activity feed.
create or replace function public.set_licence(p_org uuid, p_status text, p_until date, p_note text default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare o public.organisations;
begin
  perform app.require(app.is_platform_admin(), 'Only SHELVES can change a licence');
  perform app.require(p_status in ('active', 'suspended'), 'Unknown licence status');
  update public.organisations set licence_status = p_status, licensed_until = p_until, licence_note = nullif(trim(p_note), '')
   where id = p_org returning * into o;
  if o.id is null then raise exception 'Business not found' using errcode = 'P0002'; end if;
  perform app.log_activity(p_org, null, null, auth.uid(), 'organisation.licence_changed', 'organisation',
    case when p_status = 'suspended' then 'Licence suspended'
         when p_until is not null then 'Licence active until ' || to_char(p_until, 'FMDD Mon YYYY')
         else 'Licence active' end,
    null, (case when p_status = 'suspended' then 'warning' else 'info' end)::public.activity_severity, null, 'organisation', p_org, '{}', null, null,
    jsonb_build_object('status', p_status, 'until', p_until), 'licence:' || gen_random_uuid());
end $$;

-- The admin console's list of cafés.
create or replace function public.admin_organisations()
returns table (id uuid, name text, currency_code text, created_at timestamptz, licence_status text, licensed_until date,
               licence_note text, licensed boolean, outlets bigint, people bigint, last_activity timestamptz, owners jsonb)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform app.require(app.is_platform_admin(), 'Not permitted');
  return query
  select o.id, o.name, o.currency_code::text, o.created_at, o.licence_status, o.licensed_until, o.licence_note,
         app.org_licensed(o.id),
         (select count(*) from public.outlets x where x.org_id = o.id and x.is_active),
         (select count(distinct m.user_id) from public.memberships m where m.org_id = o.id and m.is_active),
         (select max(e.occurred_at) from public.activity_events e where e.org_id = o.id),
         (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name, 'email', p.email) order by p.full_name), '[]')
            from public.memberships m join public.profiles p on p.id = m.user_id
           where m.org_id = o.id and m.is_active and m.role = 'owner')
    from public.organisations o order by o.name;
end $$;

-- People in one café, for the admin's support page.
create or replace function public.admin_members(p_org uuid)
returns table (user_id uuid, name text, email text, role public.member_role, covers text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform app.require(app.is_platform_admin(), 'Not permitted');
  return query
  select p.id, p.full_name, p.email, m.role, coalesce(d.name, ot.name, 'Every outlet')
    from public.memberships m join public.profiles p on p.id = m.user_id
    left join public.departments d on d.id = m.department_id
    left join public.outlets ot on ot.id = m.outlet_id
   where m.org_id = p_org and m.is_active
   order by m.role, p.full_name;
end $$;

-- May the current user manage the login of p_user in p_org (reset password, remove access)?
-- Owners manage everyone; other admins manage only people wholly inside their own scope, and never owners.
create or replace function public.can_manage_person(p_org uuid, p_user uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select p_user <> auth.uid()
     and exists (select 1 from public.memberships t where t.org_id = p_org and t.user_id = p_user and t.is_active)
     and (
       -- an owner manages everyone in the business
       (app.org_licensed(p_org) and exists (select 1 from public.memberships m where m.org_id = p_org and m.user_id = auth.uid()
                                             and m.is_active and m.role = 'owner'))
       -- a manager only people who are not owners and sit wholly inside what the manager administers
       or (not exists (select 1 from public.memberships t where t.org_id = p_org and t.user_id = p_user and t.is_active and t.role = 'owner')
           and not exists (select 1 from public.memberships t where t.org_id = p_org and t.user_id = p_user and t.is_active
                            and not app.can_admin(p_org, t.outlet_id)))
     )
$$;

-- May the current user add someone with this role and scope? (checked before an account is created)
create or replace function public.can_add_person(p_org uuid, p_role public.member_role, p_outlet uuid, p_department uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select app.can_admin(p_org, coalesce(p_outlet, (select outlet_id from public.departments where id = p_department and org_id = p_org)))
     and (p_role <> 'owner' or exists (select 1 from public.memberships where org_id = p_org and user_id = auth.uid()
                                        and role = 'owner' and is_active))
$$;

create or replace function public.remove_person(p_org uuid, p_user uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare n text;
begin
  perform app.require(public.can_manage_person(p_org, p_user), 'You can''t remove this person');
  update public.memberships set is_active = false where org_id = p_org and user_id = p_user and is_active;
  select full_name into n from public.profiles where id = p_user;
  perform app.log_activity(p_org, null, null, auth.uid(), 'organisation.member_removed', 'organisation',
    'Access removed: ' || coalesce(n, 'someone'), null, 'info', null, 'profile', p_user, '{}', null, null, '{}', 'member.removed:' || gen_random_uuid());
end $$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke execute on function public.create_organisation, public.set_licence, public.admin_organisations,
  public.admin_members, public.can_manage_person, public.can_add_person, public.remove_person from public, anon;
grant execute on function public.create_organisation, public.set_licence, public.admin_organisations,
  public.admin_members, public.can_manage_person, public.can_add_person, public.remove_person to authenticated;
-- RLS policies call org_licensed as the signed-in user; neither helper reveals anything sensitive
revoke execute on function app.is_platform_admin, app.org_licensed from public, anon;
grant execute on function app.is_platform_admin, app.org_licensed to authenticated;
create or replace function public.is_platform_admin()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$ select app.is_platform_admin() $$;
revoke execute on function public.is_platform_admin from public, anon;
grant execute on function public.is_platform_admin to authenticated;

-- ---------------------------------------------------------------------------
-- "Your own records" policies bypass the scope helpers, so they need the licence check themselves
-- ---------------------------------------------------------------------------
drop policy activity_read on public.activity_events;
create policy activity_read on public.activity_events for select using (
  (actor_id = auth.uid() and app.org_licensed(org_id)) or app.can_view(org_id, outlet_id, department_id));
drop policy inc_read on public.incidents;
create policy inc_read on public.incidents for select using (
  (reported_by = auth.uid() and app.org_licensed(org_id)) or app.can_view(org_id, outlet_id, department_id));
drop policy doc_read on public.documents;
create policy doc_read on public.documents for select using (
  (uploaded_by = auth.uid() and app.org_licensed(org_id)) or app.can_view(org_id, outlet_id, department_id));
drop policy doc_update on public.documents;
create policy doc_update on public.documents for update using (uploaded_by = auth.uid() and extraction is null and app.org_licensed(org_id))
  with check (uploaded_by = auth.uid());
drop policy rcpt_read on public.receipts;
create policy rcpt_read on public.receipts for select using (
  (created_by = auth.uid() and app.org_licensed(org_id)) or app.can_view(org_id, outlet_id, department_id));
drop policy rl_read on public.receipt_lines;
create policy rl_read on public.receipt_lines for select using (exists (
  select 1 from public.receipts r where r.id = receipt_id
     and ((r.created_by = auth.uid() and app.org_licensed(r.org_id)) or app.can_view(r.org_id, r.outlet_id, r.department_id))));
