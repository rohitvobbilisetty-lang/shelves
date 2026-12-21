-- SHELVES · Module 6: Universal activity feed + notifications
--
-- The activity stream is NOT the ledger. stock_movements is the authoritative record of
-- quantities and value; activity_events is the human-readable, append-only narrative that
-- the workflows emit as they run. Both are append-only; corrections create new rows.



create type public.activity_severity as enum ('info', 'notice', 'warning', 'critical');

create table public.activity_events (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid not null references public.organisations(id),
  outlet_id        uuid references public.outlets(id),
  department_id    uuid references public.departments(id),
  actor_id         uuid references auth.users(id),
  event_type       text not null,        -- e.g. count.submitted, incident.reported
  category         text not null check (category in (
                     'count','adjustment','incident','receiving','purchasing','transfer',
                     'approval','catalogue','supplier','asset','organisation')),
  title            text not null,
  description      text,
  item_ids         uuid[] not null default '{}',
  movement_id      uuid,                 -- primary related ledger movement, if one
  document_id      uuid,                 -- invoice / photo document, if one
  subject_type     text,                 -- the record this event links to
  subject_id       uuid,
  status           text,                 -- status of the subject at the time of the event
  severity         public.activity_severity not null default 'info',
  metadata         jsonb not null default '{}',
  corrects_event_id uuid references public.activity_events(id),
  idempotency_key  text not null,
  occurred_at      timestamptz not null default clock_timestamp(),
  search           tsvector generated always as (
                     to_tsvector('simple', coalesce(title,'') || ' ' || coalesce(description,'') || ' ' || event_type)
                   ) stored,
  unique (org_id, idempotency_key)
);
create index activity_feed_idx on public.activity_events (org_id, occurred_at desc);
create index activity_outlet_idx on public.activity_events (outlet_id, occurred_at desc);
create index activity_dept_idx on public.activity_events (department_id, occurred_at desc);
create index activity_subject_idx on public.activity_events (subject_type, subject_id);
create index activity_items_idx on public.activity_events using gin (item_ids);
create index activity_search_idx on public.activity_events using gin (search);

create table public.notification_rules (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references public.organisations(id),
  event_type   text,                       -- null = any event type …
  min_severity public.activity_severity not null default 'warning',  -- … at or above this severity
  notify_roles public.member_role[] not null default '{owner,manager,outlet_manager,department_manager}',
  is_enabled   boolean not null default true,
  created_at   timestamptz not null default now()
);

