-- ═══════════════════════════════════════════════════════════════════════
-- SHOOT. Ops — migration 006: the Incubator ledger
-- Run AFTER 005-charges-equipment-audit.sql.
--
-- THE MODEL
-- Every team member is a freelancer running a micro-business inside the
-- Incubator. SHOOT. holds the client relationship: clients book and pay
-- through our portal, we do the admin and the money. Each month nets what
-- a person earned against what they used, and they invoice us the
-- balance.
--
-- So this is a TWO-SIDED ledger, not a bill:
--   credit  work they did, business they brought in
--   debit   studio time and equipment they consumed
--   net     positive → they invoice us
--           negative → carried to next month, NEVER a demand for payment
--
-- WHAT IS DELIBERATELY NOT BUILT
-- How a freelancer earns is undecided. There is no default rate, no
-- fallback percentage, and no guess anywhere in this file. A job with no
-- earning rule resolves to `unpriced` and is counted separately on every
-- statement. That is the point: an invented 50% would quietly become the
-- number everyone works to, and nobody would notice it was made up.
-- When the model is settled it goes in ops.earning_rules as data.
-- ═══════════════════════════════════════════════════════════════════════

-- ── 1. Who is in the Incubator ─────────────────────────────────────────
alter table ops.staff
  add column if not exists in_incubator   boolean not null default false,
  add column if not exists incubator_from date,
  add column if not exists business_name  text default '',
  add column if not exists vat_number     text default '';

comment on column ops.staff.business_name is
  'The micro-business they trade as, which is what appears on the invoice they send us. Blank means they invoice in their own name.';

update ops.staff set in_incubator = true, incubator_from = current_date
 where login_code in ('DIVINE','JORDEN','WILSY') and in_incubator = false;

-- ── 2. Jobs — client work, and who gets credit for it ──────────────────
-- A job is one piece of client work. The money lives in Redis with the
-- booking; this is the attribution and earnings layer over it.
create table if not exists ops.jobs (
  id              uuid primary key default gen_random_uuid(),
  booking_ref     text,
  client_name     text not null default '',
  job_date        date not null,
  description     text default '',

  -- Credit can split: one person brings the client, another shoots it.
  sourced_by      uuid references ops.staff(id) on delete set null,
  delivered_by    uuid references ops.staff(id) on delete set null,

  client_paid_cents integer,
  studio          text check (studio is null or studio in ('curve','studio1','pool')),
  duration        text check (duration is null or duration in
                    ('90min','2hrs','3hrs','halfday','fullday')),
  deliverables    integer,

  status          text not null default 'open'
                    check (status in ('open','delivered','settled','cancelled')),
  note            text default '',
  created_at      timestamptz default now(),
  updated_at      timestamptz default now()
);

comment on table ops.jobs is
  'Client work attributed to a freelancer. booking_ref points at the booking in Redis — the money and the calendar live there, this adds who gets credit and what they earn. sourced_by and delivered_by are separate on purpose: bringing in a client and shooting it are different contributions and may be different people.';
comment on column ops.jobs.client_paid_cents is
  'What the client actually paid, from the booking. Needed for any percentage-based earning rule. Null means it has not been reconciled against the booking yet.';

create index if not exists idx_jobs_sourced on ops.jobs(sourced_by, job_date desc);
create index if not exists idx_jobs_delivered on ops.jobs(delivered_by, job_date desc);
create index if not exists idx_jobs_ref on ops.jobs(booking_ref);

drop trigger if exists trg_jobs_touch on ops.jobs;
create trigger trg_jobs_touch before update on ops.jobs
  for each row execute function ops.shoot_touch_updated_at();

drop trigger if exists trg_audit_jobs on ops.jobs;
create trigger trg_audit_jobs after insert or update or delete on ops.jobs
  for each row execute function ops.write_audit();

-- ── 3. Earning rules — empty until Elad decides ────────────────────────
create table if not exists ops.earning_rules (
  id             uuid primary key default gen_random_uuid(),
  staff_id       uuid references ops.staff(id) on delete cascade,
  role_for       text not null default 'delivered'
                   check (role_for in ('sourced','delivered')),
  basis          text not null check (basis in
                   ('revenue_share','session_fee','finder_fee','per_deliverable')),
  percent        numeric(5,2) check (percent is null or (percent >= 0 and percent <= 100)),
  amount_cents   integer,
  effective_from date not null default current_date,
  effective_to   date,
  note           text default '',
  created_at     timestamptz default now(),
  constraint earn_sane check (
    (basis in ('revenue_share','finder_fee') and percent is not null)
    or (basis in ('session_fee','per_deliverable') and amount_cents is not null)
  ),
  constraint earn_dates check (effective_to is null or effective_to > effective_from)
);

