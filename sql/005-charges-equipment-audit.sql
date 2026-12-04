-- ═══════════════════════════════════════════════════════════════════════
-- SHOOT. Ops — migration 005
-- Staff studio use becomes money: charging bases, equipment, an
-- append-only audit trail, and a month-end statement per person.
-- Run AFTER 004-studio-bookings.sql.
--
-- THE RULE THIS FILE EXISTS TO ENFORCE
-- A charge is calculated once, at the moment a booking is confirmed, and
-- frozen onto the row. Changing someone's rate next month must never
-- silently rewrite what they already owe for last month. Every view below
-- reads the frozen figure, never a live recalculation.
-- ═══════════════════════════════════════════════════════════════════════

-- ── 1. What each person is charged ─────────────────────────────────────
create table if not exists ops.staff_rates (
  id            uuid primary key default gen_random_uuid(),
  staff_id      uuid not null references ops.staff(id) on delete cascade,
  basis         text not null check (basis in
                  ('free','hourly','rack_percent','revenue_share')),
  -- hourly        → rate_cents is per hour
  -- rack_percent  → percent of the published studio rate for that duration
  -- revenue_share → percent of what they invoice their own client
  -- free          → both ignored
  rate_cents    integer,
  percent       numeric(5,2) check (percent is null or (percent >= 0 and percent <= 100)),
  equipment_basis text not null default 'free'
                  check (equipment_basis in ('free','listed','percent_of_listed')),
  equipment_percent numeric(5,2),
  effective_from date not null default current_date,
  effective_to   date,
  note          text default '',
  created_at    timestamptz default now(),
  constraint rate_sane check (
    (basis = 'free')
    or (basis = 'hourly'        and rate_cents is not null)
    or (basis in ('rack_percent','revenue_share') and percent is not null)
  ),
  constraint rate_dates check (effective_to is null or effective_to > effective_from)
);

comment on table ops.staff_rates is
  'OWNER ONLY. What a staff member pays for studio time. Effective-dated so a rate change is a new row, never an edit — last month''s invoice has to stay reproducible. revenue_share is the incubator model: they keep the client relationship, SHOOT. takes a percentage.';

create index if not exists idx_rates_staff on ops.staff_rates(staff_id, effective_from desc);

-- The rate in force for a person on a given date.
create or replace function ops.rate_for(p_staff_id uuid, p_on date)
returns ops.staff_rates
language sql stable
set search_path = ops, public, pg_temp
as $$
  select r.* from ops.staff_rates r
   where r.staff_id = p_staff_id
     and r.effective_from <= p_on
     and (r.effective_to is null or r.effective_to > p_on)
   order by r.effective_from desc
   limit 1
$$;

-- Published studio rates, so rack_percent has something to work from.
-- These MUST match STUDIO_PRICES in the booking API. When a price changes
-- there, change it here in the same sitting or the two drift apart.
create table if not exists ops.studio_rack_rates (
  studio     text not null check (studio in ('curve','studio1','pool')),
  duration   text not null check (duration in ('90min','2hrs','3hrs','halfday','fullday')),
  price_cents integer not null,
  primary key (studio, duration)
);

insert into ops.studio_rack_rates (studio, duration, price_cents) values
  ('curve','90min',55000),  ('curve','2hrs',90000),  ('curve','3hrs',135000),
  ('curve','halfday',175000), ('curve','fullday',330000),
  ('studio1','90min',55000),('studio1','2hrs',70000),('studio1','3hrs',105000),
  ('studio1','halfday',165000),('studio1','fullday',315000),
  ('pool','90min',85000),   ('pool','2hrs',110000),  ('pool','3hrs',165000),
  ('pool','halfday',265000),('pool','fullday',530000)
on conflict (studio, duration) do nothing;

comment on table ops.studio_rack_rates is
  'Mirror of STUDIO_PRICES in the booking API, in cents. Only used to work out staff charges on a rack_percent basis. If these disagree with the website, the website is right and this is stale.';