create table public.notifications (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references public.organisations(id),
  user_id    uuid not null references auth.users(id) on delete cascade,
  event_id   uuid not null references public.activity_events(id),
  title      text not null,
  body       text,
  severity   public.activity_severity not null,
  read_at    timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, event_id)
);
create index on public.notifications (user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Append-only guard, shared with the ledger
-- ---------------------------------------------------------------------------
create or replace function app.forbid_mutation() returns trigger language plpgsql as $$
begin
  raise exception '% is append-only: % is not allowed. Create a correcting record instead.',
    tg_table_name, lower(tg_op) using errcode = '42501';
end $$;

create trigger activity_append_only before update or delete on public.activity_events
  for each row execute function app.forbid_mutation();
create trigger activity_no_truncate before truncate on public.activity_events
  for each statement execute function app.forbid_mutation();

-- notifications: only read_at may change
create or replace function app.notification_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'notifications cannot be deleted' using errcode = '42501';
  end if;
  if (new.id, new.user_id, new.event_id, new.title, new.severity)
     is distinct from (old.id, old.user_id, old.event_id, old.title, old.severity) then
    raise exception 'only read state of a notification can change' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger notification_guard before update or delete on public.notifications
  for each row execute function app.notification_guard();

-- ---------------------------------------------------------------------------
-- Emit an event (idempotent). Returns the event id, existing or new.
-- ---------------------------------------------------------------------------
-- Human-readable numbers for event text. Events are written once and never edited,
-- so their wording has to be right at the moment they are logged.
create or replace function app.fmt_num(p numeric) returns text
language sql immutable as $$
  select case when p is null then '—'
              else regexp_replace(to_char(p, 'FM999G999G999G990D9999'), '\.$', '') end
$$;

create or replace function app.fmt_money(p_org uuid, p numeric) returns text
language sql stable as $$
  select case when p is null then '—' else
    coalesce((select case currency_code when 'INR' then '₹' when 'USD' then '$' when 'EUR' then '€' when 'GBP' then '£'
                  when 'JPY' then '¥' when 'AUD' then 'A$' when 'SGD' then 'S$' else currency_code || ' ' end
              from public.organisations where id = p_org), '')
    || case when abs(p) >= 100 then to_char(round(p), 'FM999G999G999G990')
            else to_char(p, 'FM999G990D00') end
  end
$$;

create or replace function app.log_activity(
  p_org uuid, p_outlet uuid, p_dept uuid, p_actor uuid,
  p_event_type text, p_category text, p_title text, p_description text,
  p_severity public.activity_severity, p_status text,
  p_subject_type text, p_subject_id uuid,
  p_item_ids uuid[] default '{}', p_movement_id uuid default null, p_document_id uuid default null,
  p_metadata jsonb default '{}', p_idempotency_key text default null, p_corrects uuid default null
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_key text;
begin
  v_key := coalesce(p_idempotency_key, p_event_type || ':' || coalesce(p_subject_id::text, gen_random_uuid()::text));
  insert into public.activity_events (org_id, outlet_id, department_id, actor_id, event_type, category,
      title, description, item_ids, movement_id, document_id, subject_type, subject_id, status, severity,
      metadata, corrects_event_id, idempotency_key)
  values (p_org, p_outlet, p_dept, p_actor, p_event_type, p_category, p_title, p_description,
      coalesce(p_item_ids, '{}'), p_movement_id, p_document_id, p_subject_type, p_subject_id, p_status,
      p_severity, coalesce(p_metadata, '{}'), p_corrects, v_key)
  on conflict (org_id, idempotency_key) do nothing
  returning id into v_id;
  if v_id is null then
    select id into v_id from public.activity_events where org_id = p_org and idempotency_key = v_key;
  end if;
  return v_id;
end $$;

-- Does a given user's membership cover (org, outlet, department)?
create or replace function app.user_covers(p_user uuid, p_roles public.member_role[],
  p_org uuid, p_outlet uuid, p_dept uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.memberships m
     where m.user_id = p_user and m.is_active and m.org_id = p_org and m.role = any(p_roles)
       and (
         m.role = 'owner'
         or (m.role = 'manager' and (m.outlet_id is null or m.outlet_id = p_outlet))
         or (m.role = 'outlet_manager' and m.outlet_id = p_outlet)
         or (m.role in ('department_manager','staff') and m.department_id = p_dept
             and (m.role <> 'staff' or m.can_approve))
       )
  )
$$;

-- Fan out notifications according to the organisation's rules. Routine events produce none.
create or replace function app.fan_out_notifications() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.notifications (org_id, user_id, event_id, title, body, severity)
  select distinct new.org_id, m.user_id, new.id, new.title, new.description, new.severity
    from public.notification_rules r
    join public.memberships m on m.org_id = r.org_id and m.is_active and m.role = any(r.notify_roles)
   where r.org_id = new.org_id and r.is_enabled
     and (r.event_type is null or r.event_type = new.event_type)
     and new.severity >= r.min_severity
     and m.user_id is distinct from new.actor_id
     and app.user_covers(m.user_id, r.notify_roles, new.org_id, new.outlet_id, new.department_id)
  on conflict (user_id, event_id) do nothing;
  return null;
end $$;
create trigger activity_notify after insert on public.activity_events
  for each row execute function app.fan_out_notifications();

-- Default rules for a new organisation: warnings and above to managers in scope,
-- plus every approval request regardless of severity.
create or replace function app.seed_notification_rules(p_org uuid) returns void
language sql security definer set search_path = public, pg_temp as $$
  insert into public.notification_rules (org_id, event_type, min_severity, notify_roles) values
    (p_org, null, 'warning', '{owner,manager,outlet_manager,department_manager}'),
    (p_org, 'approval.requested', 'info', '{owner,manager,outlet_manager,department_manager,staff}');
$$;
