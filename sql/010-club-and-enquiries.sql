-- ═══════════════════════════════════════════════════════════════════════
-- SHOOT. Ops — migration 010: Club specials, studio news & enquiries
-- Run AFTER 009-prospect-updates-14dec.sql.
--
-- 1. ops.member_specials      — Monthly member-only offers
-- 2. ops.special_redemptions  — Tracks each member's use of a special
-- 3. ops.studio_news          — "From the studio" items for the member page
-- 4. ops.enquiries            — Enquiries fed from the hello@ mailbox
-- 5. ALTER public.members     — Joining credit fields + source
-- ═══════════════════════════════════════════════════════════════════════

-- ── 1. Member specials ───────────────────────────────────────────────
create table if not exists ops.member_specials (
  id                uuid primary key default gen_random_uuid(),
  name              text not null,
  description       text not null,
  studios           text[],
  valid_days        text[],
  valid_start_hour  smallint default 8,
  valid_end_hour    smallint default 13,
  per_member_limit  integer default 1,
  total_limit       integer default 20,
  total_redeemed    integer default 0,
  start_date        date not null,
  end_date          date not null,
  active            boolean default true,
  created_at        timestamptz default now(),
  updated_at        timestamptz default now(),

  constraint specials_dates check (end_date >= start_date)
);

comment on table ops.member_specials is
  'Monthly member-only offers. Each special has studio/day/hour constraints and a per-member and total redemption cap.';

create index if not exists idx_specials_dates on ops.member_specials(start_date, end_date);
create index if not exists idx_specials_active on ops.member_specials(active) where active = true;

alter table ops.member_specials enable row level security;

create policy specials_read on ops.member_specials for select to authenticated
  using (true);
create policy specials_write on ops.member_specials for all to authenticated
  using (ops.is_manager());

grant select, insert, update, delete on ops.member_specials to authenticated;
grant all on ops.member_specials to service_role;

-- ── 2. Special redemptions ──────────────────────────────────────────
create table if not exists ops.special_redemptions (
  id          uuid primary key default gen_random_uuid(),
  special_id  uuid not null references ops.member_specials(id),
  member_id   text not null,
  redeemed_at timestamptz default now(),
  booking_id  text,
  note        text default ''
);

comment on table ops.special_redemptions is
  'One row per member per redemption of a special. member_id references public.members(id). Check per_member_limit and total_limit before inserting.';

create index if not exists idx_redemptions_special on ops.special_redemptions(special_id);
create index if not exists idx_redemptions_member on ops.special_redemptions(member_id);

alter table ops.special_redemptions enable row level security;

create policy redemptions_read on ops.special_redemptions for select to authenticated
  using (true);
create policy redemptions_write on ops.special_redemptions for all to authenticated
  using (ops.is_manager());

grant select, insert, update, delete on ops.special_redemptions to authenticated;
grant all on ops.special_redemptions to service_role;

-- ── 3. Studio news ──────────────────────────────────────────────────
create table if not exists ops.studio_news (
  id            uuid primary key default gen_random_uuid(),
  headline      text not null,
  body          text not null,
  link_url      text default '',
  link_label    text default '',
  published     boolean default false,
  published_at  timestamptz,
  created_at    timestamptz default now(),
  updated_at    timestamptz default now()
);

comment on table ops.studio_news is
  '"From the studio" items shown on the member page. Only rows with published = true and published_at <= now() are visible to members.';

create index if not exists idx_news_published on ops.studio_news(published, published_at desc)
  where published = true;

alter table ops.studio_news enable row level security;

create policy news_read on ops.studio_news for select to authenticated
  using (true);
create policy news_write on ops.studio_news for all to authenticated
  using (ops.is_manager());

grant select, insert, update, delete on ops.studio_news to authenticated;
grant all on ops.studio_news to service_role;

-- ── 4. Enquiries ────────────────────────────────────────────────────
create table if not exists ops.enquiries (
  id                uuid primary key default gen_random_uuid(),
  received_at       timestamptz not null,
  from_name         text default '',
  from_email        text not null,
  subject           text default '',
  body_preview      text default '',
  studio_requested  text check (studio_requested is null
                      or studio_requested in ('curve','studio1','pool')),
  assigned_to       uuid references ops.staff(id),
  first_reply_at    timestamptz,
  hours_to_reply    numeric(6,2),
  status            text default 'new'
                      check (status in ('new','replied','booked','spam','closed')),
  outcome           text default '',
  value_cents       integer default 0,
  message_id        text unique,
  created_at        timestamptz default now(),
  updated_at        timestamptz default now()
);

comment on table ops.enquiries is
  'Enquiries fed from the hello@ mailbox. message_id is the email Message-ID header for dedup. hours_to_reply is computed on first reply insert.';

create index if not exists idx_enquiries_status on ops.enquiries(status);
create index if not exists idx_enquiries_received on ops.enquiries(received_at desc);
create index if not exists idx_enquiries_assigned on ops.enquiries(assigned_to)
  where assigned_to is not null;
create index if not exists idx_enquiries_message_id on ops.enquiries(message_id)
  where message_id is not null;

alter table ops.enquiries enable row level security;

create policy enquiries_read on ops.enquiries for select to authenticated
  using (true);
create policy enquiries_write on ops.enquiries for all to authenticated
  using (ops.is_manager());

grant select, insert, update, delete on ops.enquiries to authenticated;
grant all on ops.enquiries to service_role;

-- ── 5. Extend public.members with joining credit fields ─────────────
alter table public.members
  add column if not exists joining_credit_total   integer default 2,
  add column if not exists joining_credit_used    integer default 0,
  add column if not exists joining_credit_expires timestamptz,
  add column if not exists source                 text default 'page';

comment on column public.members.joining_credit_total is
  'Number of free joining credits awarded on signup (default 2).';
comment on column public.members.joining_credit_used is
  'How many joining credits have been redeemed so far.';
comment on column public.members.joining_credit_expires is
  'Deadline after which unused joining credits are void.';
comment on column public.members.source is
  'Where the member signed up: page (membership page) or checkout (during a booking checkout).';

create index if not exists idx_members_source on public.members(source);

-- ── Updated-at triggers ─────────────────────────────────────────────
-- Reuse ops.shoot_touch_updated_at() which already exists from earlier migrations.

drop trigger if exists trg_specials_touch on ops.member_specials;
create trigger trg_specials_touch before update on ops.member_specials
  for each row execute function ops.shoot_touch_updated_at();

drop trigger if exists trg_news_touch on ops.studio_news;
create trigger trg_news_touch before update on ops.studio_news
  for each row execute function ops.shoot_touch_updated_at();

drop trigger if exists trg_enquiries_touch on ops.enquiries;
create trigger trg_enquiries_touch before update on ops.enquiries
  for each row execute function ops.shoot_touch_updated_at();