comment on table ops.earning_rules is
  'OWNER ONLY. How a freelancer earns. INTENTIONALLY EMPTY — the model is undecided, and a seeded default would become the de-facto deal without anyone agreeing to it. staff_id null means the rule applies to everyone in the Incubator. role_for separates sourcing a client from delivering the work, so one job can pay two people.';

create index if not exists idx_earn_staff on ops.earning_rules(staff_id, role_for, effective_from desc);

drop trigger if exists trg_audit_earn on ops.earning_rules;
create trigger trg_audit_earn after insert or update or delete on ops.earning_rules
  for each row execute function ops.write_audit();

-- The rule in force, preferring a person-specific one over the house rule.
create or replace function ops.earning_rule_for(
  p_staff_id uuid, p_role text, p_on date)
returns ops.earning_rules
language sql stable
set search_path = ops, public, pg_temp
as $$
  select r.* from ops.earning_rules r
   where (r.staff_id = p_staff_id or r.staff_id is null)
     and r.role_for = p_role
     and r.effective_from <= p_on
     and (r.effective_to is null or r.effective_to > p_on)
   order by (r.staff_id is not null) desc, r.effective_from desc
   limit 1
$$;

create or replace function ops.calc_earning(p_job_id uuid, p_role text)
returns table (amount_cents integer, basis text, note text)
language plpgsql stable
set search_path = ops, public, pg_temp
as $$
declare
  j ops.jobs;
  r ops.earning_rules;
  who uuid;
begin
  select * into j from ops.jobs where id = p_job_id;
  if not found then
    return query select null::integer, 'no_job', 'Job not found'::text; return;
  end if;

  who := case p_role when 'sourced' then j.sourced_by else j.delivered_by end;
  if who is null then
    return query select null::integer, 'unattributed',
      format('Nobody is recorded as having %s this job', p_role); return;
  end if;

  r := ops.earning_rule_for(who, p_role, j.job_date);

  -- No rule is NOT zero. It means the deal has not been agreed.
  if r.id is null then
    return query select null::integer, 'unpriced',
      'No earning rule on file — agree the arrangement before this is settled'::text;
    return;
  end if;

  if r.basis in ('revenue_share','finder_fee') then
    if j.client_paid_cents is null then
      return query select null::integer, 'awaiting_amount',
        'Percentage rule, but what the client paid has not been reconciled yet'::text;
      return;
    end if;
    return query select round(j.client_paid_cents * r.percent / 100.0)::integer, r.basis,
      format('%s%% of R%s', r.percent, round(j.client_paid_cents / 100.0, 2));
  elsif r.basis = 'session_fee' then
    return query select r.amount_cents, r.basis, 'Session fee'::text;
  else
    if j.deliverables is null then
      return query select null::integer, 'awaiting_count',
        'Per-deliverable rule, but the count has not been entered'::text;
      return;
    end if;
    return query select (r.amount_cents * j.deliverables)::integer, r.basis,
      format('%s deliverables at R%s each', j.deliverables, round(r.amount_cents / 100.0, 2));
  end if;
end;
$$;

grant execute on function ops.earning_rule_for(uuid, text, date),
                         ops.calc_earning(uuid, text) to authenticated, service_role;

-- ── 4. The ledger ──────────────────────────────────────────────────────
-- Append-only. A correction is a new line, never an edit — same reason as
-- the audit log. Every line carries the frozen amount, so re-running a
-- month cannot change a month that has already been invoiced.
create table if not exists ops.ledger (
  id           bigserial primary key,
  staff_id     uuid not null references ops.staff(id) on delete cascade,
  month        date not null,
  kind         text not null check (kind in
                 ('earning','studio_usage','equipment_usage',
                  'adjustment','carry_forward','invoiced')),
  -- Positive = we owe them. Negative = they consumed value.
  amount_cents integer not null,
  source_table text default '',
  source_id    text default '',
  description  text not null default '',
  created_by   text default '',
  created_at   timestamptz default now()
);

