-- ═══════════════════════════════════════════════════════════════════════
-- SHOOT. Ops — migration 002
-- Adds: PIN sign-in, per-user module permissions, and a proper split
--       between "owner" and "manager".
-- Run AFTER shoot-ops-schema.sql, BEFORE 003-staff.sql.
-- ═══════════════════════════════════════════════════════════════════════

-- Supabase keeps extensions in the `extensions` schema, not public, so
-- crypt() and gen_salt() must be schema-qualified or reached via a
-- search_path that includes it. Unqualified calls fail with
-- "function crypt(text, text) does not exist", which reads like a missing
-- extension when it is really a missing search_path.
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- ── 1. Split owner from manager ────────────────────────────────────────
-- The original ops.is_owner() returned true for BOTH 'owner' and 'manager',
-- which meant promoting anyone to manager handed them every colleague's ID
-- number and pay. Divine needs the Pipeline; she does not need payroll.
-- So: is_owner() is now strictly owner, and is_manager() covers both.

create or replace function ops.is_owner()
returns boolean
language sql stable
set search_path = ops, public, pg_temp
as $$ select coalesce(auth.jwt() ->> 'role_level', '') = 'owner' $$;

create or replace function ops.is_manager()
returns boolean
language sql stable
set search_path = ops, public, pg_temp
as $$ select coalesce(auth.jwt() ->> 'role_level', '') in ('owner','manager') $$;

-- How the person signed in: 'passkey' or 'pin'. A 6-digit PIN is fine for
-- clocking in on a shared device; it is NOT enough to open payroll.
create or replace function ops.auth_method()
returns text
language sql stable
set search_path = ops, public, pg_temp
as $$ select coalesce(auth.jwt() ->> 'amr', '') $$;

create or replace function ops.is_owner_strong()
returns boolean
language sql stable
set search_path = ops, public, pg_temp
as $$ select ops.is_owner() and ops.auth_method() = 'passkey' $$;

comment on function ops.is_owner_strong() is
  'Owner AND signed in with a passkey. Guards staff_private only. A PIN can be watched over a shoulder or shared; a passkey cannot leave the phone. Pay and ID numbers are worth that extra step.';

grant execute on function ops.is_manager(), ops.auth_method(),
                         ops.is_owner_strong() to authenticated;
grant execute on function ops.is_manager(), ops.auth_method() to service_role;

-- ── 2. PIN sign-in ─────────────────────────────────────────────────────
alter table ops.staff
  add column if not exists pin_hash      text,
  add column if not exists pin_set_at    timestamptz,
  add column if not exists pin_must_change boolean not null default true,
  add column if not exists login_code    text unique;

comment on column ops.staff.login_code is
  'The short code a person types with their PIN, so no name list is exposed on the sign-in screen. Stable; the PIN is the secret, this is only the handle.';
comment on column ops.staff.pin_hash is
  'bcrypt via pgcrypto. Never store or log a PIN in the clear; the app only ever sends it to the verify endpoint.';
comment on column ops.staff.pin_must_change is
  'True on a PIN the owner issued or reset. The app forces a change on next sign-in, so the owner does not stay able to clock someone in as them.';

-- Brute-force protection: a 6-digit PIN is 1,000,000 guesses, which is
-- nothing without a lockout.
create table if not exists ops.pin_attempts (
  id          bigserial primary key,
  login_code  text not null,
  ok          boolean not null,
  at          timestamptz not null default now()
);
create index if not exists idx_pin_attempts on ops.pin_attempts(login_code, at desc);

alter table ops.pin_attempts enable row level security;
create policy pin_attempts_owner on ops.pin_attempts for select to authenticated
  using (ops.is_owner());
grant select on ops.pin_attempts to authenticated;
grant select, insert on ops.pin_attempts to service_role;
grant usage, select on sequence ops.pin_attempts_id_seq to service_role;

-- Set or change a PIN. Runs as definer so the hash never leaves the server.
create or replace function ops.set_pin(p_staff_id uuid, p_pin text, p_forced boolean default false)
returns void
language plpgsql security definer
set search_path = ops, public, extensions, pg_temp
as $$
begin
  if p_pin !~ '^[0-9]{6}$' then
    raise exception 'PIN must be exactly 6 digits';
  end if;
  if p_pin ~ '^(.)\1{5}$' then
    raise exception 'PIN cannot be the same digit six times';
  end if;
  if p_pin in ('123456','654321','012345','543210') then
    raise exception 'PIN is too easy to guess';
  end if;

  -- You may change your own; an owner may reset anyone's.
  if not (p_staff_id = ops.current_staff_id() or ops.is_owner()) then
    raise exception 'Not allowed to change that PIN';
  end if;

  update ops.staff
     set pin_hash        = crypt(p_pin, gen_salt('bf')),
         pin_set_at      = now(),
         -- An owner resetting someone else's forces a change; your own does not.
         pin_must_change = case when p_staff_id = ops.current_staff_id()
                                then false else coalesce(p_forced, true) end
   where id = p_staff_id;
end;
$$;

revoke all on function ops.set_pin(uuid, text, boolean) from public, anon;
grant execute on function ops.set_pin(uuid, text, boolean) to authenticated;

-- Verify a PIN. SECURITY DEFINER so the hash is compared inside the
-- database and never travels. Granted to service_role ONLY — if the anon
-- key could call this, the whole PIN space is a few hours of guessing.
create or replace function ops.verify_pin(p_login_code text, p_pin text)
returns table (staff_id uuid, full_name text, preferred_name text,
               role_level text, pin_must_change boolean)
