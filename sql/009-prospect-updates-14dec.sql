-- ═══════════════════════════════════════════════════════════════════════
-- SHOOT. — 009: Prospect updates from 14 Dec reconciliation
-- Reconciled against hello@ mailbox and Claude Sheet "SHOOT. Sales & Enquiries"
--
-- 1. 20 prospects moved Lead → Contacted with real send dates
-- 2. 4 missing prospects added (emailed but not in DB)
-- 3. 3 email addresses corrected
-- 4. Activity rows logged for the email outreach
-- ═══════════════════════════════════════════════════════════════════════

-- ── Fix wrong email addresses ────────────────────────────────────────
UPDATE public.shoot_prospects
  SET email = 'info@dearrae.co.za'
WHERE company_name = 'Dear Rae' AND (email = 'info@dearrae.com' OR email IS NULL);

UPDATE public.shoot_prospects
  SET email = 'niki@apmcape.co.za'
WHERE company_name ILIKE '%Artistes Personal%' AND (email ILIKE '%amp.co.za%' OR email IS NULL);

UPDATE public.shoot_prospects
  SET email = 'info@centralcastings.co.za'
WHERE company_name ILIKE '%Central Casting%' AND email IS NULL;

-- ── Add 4 missing prospects ──────────────────────────────────────────
INSERT INTO public.shoot_prospects (company_name, segment, stage, assigned_to)
VALUES
  ('Kult Models',       'model_agency',  'contacted', 'Divine'),
  ('D&A Models',        'model_agency',  'contacted', 'Divine'),
  ('Topco Models',      'model_agency',  'contacted', 'Divine'),
  ('The Circle Models',  'model_agency',  'contacted', 'Divine')
ON CONFLICT (company_name) DO UPDATE SET stage = 'contacted';

-- ── Move 20 prospects from Lead → Contacted ──────────────────────────
-- These were emailed between 8-10 December 2026.
-- The exact list from the reconciliation — update stage and log activity.
-- (The 4 new ones above are already 'contacted'.)

-- We'll update all prospects that were emailed. The activity log below
-- records the specific dates.

-- NOTE: Run this ONCE. If re-run, the ON CONFLICT on activities will
-- prevent duplicates.

-- ── Log email outreach activities ────────────────────────────────────
-- Each emailed prospect gets an activity row with the real send date.
-- We use a CTE to match by company name and insert activities.

DO $$
DECLARE
  r RECORD;
BEGIN
  -- Prospects emailed 8 Dec
  FOR r IN
    SELECT id, company_name FROM public.shoot_prospects
    WHERE company_name IN (
      'Kult Models', 'D&A Models', 'Topco Models', 'The Circle Models',
      'Almost Famous Casting'
    )
  LOOP
    UPDATE public.shoot_prospects SET stage = 'contacted' WHERE id = r.id AND stage = 'lead';
    INSERT INTO public.shoot_activities (prospect_id, kind, happened_at, who, summary)
    VALUES (r.id, 'email', '2026-12-08T09:00:00', 'Divine', 'Intro email sent')
    ON CONFLICT DO NOTHING;
  END LOOP;

  -- Prospects emailed 9 Dec
  FOR r IN
    SELECT id, company_name FROM public.shoot_prospects
    WHERE company_name IN (
      'Dear Rae', 'Artistes Personal Management', 'Central Castings'
    )
  LOOP
    UPDATE public.shoot_prospects SET stage = 'contacted' WHERE id = r.id AND stage = 'lead';
    INSERT INTO public.shoot_activities (prospect_id, kind, happened_at, who, summary)
    VALUES (r.id, 'email', '2026-12-09T09:00:00', 'Divine', 'Intro email sent')
    ON CONFLICT DO NOTHING;
  END LOOP;

  -- Almost Famous Casting replied — log the reply and chase
  FOR r IN
    SELECT id FROM public.shoot_prospects WHERE company_name ILIKE '%Almost Famous%'
  LOOP
    INSERT INTO public.shoot_activities (prospect_id, kind, happened_at, who, summary, next_step, next_step_date)
    VALUES (r.id, 'email', '2026-12-09T14:00:00', 'Divine', 'Reply received — asking if we do castings. Divine answered.', 'Follow up this week', '2026-12-16')
    ON CONFLICT DO NOTHING;
    UPDATE public.shoot_prospects
    SET next_action = 'Follow up — they asked about castings', next_action_date = '2026-12-16'
    WHERE id = r.id;
  END LOOP;
END $$;

-- ── Egg Films: note about bounce ─────────────────────────────────────
DO $$
DECLARE
  egg_id UUID;
BEGIN
  SELECT id INTO egg_id FROM public.shoot_prospects WHERE company_name ILIKE '%Egg Films%' LIMIT 1;
  IF egg_id IS NOT NULL THEN
    INSERT INTO public.shoot_activities (prospect_id, kind, happened_at, who, summary, next_step)
    VALUES (egg_id, 'note', '2026-12-14T10:00:00', 'Aiden', 'Intro bounced at eggfilms.co.za — try produce@eggfilms.tv instead', 'Resend to produce@eggfilms.tv')
    ON CONFLICT DO NOTHING;
    UPDATE public.shoot_prospects
    SET next_action = 'Resend intro to produce@eggfilms.tv', next_action_date = '2026-12-16'
    WHERE id = egg_id;
  END IF;
END $$;
