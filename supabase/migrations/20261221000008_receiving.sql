-- SHELVES · Purchasing, invoice documents, goods receiving
--
-- Pipeline (each step is separate and replaceable):
--   1. document upload        → documents            (original preserved, sha256 for duplicate files)
--   2. AI extraction          → documents.extraction (raw JSON, provider + model recorded)
--   3. receipt draft          → receipts / receipt_lines (editable; OCR corrections live here)
--   4. SKU matching           → receipt_lines.match_* (suggestions only, with confidence)
--   5. human verification     → match_status = confirmed, received_qty entered
--   6. posting                → app.post_movement   (ONLY here does stock change)
--
-- Invoice qty ≠ received qty. Only received_qty − damaged_qty enters stock.

create extension if not exists pg_trgm with schema extensions;

create table public.purchase_orders (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references public.organisations(id),
  outlet_id     uuid not null references public.outlets(id),
  department_id uuid not null references public.departments(id),
  supplier_id   uuid not null references public.suppliers(id),
  po_number     text not null,
  status        text not null default 'sent' check (status in ('draft','sent','partially_received','received','closed','cancelled')),
  expected_on   date,
  notes         text,
  created_by    uuid references auth.users(id),
  created_at    timestamptz not null default now(),
  unique (org_id, po_number)
);

create table public.purchase_order_lines (
  id             uuid primary key default gen_random_uuid(),
  po_id          uuid not null references public.purchase_orders(id),
  org_id         uuid not null references public.organisations(id),
  item_id        uuid not null references public.items(id),
  stock_point_id uuid not null references public.stock_points(id),
  ordered_qty    numeric(18,4) not null check (ordered_qty > 0),   -- stock units
  unit_price     numeric(14,4) not null check (unit_price >= 0),   -- per stock unit
  unique (po_id, item_id, stock_point_id)
);

create table public.documents (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references public.organisations(id),
  outlet_id     uuid references public.outlets(id),
  department_id uuid references public.departments(id),
  kind          text not null default 'invoice' check (kind in ('invoice','delivery_note','credit_note')),
  storage_path  text not null,
  mime_type     text not null,
  sha256        text not null,
  status        text not null default 'uploaded' check (status in ('uploaded','extracted','failed')),
  provider      text,
  model         text,
  extraction    jsonb,             -- raw extractor output, never edited
  extraction_error text,
  extracted_at  timestamptz,
  uploaded_by   uuid not null references auth.users(id),
  uploaded_at   timestamptz not null default now(),
  unique (org_id, sha256)
);

create table public.receipts (
  id             uuid primary key default gen_random_uuid(),
  org_id         uuid not null references public.organisations(id),
  outlet_id      uuid not null references public.outlets(id),
  department_id  uuid not null references public.departments(id),
  document_id    uuid references public.documents(id),
  supplier_id    uuid references public.suppliers(id),
  supplier_name_raw text,
  po_id          uuid references public.purchase_orders(id),
  invoice_number text,
  invoice_number_norm text generated always as (upper(regexp_replace(coalesce(invoice_number,''), '[^A-Za-z0-9]', '', 'g'))) stored,
  invoice_date   date,
  subtotal       numeric(16,2),
  discount_total numeric(16,2),
  tax_total      numeric(16,2),
  invoice_total  numeric(16,2),
  status         text not null default 'draft' check (status in ('draft','posted','cancelled')),
  created_by     uuid not null references auth.users(id),
  created_at     timestamptz not null default now(),
  posted_by      uuid references auth.users(id),
  posted_at      timestamptz,
  note           text
);
-- the same supplier invoice can only be received once
create unique index receipts_no_duplicate_invoice on public.receipts (org_id, supplier_id, invoice_number_norm)
  where status <> 'cancelled' and supplier_id is not null and invoice_number_norm <> '';
create index on public.receipts (org_id, created_at desc);