-- ── 2. Freeze the charge onto the booking ──────────────────────────────
alter table ops.studio_bookings
  add column if not exists charge_cents integer,
  add column if not exists charge_basis text,
  add column if not exists charge_note  text default '',
  add column if not exists invoiced_at  timestamptz;

comment on column ops.studio_bookings.charge_cents is
  'Frozen at confirmation. Never recalculated — a later rate change must not rewrite a past month.';
comment on column ops.studio_bookings.invoiced_at is
  'Set when the month-end statement that included this line was issued. A line with invoiced_at set is closed: do not edit its charge.';

create or replace function ops.calc_studio_charge(
  p_staff_id uuid, p_studio text, p_duration text, p_date date)
returns table (charge_cents integer, basis text, note text)
language plpgsql stable
set search_path = ops, public, pg_temp
as $$
declare
  r      ops.staff_rates;
  rack   integer;
  hours  numeric;
begin
  r := ops.rate_for(p_staff_id, p_date);
  select s.price_cents into rack
    from ops.studio_rack_rates s
   where s.studio = p_studio and s.duration = p_duration;

  hours := case p_duration when '90min' then 1.5 when '2hrs' then 2
                           when '3hrs' then 3 when 'halfday' then 5 else 10 end;

  -- No rate on file is NOT free. It means nobody has decided yet, and a
  -- silent zero is how months of studio time quietly stops being billed.
  if r.id is null then
    return query select null::integer, 'unrated',
      'No rate on file for this person — the owner must set one before this is invoiced.';
    return;
  end if;

  if r.basis = 'free' then
    return query select 0, 'free', ''::text;
  elsif r.basis = 'hourly' then
    return query select round(r.rate_cents * hours)::integer, 'hourly',
      format('%s hrs at R%s/hr', hours, round(r.rate_cents / 100.0, 2));
  elsif r.basis = 'rack_percent' then
    return query select round(coalesce(rack, 0) * r.percent / 100.0)::integer, 'rack_percent',
      format('%s%% of the R%s rack rate', r.percent, round(coalesce(rack,0) / 100.0, 2));
  else -- revenue_share: nothing is owed until they declare what they billed
    return query select null::integer, 'revenue_share',
      format('%s%% of what they invoice for this shoot — enter the amount to settle it', r.percent);
  end if;
end;
$$;

grant execute on function ops.calc_studio_charge(uuid, text, text, date)
  to authenticated, service_role;
grant execute on function ops.rate_for(uuid, date) to authenticated, service_role;

-- ── 3. Equipment ───────────────────────────────────────────────────────
create table if not exists ops.equipment (
  id            uuid primary key default gen_random_uuid(),
  code          text not null unique,
  name          text not null,
  category      text not null default 'other' check (category in
                  ('camera','lens','lighting','audio','grip','backdrop','other')),
  serial_number text default '',
  day_rate_cents integer not null default 0,
  quantity      integer not null default 1 check (quantity >= 1),
  condition_note text default '',
  active        boolean not null default true,
  created_at    timestamptz default now()
);

comment on table ops.equipment is
  'The kit register. quantity > 1 means interchangeable units of the same thing (three identical LED panels); the booking checks how many are already out rather than naming a specific unit.';

create table if not exists ops.equipment_bookings (
  id                uuid primary key default gen_random_uuid(),
  equipment_id      uuid not null references ops.equipment(id) on delete restrict,
  staff_id          uuid not null references ops.staff(id) on delete cascade,
  studio_booking_id uuid references ops.studio_bookings(id) on delete cascade,
  from_ts           timestamptz not null,
  to_ts             timestamptz not null,
  qty               integer not null default 1 check (qty >= 1),
  status            text not null default 'booked'
                      check (status in ('booked','out','returned','cancelled','overdue')),
  checked_out_at    timestamptz,
  returned_at       timestamptz,
  condition_out     text default '',
  condition_in      text default '',
  charge_cents      integer,
  charge_note       text default '',
  invoiced_at       timestamptz,
  created_at        timestamptz default now(),
  updated_at        timestamptz default now(),
  constraint eq_dates check (to_ts > from_ts)
);

