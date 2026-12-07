-- ═══════════════════════════════════════════════════════════════════════
-- SHOOT. Ops — migration 007: monthly portfolio allowance
-- Run AFTER 006-incubator-ledger.sql.
--
-- WHAT THIS IS FOR
-- A freelancer in the Incubator gets some studio time each month for
-- their own portfolio work. Client work is different — the client pays
-- for that, so it does not touch the allowance.
--
-- WHAT IS DELIBERATELY NOT SET
-- No allowance is seeded. Nobody has agreed how many hours a month each
-- person gets, and a number invented here would become the deal inside a
-- fortnight. Until one is set, portfolio hours are TRACKED AND REPORTED
-- but not blocked — people keep working, Elad sees the usage building up,
-- and `untracked` appears next to it so nobody mistakes silence for
-- permission.
--
-- That is the opposite of how the charging rules behave, and on purpose:
-- an unpriced invoice line can safely wait, but a person standing in a
-- studio cannot.
-- ═══════════════════════════════════════════════════════════════════════

create table if not exists ops.staff_allowances (
  id              uuid primary key default gen_random_uuid(),
  staff_id        uuid references ops.staff(id) on delete cascade,
  hours_per_month numeric(5,1) not null check (hours_per_month >= 0),
  -- What happens once it is used up:
  --   charge   book it, bill the overage at their normal facility rate
  --   approve  needs Elad before it is confirmed
  --   block    refuse it
  over_allowance  text not null default 'approve'
                    check (over_allowance in ('charge','approve','block')),
  rollover        boolean not null default false,
  effective_from  date not null default current_date,
  effective_to    date,
  note            text default '',
  created_at      timestamptz default now(),
  constraint allow_dates check (effective_to is null or effective_to > effective_from)
);

comment on table ops.staff_allowances is
  'OWNER ONLY. Monthly portfolio hours per person. staff_id null is a house rule covering everyone in the Incubator; a row with a staff_id overrides it for that person. Effective-dated, so changing the allowance is a new row and last month stays reproducible.';
comment on column ops.staff_allowances.rollover is
  'False means unused hours expire at month end. True carries them forward. Default false — rollover quietly builds a liability nobody is tracking.';

create index if not exists idx_allow_staff on ops.staff_allowances(staff_id, effective_from desc);

drop trigger if exists trg_audit_allow on ops.staff_allowances;
create trigger trg_audit_allow after insert or update or delete on ops.staff_allowances
  for each row execute function ops.write_audit();

-- The allowance in force, person-specific beating the house rule.
create or replace function ops.allowance_for(p_staff_id uuid, p_on date)
returns ops.staff_allowances
language sql stable
set search_path = ops, public, pg_temp
as $$
  select a.* from ops.staff_allowances a
   where (a.staff_id = p_staff_id or a.staff_id is null)
     and a.effective_from <= p_on
     and (a.effective_to is null or a.effective_to > p_on)
   order by (a.staff_id is not null) desc, a.effective_from desc
   limit 1
$$;

-- Hours of confirmed PORTFOLIO time in a month. Client work is excluded:
-- the client paid for that room.
create or replace function ops.portfolio_hours_used(p_staff_id uuid, p_month date)
returns numeric
language sql stable
set search_path = ops, public, pg_temp
as $$
  select coalesce(sum(
    case b.duration when '90min' then 1.5 when '2hrs' then 2 when '3hrs' then 3
                    when 'halfday' then 5 else 10 end), 0)
  from ops.studio_bookings b
  where b.staff_id = p_staff_id
    and b.is_personal
    and b.status = 'confirmed'
    and date_trunc('month', b.booking_date) = date_trunc('month', p_month)
$$;

/**
 * Can this person book this portfolio session?
 * Call it BEFORE writing the booking, and show the verdict to the person —
 * being told "that puts you 2 hours over" before they book is worth more
 * than finding out on a statement three weeks later.
 */
create or replace function ops.allowance_check(
  p_staff_id uuid, p_date date, p_duration text)
returns table (
  verdict      text,     -- ok | over_charge | over_approve | over_block | untracked
  allowed      numeric,
  used         numeric,
  this_booking numeric,
  remaining    numeric,
  message      text
)
language plpgsql stable
set search_path = ops, public, pg_temp
as $$
declare
  a    ops.staff_allowances;
  used numeric;
  hrs  numeric := case p_duration when '90min' then 1.5 when '2hrs' then 2
                                  when '3hrs' then 3 when 'halfday' then 5 else 10 end;
  left_ numeric;
begin
  a    := ops.allowance_for(p_staff_id, p_date);
  used := ops.portfolio_hours_used(p_staff_id, p_date);

  -- No allowance agreed yet. Let them work; make the usage visible.
  if a.id is null then
    return query select 'untracked', null::numeric, used, hrs, null::numeric,
      format('No monthly allowance set yet. %s hours of portfolio time used this month.', used);
    return;
  end if;

  left_ := a.hours_per_month - used;

  if hrs <= left_ then
    return query select 'ok', a.hours_per_month, used, hrs, left_ - hrs,
      format('%s of %s hours left this month after this booking.',
             trim_scale(left_ - hrs), trim_scale(a.hours_per_month));
  else
    return query select
      case a.over_allowance when 'charge'  then 'over_charge'
                            when 'block'   then 'over_block'
                            else 'over_approve' end,
      a.hours_per_month, used, hrs, left_,
      case a.over_allowance
        when 'charge' then format('This is %s hours over your %s. The overage will be charged at your facility rate.',
                                  trim_scale(hrs - greatest(left_,0)), trim_scale(a.hours_per_month))
        when 'block'  then format('This is %s hours over your %s for the month.',
                                  trim_scale(hrs - greatest(left_,0)), trim_scale(a.hours_per_month))
        else format('This is %s hours over your %s, so it needs Elad to approve it.',
                    trim_scale(hrs - greatest(left_,0)), trim_scale(a.hours_per_month))
      end;
  end if;
end;
$$;

grant execute on function ops.allowance_for(uuid, date),
                         ops.portfolio_hours_used(uuid, date),
                         ops.allowance_check(uuid, date, text)
  to authenticated, service_role;

-- What each person has used this month, for the owner and for them.
create or replace view ops.allowance_this_month as
select s.id as staff_id,
       s.full_name,
       s.preferred_name,
       (ops.allowance_for(s.id, current_date)).hours_per_month as allowed_hours,
       ops.portfolio_hours_used(s.id, current_date)            as used_hours,
       (ops.allowance_for(s.id, current_date)).over_allowance  as over_rule,
       case when (ops.allowance_for(s.id, current_date)).id is null then true else false end
         as untracked
from ops.staff s
where s.active and s.in_incubator;

comment on view ops.allowance_this_month is
  'Portfolio hours used against allowance, this month. untracked = true means no allowance has been agreed for that person yet, so used_hours is a record, not a limit.';

grant select on ops.allowance_this_month to authenticated;

alter table ops.staff_allowances enable row level security;

-- Your own allowance is yours to see; everyone else's is Elad's business.
create policy allow_read on ops.staff_allowances for select to authenticated
  using (staff_id = ops.current_staff_id() or staff_id is null or ops.is_owner());
create policy allow_owner on ops.staff_allowances for all to authenticated
  using (ops.is_owner_strong()) with check (ops.is_owner_strong());

grant select, insert, update, delete on ops.staff_allowances to authenticated;
revoke all on ops.staff_allowances from anon, service_role;