create table public.receipt_lines (
  id                uuid primary key default gen_random_uuid(),
  receipt_id        uuid not null references public.receipts(id),
  org_id            uuid not null references public.organisations(id),
  line_no           int not null,
  description       text not null,          -- as printed by the supplier
  supplier_sku      text,
  invoice_qty       numeric(18,4),
  invoice_unit      text,
  unit_price        numeric(14,4),
  discount          numeric(14,2) not null default 0,
  tax_rate          numeric(6,3),
  tax_amount        numeric(14,2),
  line_total        numeric(16,2),
  -- matching (suggestion until confirmed by a person)
  item_id           uuid references public.items(id),
  stock_point_id    uuid references public.stock_points(id),
  match_confidence  numeric(4,3) check (match_confidence between 0 and 1),
  match_source      text check (match_source in ('memory','sku','similarity','ai','manual')),
  match_reason      text,
  match_status      text not null default 'unmatched' check (match_status in ('unmatched','suggested','confirmed','not_stocked')),
  units_per_invoice_unit numeric(18,6) not null default 1 check (units_per_invoice_unit > 0),
  -- purchase order comparison
  po_line_id        uuid references public.purchase_order_lines(id),
  -- physical verification (stock units)
  received_qty      numeric(18,4) check (received_qty is null or received_qty >= 0),
  damaged_qty       numeric(18,4) not null default 0 check (damaged_qty >= 0),
  is_substitution   boolean not null default false,
  note              text,
  movement_id       uuid references public.stock_movements(id),
  unique (receipt_id, line_no),
  check (received_qty is null or damaged_qty <= received_qty)
);

-- receipt lines are editable only while the receipt is a draft
create or replace function app.receipt_line_guard() returns trigger language plpgsql as $$
declare v_status text;
begin
  select status into v_status from public.receipts where id = coalesce(new.receipt_id, old.receipt_id);
  if v_status <> 'draft' and current_setting('shelves.posting_receipt', true) is distinct from 'on' then
    raise exception 'This receipt is %; it can no longer be edited', v_status using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;
create trigger receipt_line_guard before update or delete on public.receipt_lines
  for each row execute function app.receipt_line_guard();

create or replace function app.receipt_guard() returns trigger language plpgsql as $$
begin
  if old.status <> 'draft' and current_setting('shelves.posting_receipt', true) is distinct from 'on' then
    raise exception 'This receipt is %; it can no longer be edited', old.status using errcode = '42501';
  end if;
  return new;
end $$;
create trigger receipt_guard before update on public.receipts
  for each row execute function app.receipt_guard();

create trigger documents_no_delete before delete on public.documents
  for each row execute function app.forbid_mutation();

-- ---------------------------------------------------------------------------
-- Matching support: candidate SKUs for a supplier description (lexical stage).
-- The AI stage re-ranks these; it never sees items outside the organisation.
-- ---------------------------------------------------------------------------
create or replace function public.match_candidates(p_org uuid, p_supplier uuid, p_description text, p_limit int default 8)
returns table (item_id uuid, sku text, name text, stock_unit text, purchase_unit text, purchase_factor numeric,
               similarity real, memory boolean, memory_units numeric)
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
begin
  perform app.require(app.is_member(p_org), 'Not permitted');
  return query
  with mem as (
    select si.item_id, si.units_per_invoice_unit, 1.0::real as sim
      from public.supplier_items si
     where si.org_id = p_org and si.supplier_id = p_supplier
       and lower(si.supplier_description) = lower(trim(p_description))
  ), lex as (
    select i.id as item_id,
           greatest(extensions.similarity(lower(i.name), lower(p_description)),
                    extensions.word_similarity(lower(i.name), lower(p_description)),
                    coalesce((select max(extensions.similarity(lower(si.supplier_description), lower(p_description)))
                                from public.supplier_items si where si.item_id = i.id), 0))::real as sim
      from public.items i
     where i.org_id = p_org and i.status = 'active'
  )
  select i.id, i.sku, i.name, i.stock_unit, i.purchase_unit, i.purchase_factor,
         greatest(coalesce(m.sim, 0), l.sim)::real, m.item_id is not null, m.units_per_invoice_unit
    from lex l join public.items i on i.id = l.item_id
    left join mem m on m.item_id = i.id
   order by (m.item_id is not null) desc, l.sim desc
   limit p_limit;
