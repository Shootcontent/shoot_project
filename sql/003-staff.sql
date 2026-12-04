-- ═══════════════════════════════════════════════════════════════════════
-- SHOOT. Ops — migration 003: the team
-- Run AFTER 002-access-and-pins.sql.
--
-- PINs below are the INITIAL ones. Every person is forced to change theirs
-- on first sign-in (pin_must_change = true), so these stop working the
-- moment each person has used them once. Delete this file from wherever
-- you keep it once everyone is enrolled — it is a list of live PINs until
-- they are changed.
--
-- CHECK BEFORE RUNNING:
--   · days_per_week drives leave accrual. 5 is assumed for everyone.
--   · employment_type is assumed 'permanent'. Change where that is wrong.
--   · start_date is left null except Elad's. Fill them in — leave accrues
--     from the start date when there is no opening balance anchor.
-- ═══════════════════════════════════════════════════════════════════════

insert into ops.staff
  (full_name, preferred_name, role_level, job_title, work_email,
   employment_type, days_per_week, login_code, active)
values
  ('Elad Kirshenbaum', 'Elad',   'owner',   'Owner',            '', 'permanent', 5, 'ELAD',   true),
  ('Aiden Williams',   'Aiden',  'owner',   'Admin / developer','', 'freelance', 5, 'AIDEN',  true),
  ('Divine Buya',      'Divine', 'manager', 'Sales',            '', 'permanent', 5, 'DIVINE', true),
  ('Jorden-Lee Daid',  'Jorden', 'staff',   'Studio assistant', '', 'permanent', 5, 'JORDEN', true),
  ('Wilsy Kituka',     'Wilsy',  'staff',   'Studio assistant', '', 'permanent', 5, 'WILSY',  true)
on conflict (login_code) do nothing;

-- ── Initial PINs ───────────────────────────────────────────────────────
-- Hashed with bcrypt on the way in. The plain values never reach the table.
update ops.staff set pin_hash = extensions.crypt('411627', extensions.gen_salt('bf')),
  pin_set_at = now(), pin_must_change = true where login_code = 'ELAD';
update ops.staff set pin_hash = extensions.crypt('281816', extensions.gen_salt('bf')),
  pin_set_at = now(), pin_must_change = true where login_code = 'AIDEN';
update ops.staff set pin_hash = extensions.crypt('745133', extensions.gen_salt('bf')),
  pin_set_at = now(), pin_must_change = true where login_code = 'DIVINE';
update ops.staff set pin_hash = extensions.crypt('372316', extensions.gen_salt('bf')),
  pin_set_at = now(), pin_must_change = true where login_code = 'JORDEN';
update ops.staff set pin_hash = extensions.crypt('787351', extensions.gen_salt('bf')),
  pin_set_at = now(), pin_must_change = true where login_code = 'WILSY';

-- ── Passkey enrolment codes ────────────────────────────────────────────
-- Single use, 7 days. A code only ever buys the right to bind ONE device.
insert into ops.enrolment_codes (code, staff_id, expires_at)
select v.code, s.id, now() + interval '7 days'
from (values
  ('6VKXTH','ELAD'), ('2KH4J9','AIDEN'), ('TVTYW3','DIVINE'),
  ('D6WMAJ','JORDEN'), ('VJN9CY','WILSY')
) as v(code, lc)
join ops.staff s on s.login_code = v.lc
on conflict (code) do nothing;

-- ── Module access ──────────────────────────────────────────────────────
-- Left NULL on purpose: everyone gets their role default, and the owner
-- switches individual screens on or off per person from the Access screen.
-- Role defaults (ops.default_modules):
--   owner    every screen, including Reports and Access
--   manager  dashboard, calendar, bookings, pipeline, directory,
--            packages, members, team — NO reports, NO pay, NO access control
--   staff    directory, team
--   casual   team
--
-- Divine is a MANAGER, not an admin. She has 58 leads assigned in the
-- pipeline and cannot work them as plain staff. Manager in this system
-- does not mean admin: she cannot see pay or ID numbers (owner + passkey
-- only), cannot approve leave, cannot open Reports, and cannot change
-- anyone's access. If you want her on Directory and Team alone, change
-- 'manager' to 'staff' above and she loses the Pipeline with it.
--
-- To override one person, for example giving Jorden the calendar:
--   update ops.staff set modules = array['directory','team','calendar']
--    where login_code = 'JORDEN';
-- To put someone back on their role default:
--   update ops.staff set modules = null where login_code = 'JORDEN';

-- ── Check it landed ────────────────────────────────────────────────────
-- select a.staff_id, s.login_code, a.full_name, a.role_level,
--        a.modules_overridden, a.modules, a.has_pin, a.has_passkey,
--        a.pin_must_change
--   from ops.my_access a
--   join ops.staff s on s.id = a.staff_id
--  order by a.role_level, a.full_name;