comment on table ops.equipment_bookings is
  'Kit out on a job. Overlap is prevented by ops.equipment_available() at booking time, not by a database constraint, because quantity > 1 makes it a counting problem rather than an exclusion one.';

create index if not exists idx_eqb_item on ops.equipment_bookings(equipment_id, from_ts, to_ts);
create index if not exists idx_eqb_staff on ops.equipment_bookings(staff_id, from_ts desc);
create index if not exists idx_eqb_out on ops.equipment_bookings(status)
  where status in ('booked','out','overdue');

drop trigger if exists trg_eqb_touch on ops.equipment_bookings;
create trigger trg_eqb_touch before update on ops.equipment_bookings
  for each row execute function ops.shoot_touch_updated_at();

-- How many of an item are free across a window.
create or replace function ops.equipment_available(
  p_equipment_id uuid, p_from timestamptz, p_to timestamptz, p_exclude uuid default null)
returns integer
language sql stable
set search_path = ops, public, pg_temp
as $$
  select greatest(0, e.quantity - coalesce((
      select sum(b.qty) from ops.equipment_bookings b
       where b.equipment_id = e.id
         and b.status in ('booked','out','overdue')
         and (p_exclude is null or b.id <> p_exclude)
         and b.from_ts < p_to and b.to_ts > p_from
    ), 0))
  from ops.equipment e where e.id = p_equipment_id
$$;

comment on function ops.equipment_available(uuid, timestamptz, timestamptz, uuid) is
  'Units free across the window. Call it before inserting, and again inside the same request before confirming — two people tapping at once is the case this is for. "overdue" counts as still out, because it is.';

grant execute on function ops.equipment_available(uuid, timestamptz, timestamptz, uuid)
  to authenticated, service_role;

-- ── 4. Append-only audit ───────────────────────────────────────────────
create table if not exists ops.audit_log (
  id          bigserial primary key,
  at          timestamptz not null default now(),
  actor       text not null default '',
  actor_id    uuid,
  table_name  text not null,
  row_id      text not null,
  action      text not null check (action in ('insert','update','delete')),
  before      jsonb,
  after       jsonb
);

comment on table ops.audit_log is
  'Append only. No update or delete policy exists and none should be added — an audit trail you can edit is not an audit trail. If a row here is wrong, the correction is another row, not a rewrite.';

create index if not exists idx_audit_row on ops.audit_log(table_name, row_id, at desc);
create index if not exists idx_audit_at  on ops.audit_log(at desc);

create or replace function ops.write_audit()
returns trigger
language plpgsql security definer
set search_path = ops, public, pg_temp
as $$
declare
  v_actor text := coalesce(auth.jwt() ->> 'name', 'system');
  v_id    uuid := ops.current_staff_id();
begin
  insert into ops.audit_log (actor, actor_id, table_name, row_id, action, before, after)
  values (v_actor, v_id, tg_table_name,
          coalesce(new.id::text, old.id::text),
          lower(tg_op),
          case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end,
          case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end);
  return coalesce(new, old);
end;
$$;

drop trigger if exists trg_audit_sb on ops.studio_bookings;
create trigger trg_audit_sb after insert or update or delete on ops.studio_bookings
  for each row execute function ops.write_audit();

drop trigger if exists trg_audit_eqb on ops.equipment_bookings;
create trigger trg_audit_eqb after insert or update or delete on ops.equipment_bookings
  for each row execute function ops.write_audit();

drop trigger if exists trg_audit_rates on ops.staff_rates;
create trigger trg_audit_rates after insert or update or delete on ops.staff_rates
  for each row execute function ops.write_audit();