end $$;

-- ---------------------------------------------------------------------------
-- Duplicate check used before a receipt is created and again at posting
-- ---------------------------------------------------------------------------
create or replace function public.find_duplicate_invoice(p_org uuid, p_supplier uuid, p_invoice_number text,
  p_invoice_date date default null, p_total numeric default null, p_exclude uuid default null)
returns table (receipt_id uuid, invoice_number text, status text, posted_at timestamptz, reason text)
language sql stable security definer set search_path = public, pg_temp as $$
  select r.id, r.invoice_number, r.status, r.posted_at,
         case when r.invoice_number_norm = upper(regexp_replace(coalesce(p_invoice_number,''), '[^A-Za-z0-9]', '', 'g'))
              then 'Same supplier and invoice number'
              else 'Same supplier, date and total' end
    from public.receipts r
   where app.is_member(p_org) and r.org_id = p_org and r.supplier_id = p_supplier and r.status <> 'cancelled'
     and (p_exclude is null or r.id <> p_exclude)
     and (
       (coalesce(p_invoice_number,'') <> '' and
        r.invoice_number_norm = upper(regexp_replace(p_invoice_number, '[^A-Za-z0-9]', '', 'g')))
       or (p_invoice_date is not null and p_total is not null and r.invoice_date = p_invoice_date and r.invoice_total = p_total)
     )
$$;

-- Outstanding quantities on a PO (ordered − already received on posted receipts)
create or replace view public.purchase_order_progress with (security_invoker = true) as
select pol.id as po_line_id, pol.po_id, pol.org_id, pol.item_id, pol.stock_point_id, pol.ordered_qty, pol.unit_price,
       coalesce(sum(rl.received_qty - rl.damaged_qty) filter (where r.status = 'posted'), 0) as received_qty,
       greatest(pol.ordered_qty - coalesce(sum(rl.received_qty - rl.damaged_qty) filter (where r.status = 'posted'), 0), 0) as outstanding_qty
  from public.purchase_order_lines pol
  left join public.receipt_lines rl on rl.po_line_id = pol.id
  left join public.receipts r on r.id = rl.receipt_id
 group by pol.id;

