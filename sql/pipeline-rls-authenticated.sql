-- ═══════════════════════════════════════════════════════════════════════
-- Allow authenticated users (staff JWT) full access to pipeline tables.
-- Run this in the Supabase SQL Editor.
-- ═══════════════════════════════════════════════════════════════════════

-- shoot_prospects: authenticated staff can read and write all rows
drop policy if exists "authenticated full access" on shoot_prospects;
create policy "authenticated full access" on shoot_prospects
  for all to authenticated using (true) with check (true);

-- shoot_activities: authenticated staff can read and write all rows
drop policy if exists "authenticated full access" on shoot_activities;
create policy "authenticated full access" on shoot_activities
  for all to authenticated using (true) with check (true);
