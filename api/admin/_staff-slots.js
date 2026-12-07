/**
 * ADD THIS TO THE BOOKING SITE (Shootcontent/shoot_project) as
 * api/staff-slots.js, then set STAFF_SLOTS_SECRET in Vercel.
 *
 * WHY IT HAS TO LIVE HERE AND NOT IN THE OPS APP
 * Availability is decided from booking:intervals:{studio}:{date} in Redis.
 * The ops app has no business holding REDIS_URL, and a second copy of the
 * blocking logic would drift from this one. So the ops app asks, and this
 * endpoint — which already has the booking system next to it — answers.
 *
 * WHY IT IS NOT JUST A CALL TO createBlock()
 * createBlock() returns `confirmedConflicts` and creates the block ANYWAY.
 * That is right for an admin deliberately blocking over a booking. It is
 * wrong for staff self-service, where it would double-book a paying
 * client. It also only inspects `c:` entries, so it will happily let two
 * staff block the same slot. This endpoint checks BOTH `c:` and `b:` and
 * refuses before it writes anything.
 *
 *   POST /api/staff-slots   { action: 'check' | 'block' | 'release', … }
 *   Header: x-staff-slots-secret: <STAFF_SLOTS_SECRET>
 *
 * The secret goes in a HEADER, never a query string. Query strings end up
 * in access logs, proxy logs, browser history and Referer headers — which
 * is the problem with api/admin/_util.js and shouldn't be repeated.
 */

import jwt from 'jsonwebtoken';
import { createBlock, removeBlock, timeToMins, minsToTime } from '../_slot-block.js';
import { kv, kvHGetAll } from '../_kv.js';

const DURATION_MINS = { '90min': 90, '2hrs': 120, '3hrs': 180, halfday: 300, fullday: 600 };
const STUDIOS = ['curve', 'studio1', 'pool'];

/**
 * Accepts EITHER:
 *   1. x-staff-slots-secret header (server-to-server), OR
 *   2. Bearer JWT from the PIN/passkey auth (browser staff app)
 */
function unauthorised(req) {
  // 1. Shared secret — server-to-server calls
  const want = process.env.STAFF_SLOTS_SECRET;
  if (want) {
    const got = req.headers['x-staff-slots-secret'];
    if (got && got === want) return null;
  }

  // 2. JWT Bearer token — browser staff app
  const auth = req.headers['authorization'] || '';
  if (auth.startsWith('Bearer ')) {
    const secret = process.env.SUPABASE_JWT_SECRET;
    if (secret) {
      try {
        jwt.verify(auth.slice(7), secret);
        return null; // any authenticated staff member can book
      } catch {}
    }
  }

  if (!want) return 'STAFF_SLOTS_SECRET is not configured';
  return 'Unauthorised';
}

/** Everything occupying this studio/date, confirmed bookings AND blocks. */
async function occupied(studio, date) {
  const raw = await kvHGetAll(`booking:intervals:${studio}:${date}`);
  const out = [];
  for (const [field, val] of Object.entries(raw || {})) {
    // c: confirmed booking, b: block, p: pending checkout (expires on its own)
    const kind = field.slice(0, 1);
    if (kind !== 'c' && kind !== 'b') continue;
    const [s, e] = String(val).split(':').map(Number);
    if (Number.isFinite(s) && Number.isFinite(e)) {
      out.push({ kind, id: field.slice(2), startMins: s, endMins: e });
    }
  }
  return out;
}

function clashes(busy, startMins, endMins) {
  return busy.filter(b => startMins < b.endMins && endMins > b.startMins);
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const bad = unauthorised(req);
  if (bad) return res.status(bad === 'Unauthorised' ? 401 : 500).json({ error: bad });

  const { action, studio, date, time, duration, reason, blockedBy, blockId } = req.body || {};

  try {
    if (action === 'release') {
      if (!blockId) return res.status(400).json({ error: 'blockId required' });
      await removeBlock(blockId, blockedBy || 'ops-app');
      return res.status(200).json({ ok: true });
    }

    if (action !== 'check' && action !== 'block') {
      return res.status(400).json({ error: 'action must be check, block or release' });
    }

    if (!STUDIOS.includes(studio))            return res.status(400).json({ error: 'Unknown studio' });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date))    return res.status(400).json({ error: 'Bad date' });
    if (!/^\d{2}:\d{2}$/.test(time || ''))    return res.status(400).json({ error: 'Bad time' });
    if (!DURATION_MINS[duration])             return res.status(400).json({ error: 'Bad duration' });

    const startMins = timeToMins(time);
    const endMins   = startMins + DURATION_MINS[duration];

    const busy = await occupied(studio, date);
    const hits = clashes(busy, startMins, endMins);

    if (hits.length) {
      return res.status(409).json({
        error: 'That slot is already taken.',
        // Don't leak client names to a staff member; the time is enough
        // for them to pick another slot.
        conflicts: hits.map(h => ({
          kind: h.kind === 'c' ? 'booking' : 'block',
          from: minsToTime(h.startMins),
          to:   minsToTime(h.endMins),
        })),
      });
    }

    if (action === 'check') {
      return res.status(200).json({ available: true });
    }

    // createBlock takes its own lock, so the window between the check
    // above and the write below is small but real. Re-check inside the
    // result: if createBlock reports a confirmed conflict it found under
    // the lock, undo immediately rather than leaving a block over a
    // paying client.
    const block = await createBlock({
      studio, date, time, duration,
      scope: 'time_slot',
      reason: reason || 'Staff booking',
      blockedBy: blockedBy || 'ops-app',
    });

    if (block.confirmedConflicts?.length) {
      await removeBlock(block.blockId, 'ops-app-rollback').catch(() => {});
      return res.status(409).json({
        error: 'That slot was taken a moment ago. Nothing was booked.',
      });
    }

    return res.status(200).json({ ok: true, blockId: block.blockId });

  } catch (err) {
    console.error('[staff-slots]', action, err);
    return res.status(500).json({ error: err.message || 'Could not update the calendar.' });
  }
}
