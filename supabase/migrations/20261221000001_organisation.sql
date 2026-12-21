-- SHELVES · Module: Organisations, outlets, departments, locations, memberships
-- Hierarchy: Organisation → Outlet → Department → Inventory Location → Items

create extension if not exists pgcrypto;

create schema if not exists app;          -- private helpers, not exposed through the API
revoke all on schema app from public;
grant usage on schema app to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type public.member_role as enum (
  'owner',               -- everything in the organisation
  'manager',             -- organisation-wide, or a single outlet when outlet_id is set
  'outlet_manager',      -- one outlet
  'department_manager',  -- one department
  'staff'                -- one department, operational actions only
);

create type public.location_kind as enum (
  'refrigerator', 'freezer', 'shelf', 'counter', 'storage_room',
  'bar', 'kitchen', 'central_store', 'cabinet', 'other'
);

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.organisations (
  id             uuid primary key default gen_random_uuid(),
  name           text not null check (length(trim(name)) between 1 and 120),
  currency_code  char(3) not null default 'INR' check (currency_code ~ '^[A-Z]{3}$'),
  locale         text not null default 'en-IN',
  timezone       text not null default 'Asia/Kolkata',
  costing_method text not null default 'weighted_average' check (costing_method in ('weighted_average')),
  -- Policy knobs (all in the organisation's currency)
  incident_approval_threshold numeric(14,2) not null default 2000 check (incident_approval_threshold >= 0),
  count_variance_pct          numeric(6,2)  not null default 10   check (count_variance_pct >= 0),
  count_variance_value        numeric(14,2) not null default 500  check (count_variance_value >= 0),
  count_overdue_days          int           not null default 7    check (count_overdue_days > 0),
  created_at     timestamptz not null default now(),
  created_by     uuid references auth.users(id)
);

create table public.outlets (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references public.organisations(id) on delete restrict,
  name       text not null check (length(trim(name)) between 1 and 120),
  code       text,
  address    text,
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  unique (org_id, name),
  unique (id, org_id)
);

create table public.departments (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references public.organisations(id) on delete restrict,
  outlet_id  uuid not null,
  name       text not null check (length(trim(name)) between 1 and 80),
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  foreign key (outlet_id, org_id) references public.outlets(id, org_id),
  unique (outlet_id, name),
  unique (id, org_id),
  unique (id, outlet_id)
);

create table public.locations (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references public.organisations(id) on delete restrict,
  outlet_id     uuid not null,
  department_id uuid not null,
  name          text not null check (length(trim(name)) between 1 and 80),
  kind          public.location_kind not null default 'shelf',
  sort_order    int not null default 0,
  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  foreign key (department_id, org_id) references public.departments(id, org_id),
  foreign key (department_id, outlet_id) references public.departments(id, outlet_id),
  unique (department_id, name),
  unique (id, org_id)
);

create table public.profiles (
  id         uuid primary key references auth.users(id) on delete cascade,
  full_name  text not null default '',
  email      text,
  created_at timestamptz not null default now()
);

create table public.memberships (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references public.organisations(id) on delete restrict,
  user_id       uuid not null references auth.users(id) on delete cascade,
  role          public.member_role not null,
  outlet_id     uuid references public.outlets(id),
  department_id uuid references public.departments(id),
  can_receive   boolean not null default false,  -- staff may be authorised to receive deliveries
  can_approve   boolean not null default false,  -- extra approval right for a department manager / staff
  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  created_by    uuid references auth.users(id),
  -- Shape of a membership must match its role
  constraint membership_scope check (
    case role
      when 'owner'              then outlet_id is null and department_id is null
      when 'manager'            then department_id is null
      when 'outlet_manager'     then outlet_id is not null and department_id is null
      when 'department_manager' then department_id is not null
      when 'staff'              then department_id is not null
    end
  )
);
create unique index memberships_unique_scope
  on public.memberships (org_id, user_id, role,
    coalesce(outlet_id, '00000000-0000-0000-0000-000000000000'),
    coalesce(department_id, '00000000-0000-0000-0000-000000000000'));
create index on public.memberships (user_id) where is_active;

-- department-scoped memberships always carry their outlet so scope checks are one lookup
create or replace function app.membership_fill_outlet() returns trigger
language plpgsql as $$
begin
  if new.department_id is not null then
    select outlet_id into new.outlet_id from public.departments
     where id = new.department_id and org_id = new.org_id;
    if new.outlet_id is null then
      raise exception 'Department does not belong to this organisation' using errcode = '23503';
    end if;
  end if;
  if new.outlet_id is not null and not exists
     (select 1 from public.outlets where id = new.outlet_id and org_id = new.org_id) then
    raise exception 'Outlet does not belong to this organisation' using errcode = '23503';
  end if;
  return new;
end $$;
create trigger membership_fill_outlet before insert or update on public.memberships
  for each row execute function app.membership_fill_outlet();

-- profile row for every auth user
create or replace function app.handle_new_user() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.profiles (id, full_name, email)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)), new.email)
  on conflict (id) do nothing;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function app.handle_new_user();

