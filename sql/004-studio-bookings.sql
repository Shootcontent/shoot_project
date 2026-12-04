-- ═══════════════════════════════════════════════════════════════════════
-- SHOOT. Ops — migration 004: staff studio bookings
-- Run AFTER 003-staff.sql.
--
-- HOW DOUBLE BOOKING IS PREVENTED
-- Client bookings live in Redis. The public site decides availability from
-- booking:intervals:{studio}:{date}, where `c:` entries are confirmed
-- bookings and `b:` entries are blocks. Anything in that hash is occupied.
--
-- So a staff booking is NOT just a row here. The row is the request and
-- the paperwork; the thing that actually stops the website selling the
-- slot is a `b:` block written into that same hash. This table stores the
-- resulting block_id so the block can be released again on cancellation.
--
-- If a staff booking ever exists here WITHOUT a block_id, the slot is
-- still on sale. That is the failure mode to watch, and why `confirmed`
-- is unreachable without one — see the constraint below.
-- ═══════════════════════════════════════════════════════════════════════

create table if not exists ops.studio_bookings (
  id            uuid primary key default gen_random_uuid(),
  staff_id      uuid not null references ops.staff(id) on delete cascade,
  studio        text not null check (studio in ('curve','studio1','pool')),
  booking_date  date not null,
  start_time    time not null,
  duration      text not null check (duration in ('90min','2hrs','3hrs','halfday','fullday')),
  purpose       text not null default '' ,
  is_personal   boolean not null default true,
  status        text not null default 'pending'
                  check (status in ('pending','confirmed','declined','cancelled')),
  block_id      text,
  decided_by    text default '',
  decided_at    timestamptz,
  decision_note text default '',
  created_at    timestamptz default now(),
  updated_at    timestamptz default now(),

  -- A confirmed staff booking MUST hold a block, or the website is still
  -- selling that slot. This constraint is the backstop for a bug in the
  -- app, not a substitute for creating the block properly.
  constraint confirmed_needs_block
    check (status <> 'confirmed' or block_id is not null)
);

comment on table ops.studio_bookings is
  'Staff booking a studio for their own work. The row is the request; the Redis block referenced by block_id is what actually removes the slot from sale. Never mark one confirmed without a block.';
comment on column ops.studio_bookings.is_personal is
  'True for a staff member''s own work. False when they are holding the room for maintenance, a recce or a client they are hosting — those still block the calendar but are not personal use for fairness purposes.';

create index if not exists idx_sb_staff  on ops.studio_bookings(staff_id, booking_date desc);
create index if not exists idx_sb_date   on ops.studio_bookings(studio, booking_date);
create index if not exists idx_sb_open   on ops.studio_bookings(status) where status = 'pending';

drop trigger if exists trg_sb_touch on ops.studio_bookings;
create trigger trg_sb_touch before update on ops.studio_bookings
  for each row execute function ops.shoot_touch_updated_at();

-- ── Is this slot inside the dead hours? ────────────────────────────────
-- Mon–Thu 08:00–13:00 is the window the Early Call and Student Rate exist
-- to fill. A staff shoot there costs almost nothing, because the room
-- would be dark anyway. A Saturday afternoon costs a real booking.
create or replace function ops.is_off_peak(p_date date, p_time time)
returns boolean
language sql stable
set search_path = ops, public, pg_temp
as $$
  select extract(isodow from p_date) between 1 and 4
     and p_time >= time '08:00'
     and p_time <  time '13:00'
     and not exists (select 1 from ops.public_holidays h where h.holiday_date = p_date)
$$;

comment on function ops.is_off_peak(date, time) is
  'Mon-Thu 08:00-13:00, excluding public holidays. Drives whether a staff booking is auto-approved or needs the owner.';

-- ── What the app shows ─────────────────────────────────────────────────
create or replace view ops.studio_bookings_view as
select b.*,
       s.full_name,
       s.preferred_name,
       ops.is_off_peak(b.booking_date, b.start_time) as off_peak,
       case b.studio when 'curve' then 'The Curve'
                     when 'studio1' then 'Studio One'
                     else 'The Pool' end             as studio_name,
       (b.booking_date < current_date)               as past
from ops.studio_bookings b
join ops.staff s on s.id = b.staff_id;

grant select on ops.studio_bookings_view to authenticated;

-- ── Fair-use counter ───────────────────────────────────────────────────
-- Not enforced in the database on purpose: a cap that fires at the wrong
-- moment is worse than a number the owner can see and act on.
create or replace view ops.staff_studio_use as
select s.id as staff_id, s.full_name,
       count(*) filter (
         where b.status = 'confirmed'
           and b.is_personal
           and b.booking_date >= date_trunc('month', current_date)
       ) as personal_this_month,
       count(*) filter (
         where b.status = 'confirmed'
           and b.is_personal
           and not ops.is_off_peak(b.booking_date, b.start_time)
           and b.booking_date >= date_trunc('month', current_date)
       ) as peak_this_month
from ops.staff s
left join ops.studio_bookings b on b.staff_id = s.id
where s.active
group by s.id, s.full_name;

grant select on ops.staff_studio_use to authenticated;

-- ── RLS ────────────────────────────────────────────────────────────────
alter table ops.studio_bookings enable row level security;

-- Everyone sees every staff booking. That is deliberate: the whole point
-- is that the team can see when a room is taken, and a hidden booking is
-- how two people turn up at once.
create policy sb_read on ops.studio_bookings for select to authenticated
  using (true);

-- You may request your own. You may not confirm it — only the server,
-- after it has successfully written the Redis block, does that.
create policy sb_insert on ops.studio_bookings for insert to authenticated
  with check (staff_id = ops.current_staff_id() and status = 'pending' and block_id is null);

-- You may cancel your own while it is pending or confirmed; an owner may
-- decide anything.
create policy sb_update on ops.studio_bookings for update to authenticated
  using (ops.is_owner() or staff_id = ops.current_staff_id())
  with check (ops.is_owner()
              or (staff_id = ops.current_staff_id() and status in ('pending','cancelled')));

grant select, insert, update on ops.studio_bookings to authenticated;
-- The server confirms bookings and writes block_id once the block exists.
grant select, insert, update on ops.studio_bookings to service_role;
grant select on ops.studio_bookings_view, ops.staff_studio_use to service_role;
grant execute on function ops.is_off_peak(date, time) to authenticated, service_role;