comment on table ops.ledger is
  'Append only, and one line per thing that happened. Positive means SHOOT. owes them, negative means they consumed something. A correction is another line with the opposite sign and a description saying why — never an edit, because a ledger you can edit settles no argument.';
comment on column ops.ledger.month is
  'First of the month this line belongs to. Set it from the job or booking date, not from when the line was written, so a late entry lands in the month the work happened.';

create index if not exists idx_ledger_staff_month on ops.ledger(staff_id, month);
create index if not exists idx_ledger_source on ops.ledger(source_table, source_id);

-- ── 5. Monthly statements ──────────────────────────────────────────────
create table if not exists ops.statements (
  id               uuid primary key default gen_random_uuid(),
  staff_id         uuid not null references ops.staff(id) on delete cascade,
  month            date not null,
  opening_cents    integer not null default 0,
  earnings_cents   integer not null default 0,
  usage_cents      integer not null default 0,
  adjustment_cents integer not null default 0,
  closing_cents    integer not null default 0,
  unpriced_lines   integer not null default 0,
  status           text not null default 'draft'
                     check (status in ('draft','issued','invoiced','paid')),
  issued_at        timestamptz,
  invoice_ref      text default '',
  invoice_cents    integer,
  paid_at          timestamptz,
  note             text default '',
  created_at       timestamptz default now(),
  unique (staff_id, month)
);

comment on table ops.statements is
  'One per person per month. closing_cents positive means they invoice us that amount; negative carries into next month''s opening and is NEVER collected — a quiet month is not a debt. A statement must not leave draft while unpriced_lines is above zero.';

drop trigger if exists trg_audit_stmt on ops.statements;
create trigger trg_audit_stmt after insert or update or delete on ops.statements
  for each row execute function ops.write_audit();

-- Live view of a month, before it is frozen into a statement.
create or replace view ops.ledger_month as
select l.staff_id,
       s.full_name,
       s.business_name,
       l.month,
       sum(l.amount_cents) filter (where l.kind = 'earning')         as earnings_cents,
       -sum(l.amount_cents) filter (where l.kind in ('studio_usage','equipment_usage')) as usage_cents,
       sum(l.amount_cents) filter (where l.kind = 'adjustment')      as adjustment_cents,
       sum(l.amount_cents) filter (where l.kind = 'carry_forward')   as opening_cents,
       sum(l.amount_cents)                                           as net_cents
from ops.ledger l
join ops.staff s on s.id = l.staff_id
group by l.staff_id, s.full_name, s.business_name, l.month;

comment on view ops.ledger_month is
  'What a month currently adds up to. usage_cents is shown POSITIVE for reading, though it is stored negative — net_cents is the figure that matters and it sums the raw signs.';

grant select on ops.ledger_month to authenticated;

-- Anything in the month that nobody has priced yet.
create or replace view ops.unpriced_work as
select j.id as job_id, j.job_date, j.client_name, j.description,
       j.sourced_by, j.delivered_by,
       (select basis from ops.calc_earning(j.id, 'delivered')) as delivered_state,
       (select basis from ops.calc_earning(j.id, 'sourced'))   as sourced_state
from ops.jobs j
where j.status in ('open','delivered')
  and (
    (select amount_cents from ops.calc_earning(j.id, 'delivered')) is null
    or (j.sourced_by is not null
        and (select amount_cents from ops.calc_earning(j.id, 'sourced')) is null)
  );

comment on view ops.unpriced_work is
  'Jobs that cannot be turned into money yet, and why. Read this BEFORE issuing any statement. The usual causes: no earning rule agreed, the client payment not reconciled, or nobody recorded as having done the work.';

grant select on ops.unpriced_work to authenticated;

-- ── 6. RLS ─────────────────────────────────────────────────────────────
alter table ops.jobs          enable row level security;
alter table ops.earning_rules enable row level security;
alter table ops.ledger        enable row level security;
alter table ops.statements    enable row level security;

-- A freelancer sees their own jobs and may log work; the owner sees all.
create policy jobs_read on ops.jobs for select to authenticated
  using (sourced_by = ops.current_staff_id()
         or delivered_by = ops.current_staff_id()
         or ops.is_manager());