language plpgsql security definer
set search_path = ops, public, extensions, pg_temp
as $$
declare
  v_fails int;
begin
  -- 5 failures in 15 minutes locks that login code for the window.
  select count(*) into v_fails
    from ops.pin_attempts a
   where a.login_code = upper(p_login_code)
     and a.ok = false
     and a.at > now() - interval '15 minutes';

  if v_fails >= 5 then
    raise exception 'Too many attempts. Try again in 15 minutes.'
      using errcode = 'P0001';
  end if;

  return query
  with hit as (
    select s.id, s.full_name, s.preferred_name, s.role_level, s.pin_must_change
      from ops.staff s
     where s.login_code = upper(p_login_code)
       and s.active
       and s.pin_hash is not null
       and s.pin_hash = extensions.crypt(p_pin, s.pin_hash)
  ), logged as (
    insert into ops.pin_attempts (login_code, ok)
    select upper(p_login_code), exists (select 1 from hit)
    returning 1
  )
  select h.id, h.full_name, h.preferred_name, h.role_level, h.pin_must_change
    from hit h, logged;
end;
$$;

revoke all on function ops.verify_pin(text, text) from public, anon, authenticated;
grant execute on function ops.verify_pin(text, text) to service_role;

-- ── 3. Per-user module permissions ─────────────────────────────────────
-- Role sets a sensible default; `modules` overrides it per person, so the
-- owner can switch any screen on or off for anyone without changing roles.
alter table ops.staff
  add column if not exists modules text[];

comment on column ops.staff.modules is
  'NULL = use the role default from ops.default_modules(). A non-null array is the explicit list of module ids this person sees, and it is the whole list — not an addition to the default. Valid ids: dashboard, calendar, bookings, pipeline, directory, packages, members, reports, team, access.';

create or replace function ops.default_modules(p_role text)
returns text[]
language sql immutable
set search_path = ops, public, pg_temp
as $$
  select case p_role
    when 'owner'   then array['dashboard','calendar','bookings','pipeline',
                              'directory','packages','members','reports','team','access']
    when 'manager' then array['dashboard','calendar','bookings','pipeline',
                              'directory','packages','members','team']
    when 'staff'   then array['directory','team']
    else                array['team']
  end
$$;

create or replace view ops.my_access as
select s.id            as staff_id,
       s.full_name,
       s.preferred_name,
       s.role_level,
       coalesce(s.modules, ops.default_modules(s.role_level)) as modules,
       (s.modules is not null)                                as modules_overridden,
       s.pin_must_change,
       (s.pin_hash is not null)                               as has_pin,
       exists (select 1 from ops.webauthn_creds w where w.staff_id = s.id) as has_passkey
from ops.staff s
where s.active;

comment on view ops.my_access is
  'What each person may open. The app reads this to build navigation. It is a convenience, NOT the security boundary — RLS on each table is. Hiding a nav item stops an honest mistake; the policies stop everything else.';

grant select on ops.my_access to authenticated;

-- ── 4. Repoint the policies onto the new split ─────────────────────────
-- Owner only: pay, leave decisions, HR reference data, access control.
-- Manager too: broadcasts, tasks, operational work.

drop policy if exists private_owner_only on ops.staff_private;
create policy private_owner_only on ops.staff_private for all to authenticated
  using (ops.is_owner_strong()) with check (ops.is_owner_strong());

drop policy if exists staff_read on ops.staff;
create policy staff_read on ops.staff for select to authenticated
  using (active or ops.is_owner());

drop policy if exists staff_owner_write on ops.staff;
create policy staff_owner_write on ops.staff for all to authenticated
  using (ops.is_owner()) with check (ops.is_owner());

-- Only an owner decides leave. A manager may not approve their own team's.
drop policy if exists leave_update on ops.leave_requests;
create policy leave_update on ops.leave_requests for update to authenticated
  using (ops.is_owner() or (staff_id = ops.current_staff_id() and status = 'pending'))
  with check (ops.is_owner() or (staff_id = ops.current_staff_id() and status in ('pending','cancelled')));

-- Broadcasts and tasks are operational: a manager runs those.
drop policy if exists bc_owner_write on ops.broadcasts;
create policy bc_manager_write on ops.broadcasts for all to authenticated
  using (ops.is_manager()) with check (ops.is_manager());

drop policy if exists task_owner_write on ops.tasks;
create policy task_manager_write on ops.tasks for insert to authenticated
  with check (ops.is_manager());

drop policy if exists task_owner_delete on ops.tasks;
create policy task_manager_delete on ops.tasks for delete to authenticated
  using (ops.is_manager());

drop policy if exists task_update on ops.tasks;
create policy task_update on ops.tasks for update to authenticated
  using (assigned_to = ops.current_staff_id() or ops.is_manager())
  with check (assigned_to = ops.current_staff_id() or ops.is_manager());

drop policy if exists task_read on ops.tasks;
create policy task_read on ops.tasks for select to authenticated
  using (assigned_to = ops.current_staff_id() or assigned_to is null or ops.is_manager());

-- Service role needs to read the PIN hash and login code at sign-in,
-- before any token exists. It already has select on ops.staff.
-- ═══════════════════════════════════════════════════════════════════════
