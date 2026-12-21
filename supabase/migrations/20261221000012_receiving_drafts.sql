-- SHELVES: receipt drafts are written only through these functions.
-- The browser never sends a price, quantity or match the server has not validated:
--   * extraction output (from the AI provider) lands in a draft, never in the ledger;
--   * a match becomes 'confirmed' only when a person confirms it here;
--   * received quantities are what a person counted at the door, entered here;
--   * only post_receipt writes stock movements.

-- Create a draft from an uploaded document and its (untrusted) extraction.
-- p_lines: [{description, supplier_sku, invoice_qty, invoice_unit, unit_price, discount, tax_rate, tax_amount, line_total,
--            item_id, match_confidence, match_source, match_reason, units_per_invoice_unit, po_line_id}]
create or replace function public.create_receipt_draft(
  p_department uuid, p_document uuid, p_supplier uuid, p_supplier_name_raw text, p_po uuid,
  p_invoice_number text, p_invoice_date date, p_subtotal numeric, p_discount numeric, p_tax numeric, p_total numeric,
  p_lines jsonb)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare d public.departments; v_id uuid; l jsonb; n int := 0; v_item uuid; v_sp uuid; v_po_line uuid;
begin
  select * into d from public.departments where id = p_department;
  if not found then raise exception 'Department not found' using errcode = 'P0002'; end if;
  perform app.require(app.can_receive(d.id), 'You are not authorised to receive deliveries here');
  if p_document is not null and not exists (select 1 from public.documents where id = p_document and org_id = d.org_id) then
    raise exception 'Document not found' using errcode = 'P0002';
  end if;
  if p_supplier is not null and not exists (select 1 from public.suppliers where id = p_supplier and org_id = d.org_id) then
    raise exception 'Supplier not found' using errcode = 'P0002';
  end if;
  if p_po is not null and not exists (select 1 from public.purchase_orders where id = p_po and org_id = d.org_id
                                       and status in ('sent','partially_received','open')) then
    raise exception 'Purchase order is not open' using errcode = '22023';
  end if;

  insert into public.receipts (org_id, outlet_id, department_id, document_id, supplier_id, supplier_name_raw, po_id,
      invoice_number, invoice_date, subtotal, discount_total, tax_total, invoice_total, created_by)
  values (d.org_id, d.outlet_id, d.id, p_document, p_supplier, nullif(trim(p_supplier_name_raw), ''), p_po,
      nullif(trim(p_invoice_number), ''), p_invoice_date, p_subtotal, p_discount, p_tax, p_total, auth.uid())
  returning id into v_id;

  for l in select * from jsonb_array_elements(coalesce(p_lines, '[]')) loop
    n := n + 1;
    -- suggestions are kept only if they point at this organisation's catalogue
    v_item := (select id from public.items where id = nullif(l->>'item_id','')::uuid and org_id = d.org_id and status = 'active');
    v_sp := case when v_item is not null then app.receiving_stock_point(v_item, d.id) end;
    v_po_line := (select pol.id from public.purchase_order_lines pol
                   where pol.id = nullif(l->>'po_line_id','')::uuid and pol.po_id = p_po);
    insert into public.receipt_lines (receipt_id, org_id, line_no, description, supplier_sku, invoice_qty, invoice_unit,
        unit_price, discount, tax_rate, tax_amount, line_total, item_id, stock_point_id, match_confidence, match_source,
        match_reason, match_status, units_per_invoice_unit, po_line_id)
    values (v_id, d.org_id, n, coalesce(nullif(trim(l->>'description'), ''), 'Line ' || n), nullif(l->>'supplier_sku',''),
        nullif(l->>'invoice_qty','')::numeric, nullif(l->>'invoice_unit',''), nullif(l->>'unit_price','')::numeric,
        coalesce(nullif(l->>'discount','')::numeric, 0), nullif(l->>'tax_rate','')::numeric, nullif(l->>'tax_amount','')::numeric,
        nullif(l->>'line_total','')::numeric, v_item, v_sp,
        case when v_item is not null then least(greatest(coalesce(nullif(l->>'match_confidence','')::numeric, 0), 0), 1) end,
        case when v_item is not null then nullif(l->>'match_source','') end,
        case when v_item is not null then left(l->>'match_reason', 300) end,
        case when v_item is not null then 'suggested' else 'unmatched' end,
        greatest(coalesce(nullif(l->>'units_per_invoice_unit','')::numeric, 1), 0.000001), v_po_line);
  end loop;

  if p_document is not null then
    perform app.log_activity(d.org_id, d.outlet_id, d.id, auth.uid(), 'receiving.draft_created', 'receiving',
      'Invoice uploaded' || coalesce(' from ' || (select name from public.suppliers where id = p_supplier), ''),
      coalesce('Invoice ' || nullif(trim(p_invoice_number), '') || ', ', '') ||
        case when n = 0 then 'lines to be entered by hand'
             else n || ' line' || case when n = 1 then '' else 's' end || ' read, waiting to be checked' end,
      'info', 'draft', 'receipt', v_id, null, null, p_document,
      jsonb_build_object('lines', n), 'receiving.draft:' || v_id);
  end if;
  return v_id;