create policy jobs_write on ops.jobs for insert to authenticated
  with check (delivered_by = ops.current_staff_id() or ops.is_manager());
create policy jobs_update on ops.jobs for update to authenticated
  using (ops.is_manager() or (delivered_by = ops.current_staff_id() and status = 'open'))
  with check (ops.is_manager() or (delivered_by = ops.current_staff_id() and status in ('open','delivered')));

-- What anyone earns is between them and Elad.
create policy earn_owner on ops.earning_rules for all to authenticated
  using (ops.is_owner_strong()) with check (ops.is_owner_strong());

-- You see your own ledger. Nobody writes to it by hand.
create policy ledger_read on ops.ledger for select to authenticated
  using (staff_id = ops.current_staff_id() or ops.is_owner());

create policy stmt_read on ops.statements for select to authenticated
  using (staff_id = ops.current_staff_id() or ops.is_owner());
create policy stmt_owner on ops.statements for all to authenticated
  using (ops.is_owner()) with check (ops.is_owner());

grant select, insert, update on ops.jobs to authenticated;
grant select on ops.ledger to authenticated;
grant select, insert, update on ops.statements to authenticated;
grant select, insert, update, delete on ops.earning_rules to authenticated;
grant select, insert on ops.ledger to service_role;
grant usage, select on sequence ops.ledger_id_seq to authenticated, service_role;

-- Nobody edits the ledger, including owners. Corrections are new lines.
revoke update, delete on ops.ledger from authenticated, anon, service_role;
revoke all on ops.earning_rules from anon, service_role;

-- ── 7. Close a month ───────────────────────────────────────────────────
create or replace function ops.close_month(p_staff_id uuid, p_month date)
returns ops.statements
language plpgsql security definer
set search_path = ops, public, pg_temp
as $$
declare
  m        date := date_trunc('month', p_month)::date;
  prev     date := (m - interval '1 month')::date;
  opening  integer := 0;
  earn     integer := 0;
  use_     integer := 0;
  adj      integer := 0;
  unp      integer := 0;
  st       ops.statements;
begin
  if not ops.is_owner() then
    raise exception 'Only the owner can close a month';
  end if;

  -- Last month's closing carries in, in either direction.
  select coalesce(closing_cents, 0) into opening
    from ops.statements where staff_id = p_staff_id and month = prev;
  opening := coalesce(opening, 0);

  select coalesce(sum(amount_cents) filter (where kind = 'earning'), 0),
         coalesce(sum(amount_cents) filter (where kind in ('studio_usage','equipment_usage')), 0),
         coalesce(sum(amount_cents) filter (where kind = 'adjustment'), 0)
    into earn, use_, adj
    from ops.ledger where staff_id = p_staff_id and month = m;

  select count(*) into unp from ops.unpriced_work w
   where (w.delivered_by = p_staff_id or w.sourced_by = p_staff_id)
     and date_trunc('month', w.job_date)::date = m;

  insert into ops.statements
    (staff_id, month, opening_cents, earnings_cents, usage_cents,
     adjustment_cents, closing_cents, unpriced_lines, status)
  values
    (p_staff_id, m, opening, earn, -use_, adj, opening + earn + use_ + adj, unp, 'draft')
  on conflict (staff_id, month) do update set
    opening_cents    = excluded.opening_cents,
    earnings_cents   = excluded.earnings_cents,
    usage_cents      = excluded.usage_cents,
    adjustment_cents = excluded.adjustment_cents,
    closing_cents    = excluded.closing_cents,
    unpriced_lines   = excluded.unpriced_lines
  -- A month already issued is closed. Re-running must not silently
  -- rewrite a figure someone has already invoiced against.
  where ops.statements.status = 'draft'
  returning * into st;

  if st.id is null then
    select * into st from ops.statements where staff_id = p_staff_id and month = m;
    raise notice 'Statement for % is already %, left untouched', m, st.status;
  end if;

  return st;
end;
$$;

comment on function ops.close_month(uuid, date) is
  'Rebuilds a DRAFT statement from the ledger. Refuses to touch one that has been issued, invoiced or paid. Carries the previous month''s closing in as opening, in either direction — a negative balance follows the person forward and is never collected.';

revoke all on function ops.close_month(uuid, date) from public, anon;
grant execute on function ops.close_month(uuid, date) to authenticated;