-- ── 5. Month-end statement ─────────────────────────────────────────────
create or replace view ops.staff_month_statement as
with studio as (
  select b.staff_id,
         date_trunc('month', b.booking_date)::date as month,
         count(*)                                   as studio_sessions,
         sum(coalesce(b.charge_cents, 0))           as studio_cents,
         count(*) filter (where b.charge_cents is null) as studio_unpriced
  from ops.studio_bookings b
  where b.status = 'confirmed'
  group by 1, 2
),
kit as (
  select b.staff_id,
         date_trunc('month', b.from_ts)::date as month,
         count(*)                             as equipment_items,
         sum(coalesce(b.charge_cents, 0))     as equipment_cents,
         count(*) filter (where b.charge_cents is null) as equipment_unpriced
  from ops.equipment_bookings b
  where b.status in ('booked','out','returned','overdue')
  group by 1, 2
)
select s.id as staff_id,
       s.full_name,
       coalesce(st.month, k.month)                     as month,
       coalesce(st.studio_sessions, 0)                 as studio_sessions,
       coalesce(st.studio_cents, 0)                    as studio_cents,
       coalesce(k.equipment_items, 0)                  as equipment_items,
       coalesce(k.equipment_cents, 0)                  as equipment_cents,
       coalesce(st.studio_cents, 0) + coalesce(k.equipment_cents, 0) as total_cents,
       coalesce(st.studio_unpriced, 0) + coalesce(k.equipment_unpriced, 0) as unpriced_lines
from ops.staff s
left join studio st on st.staff_id = s.id
left join kit    k  on k.staff_id = s.id and k.month = st.month
where coalesce(st.month, k.month) is not null;

comment on view ops.staff_month_statement is
  'What each person owes for a month. CHECK unpriced_lines BEFORE SENDING ANYTHING: a line with no charge is one nobody has priced, usually because the person has no rate on file or it is revenue_share awaiting their invoice figure. Those count as zero here, so a statement with unpriced_lines above zero is understated.';

grant select on ops.staff_month_statement to authenticated;

-- ── 6. RLS ─────────────────────────────────────────────────────────────
alter table ops.staff_rates         enable row level security;
alter table ops.studio_rack_rates   enable row level security;
alter table ops.equipment           enable row level security;
alter table ops.equipment_bookings  enable row level security;
alter table ops.audit_log           enable row level security;

-- Rates are pay-adjacent: owner only, and only with a passkey.
create policy rates_owner on ops.staff_rates for all to authenticated
  using (ops.is_owner_strong()) with check (ops.is_owner_strong());

create policy rack_read on ops.studio_rack_rates for select to authenticated using (true);
create policy rack_owner on ops.studio_rack_rates for all to authenticated
  using (ops.is_owner()) with check (ops.is_owner());

create policy eq_read on ops.equipment for select to authenticated using (active or ops.is_manager());
create policy eq_write on ops.equipment for all to authenticated
  using (ops.is_manager()) with check (ops.is_manager());

-- Everyone sees what kit is out — that is the point of a register.
create policy eqb_read on ops.equipment_bookings for select to authenticated using (true);
create policy eqb_insert on ops.equipment_bookings for insert to authenticated
  with check (staff_id = ops.current_staff_id() or ops.is_manager());
create policy eqb_update on ops.equipment_bookings for update to authenticated
  using (staff_id = ops.current_staff_id() or ops.is_manager())
  with check (staff_id = ops.current_staff_id() or ops.is_manager());

-- Audit: owners read, nobody writes by hand, nobody edits. The triggers
-- above insert as definer, which is the only way rows get here.
create policy audit_read on ops.audit_log for select to authenticated
  using (ops.is_owner());

grant select on ops.audit_log to authenticated;
grant select, insert, update on ops.equipment, ops.equipment_bookings to authenticated;
grant select on ops.studio_rack_rates to authenticated;
grant select, insert, update, delete on ops.staff_rates to authenticated;
grant usage, select on all sequences in schema ops to authenticated;

-- Deliberately NOT granted: update or delete on ops.audit_log, to anyone.
revoke update, delete on ops.audit_log from authenticated, anon, service_role;
revoke all on ops.staff_rates from anon, service_role;
