-- ═══════════════════════════════════════════════════════════════════════
-- SHOOT. Analytics schema
-- Run in the Supabase SQL Editor AFTER all earlier migrations.
--
-- These tables are populated by a scheduled sync job and read by the
-- five Claude agents on Elad's account. The agents only SELECT — they
-- never write to any other table.
--
-- Tables:
--   analytics.sync_log          — one row per successful sync run
--   analytics.weekly_summary    — weekly revenue, bookings, occupancy
--   analytics.daypart_heatmap   — bookings by weekday × time slot
--   analytics.members_weekly    — membership stats per week
--   analytics.pipeline_weekly   — pipeline funnel snapshot per week
-- ═══════════════════════════════════════════════════════════════════════

create schema if not exists analytics;

-- ── Sync log ─────────────────────────────────────────────────────────
-- One row per successful sync. The Monday review agent checks the most
-- recent row to decide whether data is fresh or stale.
create table if not exists analytics.sync_log (
  id          serial primary key,
  ran_at      timestamptz not null default now(),
  source      text not null default 'scheduled',
  week_start  date not null,
  rows_written integer not null default 0,
  duration_ms integer,
  note        text default ''
);

create index if not exists idx_sync_ran on analytics.sync_log(ran_at desc);

comment on table analytics.sync_log is
  'One row per successful analytics sync. Agents check the latest row to know if data is fresh.';

-- ── Weekly summary ───────────────────────────────────────────────────
-- Aggregated from Redis bookings via /api/admin/dashboard + bookings.
create table if not exists analytics.weekly_summary (
  id              serial primary key,
  week_start      date not null,
  week_end        date not null,
  total_bookings  integer not null default 0,
  confirmed       integer not null default 0,
  cancelled       integer not null default 0,
  revenue_cents   integer not null default 0,
  avg_booking_cents integer not null default 0,
  occupancy_pct   numeric(5,2) default 0,
  curve_bookings  integer not null default 0,
  curve_revenue   integer not null default 0,
  studio1_bookings integer not null default 0,
  studio1_revenue integer not null default 0,
  pool_bookings   integer not null default 0,
  pool_revenue    integer not null default 0,
  new_customers   integer not null default 0,
  repeat_customers integer not null default 0,
  created_at      timestamptz default now(),
  unique(week_start)
);

comment on table analytics.weekly_summary is
  'One row per week. Revenue, bookings, occupancy and per-studio breakdown.';

-- ── Daypart heatmap ──────────────────────────────────────────────────
-- Which days × times are busy. Agents use this to recommend pricing
-- and to spot underused slots.
create table if not exists analytics.daypart_heatmap (
  id          serial primary key,
  week_start  date not null,
  day_of_week smallint not null check (day_of_week between 1 and 7),
  hour_slot   smallint not null check (hour_slot between 0 and 23),
  studio      text not null check (studio in ('curve','studio1','pool')),
  bookings    integer not null default 0,
  revenue_cents integer not null default 0,
  unique(week_start, day_of_week, hour_slot, studio)
);

comment on table analytics.daypart_heatmap is
  'Bookings by weekday × hour × studio. 1=Mon, 7=Sun. Drives the daypart analysis in the Monday review.';

-- ── Members weekly ───────────────────────────────────────────────────
-- Snapshot of membership stats each week.
create table if not exists analytics.members_weekly (
  id              serial primary key,
  week_start      date not null,
  total_active    integer not null default 0,
  total_expired   integer not null default 0,
  new_this_week   integer not null default 0,
  renewals        integer not null default 0,
  total_saved_cents integer not null default 0,
  avg_saved_per_member integer not null default 0,
  member_bookings integer not null default 0,
  member_revenue_cents integer not null default 0,
  created_at      timestamptz default now(),
  unique(week_start)
);

comment on table analytics.members_weekly is
  'Membership health each week: active count, churn, savings used, member booking share.';

-- ── Pipeline weekly ──────────────────────────────────────────────────
-- Funnel snapshot from shoot_prospects + shoot_activities.
create table if not exists analytics.pipeline_weekly (
  id              serial primary key,
  week_start      date not null,
  leads_total     integer not null default 0,
  leads_new       integer not null default 0,
  leads_contacted integer not null default 0,
  leads_qualified integer not null default 0,
  leads_quoted    integer not null default 0,
  leads_won       integer not null default 0,
  leads_lost      integer not null default 0,
  leads_dormant   integer not null default 0,
  activities_this_week integer not null default 0,
  divine_leads    integer not null default 0,
  jorden_leads    integer not null default 0,
  unassigned_leads integer not null default 0,
  created_at      timestamptz default now(),
  unique(week_start)
);

comment on table analytics.pipeline_weekly is
  'Pipeline funnel snapshot each week. Counts by stage plus activity volume and lead ownership split.';

-- ── Indexes ──────────────────────────────────────────────────────────
create index if not exists idx_ws_week on analytics.weekly_summary(week_start desc);
create index if not exists idx_dh_week on analytics.daypart_heatmap(week_start desc);
create index if not exists idx_mw_week on analytics.members_weekly(week_start desc);
create index if not exists idx_pw_week on analytics.pipeline_weekly(week_start desc);

-- ── RLS ──────────────────────────────────────────────────────────────
alter table analytics.sync_log enable row level security;
alter table analytics.weekly_summary enable row level security;
alter table analytics.daypart_heatmap enable row level security;
alter table analytics.members_weekly enable row level security;
alter table analytics.pipeline_weekly enable row level security;

-- Read-only for authenticated (staff app). Service role writes.
create policy analytics_read on analytics.sync_log for select to authenticated using (true);
create policy analytics_read on analytics.weekly_summary for select to authenticated using (true);
create policy analytics_read on analytics.daypart_heatmap for select to authenticated using (true);
create policy analytics_read on analytics.members_weekly for select to authenticated using (true);
create policy analytics_read on analytics.pipeline_weekly for select to authenticated using (true);

-- ── Grants ───────────────────────────────────────────────────────────
grant usage on schema analytics to authenticated, service_role;
grant select on all tables in schema analytics to authenticated;
grant all on all tables in schema analytics to service_role;
grant usage, select on all sequences in schema analytics to service_role;