-- ---------------------------------------------------------------------------
-- Posting a receipt
-- ---------------------------------------------------------------------------
create or replace function public.post_receipt(p_receipt uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r public.receipts; d public.departments; sup public.suppliers; po public.purchase_orders;
  l record; m public.stock_movements;
  v_good numeric; v_cost numeric; v_invoice_stock numeric;
  v_lines int := 0; v_value numeric := 0;
  v_issues jsonb := '[]'; v_item_ids uuid[] := '{}';
  v_outstanding numeric; v_event uuid; v_dup record;
begin
  select * into r from public.receipts where id = p_receipt for update;
  if not found then raise exception 'Receipt not found' using errcode = 'P0002'; end if;
  perform app.require(app.can_receive(r.department_id), 'You are not authorised to receive deliveries here');
  if r.status <> 'draft' then raise exception 'This receipt is already %', r.status using errcode = '40001'; end if;
  if r.supplier_id is null then raise exception 'Choose the supplier before posting' using errcode = '22023'; end if;
  if coalesce(r.invoice_number, '') = '' then raise exception 'Enter the invoice number before posting' using errcode = '22023'; end if;

  -- hard stop on the same supplier + invoice number; date/total look-alikes are shown as a warning in the UI
  select * into v_dup from public.find_duplicate_invoice(r.org_id, r.supplier_id, r.invoice_number, null, null, r.id) limit 1;
  if found then
    raise exception 'Duplicate invoice: % (%). It has already been entered.', v_dup.invoice_number, v_dup.reason using errcode = '23505';
  end if;

  if exists (select 1 from public.receipt_lines where receipt_id = r.id and match_status in ('unmatched','suggested')) then
    raise exception 'Every line must be confirmed against an item, or marked as not stocked' using errcode = '22023';
  end if;
  if exists (select 1 from public.receipt_lines where receipt_id = r.id and match_status = 'confirmed' and received_qty is null) then
    raise exception 'Enter the quantity physically received for every line' using errcode = '22023';
  end if;
  if not exists (select 1 from public.receipt_lines where receipt_id = r.id and match_status = 'confirmed') then
    raise exception 'Nothing to receive' using errcode = '22023';
  end if;

  select * into d from public.departments where id = r.department_id;
  select * into sup from public.suppliers where id = r.supplier_id;
  perform set_config('shelves.posting_receipt', 'on', true);

  for l in
    select rl.*, i.name as item_name, i.stock_unit as item_unit, i.purchase_factor, sp.department_id as sp_dept, sp.item_id as sp_item, sp.org_id as sp_org, pol.ordered_qty as po_ordered
      from public.receipt_lines rl
      join public.items i on i.id = rl.item_id
      join public.stock_points sp on sp.id = rl.stock_point_id
      left join public.purchase_order_lines pol on pol.id = rl.po_line_id
     where rl.receipt_id = r.id and rl.match_status = 'confirmed'
     order by rl.line_no
  loop
    if l.sp_item <> l.item_id or l.sp_org <> r.org_id then
      raise exception 'Line % points at the wrong stock location for %', l.line_no, l.item_name using errcode = '22023';
    end if;
    if l.sp_dept <> r.department_id then
      perform app.require(app.can_receive(l.sp_dept), 'You cannot receive into ' || l.item_name || '''s department');
    end if;
    v_lines := v_lines + 1;
    v_good := l.received_qty - l.damaged_qty;
    v_invoice_stock := coalesce(l.invoice_qty, 0) * l.units_per_invoice_unit;
    -- valuation: net line amount excluding recoverable tax, per stock unit invoiced
    v_cost := case when v_invoice_stock > 0 and l.line_total is not null
                     then (l.line_total - coalesce(l.tax_amount, 0)) / v_invoice_stock
                   when l.unit_price is not null then l.unit_price / l.units_per_invoice_unit
                   else null end;
    if v_cost is not null and v_cost < 0 then v_cost := 0; end if;

    m := null;
    if v_good > 0 then
      m := app.post_movement(l.stock_point_id,
             case when r.po_id is null then 'direct_purchase_received' else 'purchase_received' end::public.movement_type,
             v_good, v_cost, 'receipt', r.id, 'Invoice ' || r.invoice_number, auth.uid(), 'receipt-line:' || l.id,
             l.received_qty, l.invoice_unit);
      update public.receipt_lines set movement_id = m.id where id = l.id;
      v_value := v_value + m.total_value;
      v_item_ids := v_item_ids || l.item_id;
    end if;

    if v_invoice_stock <> l.received_qty or l.damaged_qty > 0 or l.is_substitution
       or (l.po_ordered is not null and l.received_qty < l.po_ordered) then
      v_issues := v_issues || jsonb_build_object('item_id', l.item_id, 'name', l.item_name, 'unit', l.item_unit,
        'invoiced', v_invoice_stock, 'received', l.received_qty, 'damaged', l.damaged_qty,
        'ordered', l.po_ordered, 'substitution', l.is_substitution,
        'kind', case when l.is_substitution then 'substitution'
                     when l.damaged_qty > 0 then 'damaged'
                     when l.received_qty < v_invoice_stock then 'short'
                     when l.received_qty > v_invoice_stock then 'excess'
                     else 'short_vs_order' end,
        'note', l.note);
    end if;

    -- learn the supplier's description for next time
    insert into public.supplier_items (org_id, supplier_id, item_id, supplier_description, supplier_sku, invoice_unit,
                                       units_per_invoice_unit, last_unit_price)
    values (r.org_id, r.supplier_id, l.item_id, trim(l.description), l.supplier_sku, l.invoice_unit,
            l.units_per_invoice_unit, l.unit_price)
    on conflict (supplier_id, supplier_description) do update set
      item_id = excluded.item_id, units_per_invoice_unit = excluded.units_per_invoice_unit,
      last_unit_price = excluded.last_unit_price, supplier_sku = coalesce(excluded.supplier_sku, supplier_items.supplier_sku),
      confirmed_count = supplier_items.confirmed_count + 1, last_confirmed_at = now();

    -- keep the catalogue's last purchase price current (logged by the item trigger)
    if v_cost is not null then
      update public.items set purchase_price = round(v_cost * purchase_factor, 4)
       where id = l.item_id and purchase_price is distinct from round(v_cost * purchase_factor, 4);
    end if;
  end loop;

  update public.receipts set status = 'posted', posted_by = auth.uid(), posted_at = now() where id = r.id;

  -- purchase order progress
  if r.po_id is not null then
    select coalesce(sum(outstanding_qty), 0) into v_outstanding from public.purchase_order_progress where po_id = r.po_id;
    update public.purchase_orders set status = case when v_outstanding > 0 then 'partially_received' else 'received' end
     where id = r.po_id;
    select * into po from public.purchase_orders where id = r.po_id;
  end if;

  v_event := app.log_activity(r.org_id, r.outlet_id, r.department_id, auth.uid(), 'receiving.posted', 'receiving',
    'Delivery received from ' || sup.name,
    'Invoice ' || r.invoice_number || ', ' || v_lines || ' line' || case when v_lines = 1 then '' else 's' end ||
      case when jsonb_array_length(v_issues) > 0 then ', ' || jsonb_array_length(v_issues) || ' discrepanc' ||
        case when jsonb_array_length(v_issues) = 1 then 'y' else 'ies' end else '' end,
    'info', 'posted', 'receipt', r.id, v_item_ids, null, r.document_id,
    jsonb_build_object('value', v_value, 'invoice_total', r.invoice_total, 'lines', v_lines, 'po_id', r.po_id,
                       'po_number', po.po_number, 'supplier_id', r.supplier_id),
    'receiving.posted:' || r.id);

  if jsonb_array_length(v_issues) > 0 then
    perform app.log_activity(r.org_id, r.outlet_id, r.department_id, auth.uid(), 'receiving.mismatch', 'receiving',
      'Delivery mismatch from ' || sup.name,
      (select string_agg((x->>'name') || ' ' || case x->>'kind'
           when 'substitution' then 'substituted'
           when 'damaged' then app.fmt_num((x->>'damaged')::numeric) || ' ' || (x->>'unit') || ' damaged'
           when 'short' then app.fmt_num((x->>'invoiced')::numeric - (x->>'received')::numeric) || ' ' || (x->>'unit') || ' short of invoice'
           when 'excess' then app.fmt_num((x->>'received')::numeric - (x->>'invoiced')::numeric) || ' ' || (x->>'unit') || ' more than invoiced'
           else app.fmt_num((x->>'ordered')::numeric - (x->>'received')::numeric) || ' ' || (x->>'unit') || ' short of order' end, ', ')
         from jsonb_array_elements(v_issues) x),
      'warning', 'posted', 'receipt', r.id,
      (select array_agg((x->>'item_id')::uuid) from jsonb_array_elements(v_issues) x), null, r.document_id,
      jsonb_build_object('issues', v_issues), 'receiving.mismatch:' || r.id, v_event);
  end if;
  if po.id is not null and po.status = 'partially_received' then
    perform app.log_activity(r.org_id, r.outlet_id, r.department_id, auth.uid(), 'receiving.partial', 'purchasing',
      'Partial delivery on ' || po.po_number, 'Outstanding quantities remain open on the order',
      'notice', 'partially_received', 'purchase_order', po.id, v_item_ids, null, r.document_id,
      jsonb_build_object('receipt_id', r.id), 'receiving.partial:' || r.id, v_event);
  end if;

  return jsonb_build_object('receipt_id', r.id, 'lines', v_lines, 'value', v_value,
                            'issues', jsonb_array_length(v_issues), 'event_id', v_event);
end $$;

-- Reverse a whole posted receipt (wrong invoice posted): correcting movements for every line
create or replace function public.reverse_receipt(p_receipt uuid, p_reason text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.receipts; l record; sup text;
begin
  select * into r from public.receipts where id = p_receipt for update;
  if not found then raise exception 'Receipt not found' using errcode = 'P0002'; end if;
  perform app.require(app.can_approve(r.department_id), 'Only a manager can reverse a receipt');
  if r.status <> 'posted' then raise exception 'Only posted receipts can be reversed' using errcode = '22023'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required' using errcode = '22023'; end if;
  for l in select movement_id from public.receipt_lines where receipt_id = r.id and movement_id is not null loop
    perform public.reverse_movement(l.movement_id, p_reason);
  end loop;
  perform set_config('shelves.posting_receipt', 'on', true);
  update public.receipts set status = 'cancelled', note = coalesce(note || E'\n', '') || 'Reversed: ' || p_reason where id = r.id;
  if r.po_id is not null then
    update public.purchase_orders po set status = case
      when (select coalesce(sum(received_qty),0) from public.purchase_order_progress where po_id = po.id) = 0 then 'sent'
      else 'partially_received' end where id = r.po_id;
  end if;
  select name into sup from public.suppliers where id = r.supplier_id;
  perform app.log_activity(r.org_id, r.outlet_id, r.department_id, auth.uid(), 'receiving.reversed', 'receiving',
    'Receipt reversed: ' || sup || ' invoice ' || r.invoice_number, p_reason, 'warning', 'cancelled', 'receipt', r.id,
    '{}', null, r.document_id, '{}', 'receiving.reversed:' || r.id,
    (select id from public.activity_events where idempotency_key = 'receiving.posted:' || r.id));
end $$;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['purchase_orders','purchase_order_lines','documents','receipts','receipt_lines'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete, truncate on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
grant select on public.purchase_order_progress to authenticated;

create policy po_read on public.purchase_orders for select using (app.can_view(org_id, outlet_id, department_id));
create policy pol_read on public.purchase_order_lines for select using (exists (
  select 1 from public.purchase_orders po where po.id = po_id and app.can_view(po.org_id, po.outlet_id, po.department_id)));
create policy doc_read on public.documents for select using (uploaded_by = auth.uid() or app.can_view(org_id, outlet_id, department_id));
create policy rcpt_read on public.receipts for select using (created_by = auth.uid() or app.can_view(org_id, outlet_id, department_id));
create policy rl_read on public.receipt_lines for select using (exists (
  select 1 from public.receipts r where r.id = receipt_id and (r.created_by = auth.uid() or app.can_view(r.org_id, r.outlet_id, r.department_id))));

-- Receipt drafts are edited through the server (which validates and calls these with the
-- user's session). Direct writes are allowed only on draft receipts the user may receive into.
grant insert, update on public.receipts, public.receipt_lines to authenticated;
grant insert on public.documents to authenticated;
grant update (status, provider, model, extraction, extraction_error, extracted_at) on public.documents to authenticated;
create policy doc_insert on public.documents for insert with check (uploaded_by = auth.uid() and app.can_receive(department_id));
create policy doc_update on public.documents for update using (uploaded_by = auth.uid() and extraction is null) with check (uploaded_by = auth.uid());
create policy rcpt_insert on public.receipts for insert with check (created_by = auth.uid() and status = 'draft' and app.can_receive(department_id));
create policy rcpt_update on public.receipts for update using (status = 'draft' and app.can_receive(department_id))
  with check (status in ('draft','cancelled') and app.can_receive(department_id));
create policy rl_insert on public.receipt_lines for insert with check (exists (
  select 1 from public.receipts r where r.id = receipt_id and r.status = 'draft' and app.can_receive(r.department_id)));
create policy rl_update on public.receipt_lines for update using (exists (
  select 1 from public.receipts r where r.id = receipt_id and r.status = 'draft' and app.can_receive(r.department_id)))
  with check (movement_id is null);

grant insert, update on public.purchase_orders, public.purchase_order_lines to authenticated;
create policy po_insert on public.purchase_orders for insert with check (app.can_approve(department_id));
create policy po_update on public.purchase_orders for update using (app.can_approve(department_id)) with check (app.can_approve(department_id));
create policy pol_insert on public.purchase_order_lines for insert with check (exists (
  select 1 from public.purchase_orders po where po.id = po_id and app.can_approve(po.department_id)));


revoke execute on function public.match_candidates, public.find_duplicate_invoice, public.post_receipt,
  public.reverse_receipt from public, anon;
grant execute on function public.match_candidates, public.find_duplicate_invoice, public.post_receipt,
  public.reverse_receipt to authenticated;

-- ---------------------------------------------------------------------------
-- Create a purchase order (lines: [{stock_point_id, qty, unit_price}] in stock units)
-- ---------------------------------------------------------------------------
create or replace function public.create_purchase_order(
  p_department uuid, p_supplier uuid, p_po_number text, p_expected date, p_lines jsonb, p_notes text default null)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare d public.departments; v_id uuid; l jsonb; sp public.stock_points; v_n int := 0; v_sup text; v_value numeric := 0;
begin
  select * into d from public.departments where id = p_department;
  if not found then raise exception 'Department not found' using errcode = 'P0002'; end if;
  perform app.require(app.can_approve(d.id), 'Only managers can raise purchase orders');
  select name into v_sup from public.suppliers where id = p_supplier and org_id = d.org_id;
  if v_sup is null then raise exception 'Supplier not found' using errcode = 'P0002'; end if;
  insert into public.purchase_orders (org_id, outlet_id, department_id, supplier_id, po_number, status, expected_on, notes, created_by)
  values (d.org_id, d.outlet_id, d.id, p_supplier, trim(p_po_number), 'sent', p_expected, p_notes, auth.uid())
  returning id into v_id;
  for l in select * from jsonb_array_elements(p_lines) loop
    select * into sp from public.stock_points where id = (l->>'stock_point_id')::uuid and org_id = d.org_id;
    if sp.id is null then raise exception 'Unknown stock point in order' using errcode = '22023'; end if;
    if (l->>'qty')::numeric <= 0 then raise exception 'Order quantities must be positive' using errcode = '22023'; end if;
    insert into public.purchase_order_lines (po_id, org_id, item_id, stock_point_id, ordered_qty, unit_price)
    values (v_id, d.org_id, sp.item_id, sp.id, (l->>'qty')::numeric, coalesce((l->>'unit_price')::numeric, 0));
    v_n := v_n + 1;
    v_value := v_value + (l->>'qty')::numeric * coalesce((l->>'unit_price')::numeric, 0);
  end loop;
  if v_n = 0 then raise exception 'A purchase order needs at least one line' using errcode = '22023'; end if;
  perform app.log_activity(d.org_id, d.outlet_id, d.id, auth.uid(), 'purchasing.po_created', 'purchasing',
    'Purchase order ' || trim(p_po_number) || ' to ' || v_sup, v_n || ' line' || case when v_n = 1 then '' else 's' end,
    'info', 'sent', 'purchase_order', v_id,
    (select array_agg(item_id) from public.purchase_order_lines where po_id = v_id), null, null,
    jsonb_build_object('value', round(v_value, 2), 'supplier_id', p_supplier), 'po.created:' || v_id);
  return v_id;
end $$;
revoke execute on function public.create_purchase_order from public, anon;
grant execute on function public.create_purchase_order to authenticated;