-- ---------------------------------------------------------------------------
-- Scope helpers (used by RLS and by every RPC)
-- ---------------------------------------------------------------------------

-- Can the current user SEE records at (org, outlet, department)?
-- outlet/department may be null for records that sit higher in the hierarchy.
create or replace function app.can_view(p_org uuid, p_outlet uuid, p_dept uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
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

-- Is the current user a member of the organisation at all?
create or replace function app.is_member(p_org uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.memberships m
                  where m.user_id = auth.uid() and m.is_active and m.org_id = p_org)
$$;

-- Can the current user OPERATE (count, report) in a department?
create or replace function app.can_operate(p_dept uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.departments d
    join public.memberships m on m.org_id = d.org_id and m.user_id = auth.uid() and m.is_active
     where d.id = p_dept and (
       m.role = 'owner'
       or (m.role = 'manager' and (m.outlet_id is null or m.outlet_id = d.outlet_id))
       or (m.role = 'outlet_manager' and m.outlet_id = d.outlet_id)
       or (m.role in ('department_manager','staff') and m.department_id = d.id)
     )
  )
$$;

-- Can the current user APPROVE / MANAGE stock in a department?
create or replace function app.can_approve(p_dept uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.departments d
    join public.memberships m on m.org_id = d.org_id and m.user_id = auth.uid() and m.is_active
     where d.id = p_dept and (
       m.role = 'owner'
       or (m.role = 'manager' and (m.outlet_id is null or m.outlet_id = d.outlet_id))
       or (m.role = 'outlet_manager' and m.outlet_id = d.outlet_id)
       or (m.role = 'department_manager' and m.department_id = d.id)
       or (m.role = 'staff' and m.department_id = d.id and m.can_approve)
     )
  )
$$;

-- Can the current user RECEIVE deliveries into a department?
create or replace function app.can_receive(p_dept uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select app.can_approve(p_dept) or exists (
    select 1 from public.memberships m
     where m.user_id = auth.uid() and m.is_active and m.department_id = p_dept and m.can_receive
  )
$$;

-- Can the current user configure the organisation (catalogue, structure, members)?
create or replace function app.can_admin(p_org uuid, p_outlet uuid default null)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.memberships m
     where m.user_id = auth.uid() and m.is_active and m.org_id = p_org and (
       m.role = 'owner'
       or (m.role = 'manager' and (m.outlet_id is null or m.outlet_id = p_outlet))
       or (p_outlet is not null and m.role = 'outlet_manager' and m.outlet_id = p_outlet)
     )
  )
$$;

create or replace function app.require(p_ok boolean, p_message text default 'Not permitted')
returns void language plpgsql immutable as $$
begin
  if not coalesce(p_ok, false) then
    raise exception '%', p_message using errcode = '42501';
  end if;
end $$;

grant execute on all functions in schema app to authenticated, service_role;
