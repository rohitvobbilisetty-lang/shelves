-- SHELVES · Module: Inventory catalogue, suppliers, stock points, assets
--
-- Design notes
--  * items        – organisation-wide SKU master (one "Oat Milk 1L" for the whole group)
--  * stock_points – where an item is held: (item × inventory location). A department's
--                   catalogue is the set of stock points in its locations.
--  * Every quantity in the ledger is in the item's STOCK UNIT (= counting unit).
--    purchase_factor / consumption_factor convert other units into stock units:
--      1 purchase unit    = purchase_factor    stock units   (crate → 12 L)
--      1 consumption unit = consumption_factor stock units   (ml    → 0.001 L)

create type public.category_kind as enum (
  'perishable', 'non_perishable', 'beverage', 'serviceware',
  'consumable', 'packaging', 'equipment'
);

create table public.categories (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references public.organisations(id) on delete restrict,
  parent_id  uuid references public.categories(id),
  name       text not null check (length(trim(name)) between 1 and 80),
  kind       public.category_kind not null,
  created_at timestamptz not null default now(),
  unique (org_id, parent_id, name),
  unique (id, org_id)
);

create table public.suppliers (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references public.organisations(id) on delete restrict,
  name       text not null check (length(trim(name)) between 1 and 160),
  tax_id     text,                         -- GSTIN / VAT number, used for invoice matching
  phone      text,
  email      text,
  aliases    text[] not null default '{}', -- other names seen on invoices
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  unique (org_id, name),
  unique (id, org_id)
);

create table public.items (
  id                 uuid primary key default gen_random_uuid(),
  org_id             uuid not null references public.organisations(id) on delete restrict,
  sku                text not null check (length(trim(sku)) between 1 and 40),
  name               text not null check (length(trim(name)) between 1 and 160),
  category_id        uuid not null,
  description        text,
  stock_unit         text not null check (length(stock_unit) between 1 and 16),  -- = counting unit
  allow_decimal      boolean not null default true,
  purchase_unit      text not null,
  purchase_factor    numeric(18,6) not null default 1 check (purchase_factor > 0),
  consumption_unit   text,
  consumption_factor numeric(18,6) check (consumption_factor is null or consumption_factor > 0),
  default_supplier_id uuid,
  purchase_price     numeric(14,4) check (purchase_price is null or purchase_price >= 0), -- per purchase unit
  track_expiry       boolean not null default false,
  track_batch        boolean not null default false,
  track_condition    boolean not null default false,  -- reusable serviceware
  track_assets       boolean not null default false,  -- equipment with individual asset tags
  requires_approval  boolean not null default false,  -- sensitive / high-value: incidents always need approval
  photo_path         text,
  status             text not null default 'active' check (status in ('active','archived')),
  created_at         timestamptz not null default now(),
  created_by         uuid references auth.users(id),
  updated_at         timestamptz not null default now(),
  foreign key (category_id, org_id) references public.categories(id, org_id),
  foreign key (default_supplier_id, org_id) references public.suppliers(id, org_id),
  unique (org_id, sku),
  unique (id, org_id)
);
create index items_name_search on public.items using gin (to_tsvector('simple', name || ' ' || sku));

create table public.stock_points (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references public.organisations(id) on delete restrict,
  item_id       uuid not null,
  location_id   uuid not null,
  outlet_id     uuid not null,   -- denormalised from location for fast scope checks
  department_id uuid not null,
  min_qty       numeric(18,4) check (min_qty is null or min_qty >= 0),
  par_qty       numeric(18,4) check (par_qty is null or par_qty >= 0),
  sort_order    int not null default 0,
  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  foreign key (item_id, org_id) references public.items(id, org_id),
  foreign key (location_id, org_id) references public.locations(id, org_id),
  unique (item_id, location_id),
  check (par_qty is null or min_qty is null or par_qty >= min_qty)
);
create index on public.stock_points (department_id) where is_active;

create or replace function app.stock_point_fill_scope() returns trigger language plpgsql as $$
begin
  select outlet_id, department_id into new.outlet_id, new.department_id
    from public.locations where id = new.location_id and org_id = new.org_id;
  if new.department_id is null then
    raise exception 'Location does not belong to this organisation' using errcode = '23503';
  end if;
  return new;
end $$;
create trigger stock_point_fill_scope before insert or update of location_id on public.stock_points
  for each row execute function app.stock_point_fill_scope();

-- Derived current balance per stock point. ONLY app.post_movement writes here.
create table public.stock_balances (
  stock_point_id   uuid primary key references public.stock_points(id),
  org_id           uuid not null references public.organisations(id),
  qty              numeric(18,4) not null default 0,
  avg_cost         numeric(20,6) not null default 0 check (avg_cost >= 0),  -- per stock unit
  last_movement_at timestamptz,
  last_counted_at  timestamptz,
  version          bigint not null default 0
);

-- Individually identified equipment
create table public.assets (
  id                 uuid primary key default gen_random_uuid(),
  org_id             uuid not null references public.organisations(id),
  item_id            uuid not null,
  stock_point_id     uuid references public.stock_points(id),
  asset_tag          text not null,
  serial_number      text,
  condition          text not null default 'good'
                       check (condition in ('new','good','fair','poor','damaged','out_of_service','disposed')),
  maintenance_status text not null default 'ok'
                       check (maintenance_status in ('ok','due','in_maintenance','awaiting_parts')),
  last_serviced_on   date,
  notes              text,
  created_at         timestamptz not null default now(),
  foreign key (item_id, org_id) references public.items(id, org_id),
  unique (org_id, asset_tag)
);

-- Supplier description ↔ SKU memory. Confirmed invoice matches are written here so the
-- matcher gets better over time and never creates duplicates for spelling differences.
create table public.supplier_items (
  id                   uuid primary key default gen_random_uuid(),
  org_id               uuid not null references public.organisations(id),
  supplier_id          uuid not null,
  item_id              uuid not null,
  supplier_description text not null,
  supplier_sku         text,
  invoice_unit         text,
  units_per_invoice_unit numeric(18,6) not null default 1 check (units_per_invoice_unit > 0), -- stock units
  last_unit_price      numeric(14,4),
  confirmed_count      int not null default 1,
  last_confirmed_at    timestamptz not null default now(),
  foreign key (supplier_id, org_id) references public.suppliers(id, org_id),
  foreign key (item_id, org_id) references public.items(id, org_id),
  unique (supplier_id, supplier_description)
);