end $$;

-- the stock point a delivery of an item lands in: the receiving department's own, else any the user may receive into
create or replace function app.receiving_stock_point(p_item uuid, p_department uuid) returns uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select sp.id from public.stock_points sp
   where sp.item_id = p_item and sp.is_active and app.can_receive(sp.department_id)
   order by (sp.department_id = p_department) desc, sp.created_at
   limit 1
$$;

create or replace function app.draft_for_line(p_line uuid) returns public.receipts
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r public.receipts;
begin
  select rc.* into r from public.receipt_lines rl join public.receipts rc on rc.id = rl.receipt_id where rl.id = p_line;
  if not found then raise exception 'Line not found' using errcode = 'P0002'; end if;
  perform app.require(app.can_receive(r.department_id), 'You are not authorised to receive deliveries here');
  if r.status <> 'draft' then raise exception 'This receipt is %; it can no longer be edited', r.status using errcode = '42501'; end if;
  return r;
end $$;

-- A person's decision on one line. p_decision: 'confirm' | 'not_stocked' | 'unmatch' | 'keep'
create or replace function public.save_receipt_line(
  p_line uuid, p_decision text, p_item uuid, p_stock_point uuid, p_units_per_invoice_unit numeric,
  p_received numeric, p_damaged numeric, p_is_substitution boolean, p_note text,
  p_invoice_qty numeric default null, p_unit_price numeric default null, p_line_total numeric default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.receipts; rl public.receipt_lines; v_sp uuid; v_item uuid;
begin
  r := app.draft_for_line(p_line);
  select * into rl from public.receipt_lines where id = p_line;
  if p_received is not null and p_received < 0 or coalesce(p_damaged, 0) < 0 then
    raise exception 'Quantities cannot be negative' using errcode = '22023';
  end if;
  if coalesce(p_damaged, 0) > coalesce(p_received, 0) and coalesce(p_damaged, 0) > 0 then
    raise exception 'Damaged cannot be more than what arrived' using errcode = '22023';
  end if;
  if p_units_per_invoice_unit is not null and p_units_per_invoice_unit <= 0 then
    raise exception 'Units per invoice unit must be above zero' using errcode = '22023';
  end if;

  v_item := coalesce(p_item, rl.item_id);
  if v_item is not null and not exists (select 1 from public.items where id = v_item and org_id = r.org_id and status = 'active') then
    raise exception 'Item not found' using errcode = 'P0002';
  end if;
  if p_stock_point is not null then
    select id into v_sp from public.stock_points
     where id = p_stock_point and item_id = v_item and org_id = r.org_id and is_active and app.can_receive(department_id);
    if v_sp is null then raise exception 'That location does not stock this item' using errcode = '22023'; end if;
  elsif v_item is not null then
    v_sp := case when v_item = rl.item_id and rl.stock_point_id is not null then rl.stock_point_id
                 else app.receiving_stock_point(v_item, r.department_id) end;
  end if;

  if p_decision = 'confirm' then
    if v_item is null then raise exception 'Choose the item this line is' using errcode = '22023'; end if;
    if v_sp is null then raise exception 'No location in a department you receive for stocks this item' using errcode = '22023'; end if;
  end if;

  update public.receipt_lines set
    item_id        = case when p_decision in ('not_stocked','unmatch') then null else v_item end,
    stock_point_id = case when p_decision in ('not_stocked','unmatch') then null else v_sp end,
    match_status   = case p_decision when 'confirm' then 'confirmed' when 'not_stocked' then 'not_stocked'
                                     when 'unmatch' then 'unmatched'
                                     else case when v_item is distinct from rl.item_id then 'suggested' else match_status end end,
    match_source   = case when p_item is not null and p_item is distinct from rl.item_id then 'manual' else match_source end,
    match_confidence = case when p_item is not null and p_item is distinct from rl.item_id then null else match_confidence end,
    match_reason   = case when p_item is not null and p_item is distinct from rl.item_id then 'Chosen by hand' else match_reason end,
    units_per_invoice_unit = coalesce(p_units_per_invoice_unit, units_per_invoice_unit),
    received_qty   = case when p_decision = 'not_stocked' then null else p_received end,
    damaged_qty    = case when p_decision = 'not_stocked' then 0 else coalesce(p_damaged, 0) end,
    is_substitution = coalesce(p_is_substitution, false),
    note           = nullif(trim(p_note), ''),
    invoice_qty    = coalesce(p_invoice_qty, invoice_qty),
    unit_price     = coalesce(p_unit_price, unit_price),
    line_total     = coalesce(p_line_total, line_total)
  where id = p_line;
end $$;

-- A line the reader missed (or manual entry when no AI provider is configured)
create or replace function public.add_receipt_line(p_receipt uuid, p_description text, p_invoice_qty numeric,
  p_invoice_unit text, p_unit_price numeric, p_line_total numeric)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.receipts; v_id uuid;
begin
  select * into r from public.receipts where id = p_receipt;
  if not found then raise exception 'Receipt not found' using errcode = 'P0002'; end if;
  perform app.require(app.can_receive(r.department_id), 'You are not authorised to receive deliveries here');
  if r.status <> 'draft' then raise exception 'This receipt is %; it can no longer be edited', r.status using errcode = '42501'; end if;
  if length(trim(coalesce(p_description, ''))) = 0 then raise exception 'Describe the line' using errcode = '22023'; end if;
  insert into public.receipt_lines (receipt_id, org_id, line_no, description, invoice_qty, invoice_unit, unit_price, line_total)
  values (r.id, r.org_id, coalesce((select max(line_no) from public.receipt_lines where receipt_id = r.id), 0) + 1,
          trim(p_description), p_invoice_qty, nullif(trim(p_invoice_unit), ''), p_unit_price, p_line_total)
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.save_receipt_header(p_receipt uuid, p_supplier uuid, p_invoice_number text,
  p_invoice_date date, p_subtotal numeric, p_tax numeric, p_total numeric, p_po uuid, p_note text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.receipts;
begin
  select * into r from public.receipts where id = p_receipt for update;
  if not found then raise exception 'Receipt not found' using errcode = 'P0002'; end if;
  perform app.require(app.can_receive(r.department_id), 'You are not authorised to receive deliveries here');
  if r.status <> 'draft' then raise exception 'This receipt is %; it can no longer be edited', r.status using errcode = '42501'; end if;
  if p_supplier is not null and not exists (select 1 from public.suppliers where id = p_supplier and org_id = r.org_id) then
    raise exception 'Supplier not found' using errcode = 'P0002';
  end if;
  if p_po is not null and not exists (select 1 from public.purchase_orders where id = p_po and org_id = r.org_id
       and (supplier_id = coalesce(p_supplier, r.supplier_id))) then
    raise exception 'That order is not from this supplier' using errcode = '22023';
  end if;
  update public.receipts set supplier_id = p_supplier, invoice_number = nullif(trim(p_invoice_number), ''),
         invoice_date = p_invoice_date, subtotal = p_subtotal, tax_total = p_tax, invoice_total = p_total,
         po_id = p_po, note = nullif(trim(p_note), '')
   where id = r.id;
  if p_po is distinct from r.po_id then
    update public.receipt_lines set po_line_id = null where receipt_id = r.id;
    if p_po is not null then
      update public.receipt_lines rl set po_line_id = (
        select pol.id from public.purchase_order_lines pol where pol.po_id = p_po and pol.item_id = rl.item_id limit 1)
       where rl.receipt_id = r.id and rl.item_id is not null;
    end if;
  end if;
end $$;

create or replace function public.discard_receipt(p_receipt uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.receipts;
begin
  select * into r from public.receipts where id = p_receipt for update;
  if not found then raise exception 'Receipt not found' using errcode = 'P0002'; end if;
  perform app.require(app.can_receive(r.department_id), 'You are not authorised to receive deliveries here');
  if r.status <> 'draft' then raise exception 'Only a draft can be discarded' using errcode = '42501'; end if;
  update public.receipts set status = 'cancelled' where id = r.id;
  perform app.log_activity(r.org_id, r.outlet_id, r.department_id, auth.uid(), 'receiving.discarded', 'receiving',
    'Invoice draft discarded', coalesce('Invoice ' || r.invoice_number, 'Unnumbered invoice'), 'info', 'cancelled',
    'receipt', r.id, null, null, r.document_id, '{}', 'receiving.discarded:' || r.id);
end $$;

-- Remember how a supplier names itself on paper, so the next invoice finds it
create or replace function app.learn_supplier_alias() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.status = 'posted' and old.status = 'draft' and new.supplier_id is not null and new.supplier_name_raw is not null then
    update public.suppliers set aliases = array_append(aliases, new.supplier_name_raw)
     where id = new.supplier_id and lower(name) <> lower(new.supplier_name_raw)
       and not (lower(new.supplier_name_raw) = any (select lower(a) from unnest(aliases) a));
  end if;
  return new;
end $$;
create trigger receipt_learn_alias after update of status on public.receipts
  for each row execute function app.learn_supplier_alias();

revoke execute on function public.create_receipt_draft, public.save_receipt_line, public.add_receipt_line,
  public.save_receipt_header, public.discard_receipt from public, anon;
grant execute on function public.create_receipt_draft, public.save_receipt_line, public.add_receipt_line,
  public.save_receipt_header, public.discard_receipt to authenticated;
revoke execute on function app.receiving_stock_point, app.draft_for_line, app.learn_supplier_alias from public, anon, authenticated;
