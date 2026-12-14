/**
 * GET /api/admin/today-bookings
 *
 * Returns today's bookings across all studios, sorted by time.
 * Accepts any valid staff JWT (not restricted to manager/owner).
 */

import jwt from 'jsonwebtoken';
import { kv } from '../_kv.js';

const STUDIO_NAMES = { curve: 'The Curve', studio1: 'Studio One', pool: 'The Pool' };
const DUR_LABELS   = { '90min': '90 min', '2hrs': '2 hrs', '3hrs': '3 hrs', halfday: 'Half day', fullday: 'Full day' };

function requireStaffJWT(req, res) {
  const auth = req.headers['authorization'] || '';
  if (!auth.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorised.' });
    return null;
  }
  const secret = process.env.SUPABASE_JWT_SECRET;
  if (!secret) {
    res.status(500).json({ error: 'Server not configured.' });
    return null;
  }
  try {
    return jwt.verify(auth.slice(7), secret);
  } catch {
    res.status(401).json({ error: 'Session expired. Sign in again.' });
    return null;
  }
}

function todayStr() {
  // South Africa is UTC+2
  const d = new Date();
  d.setMinutes(d.getMinutes() + d.getTimezoneOffset() + 120);
  return d.toISOString().slice(0, 10);
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed.' });

  const claims = requireStaffJWT(req, res);
  if (!claims) return;

  try {
    const keys = await kv('KEYS', 'booking:record:*');
    if (!keys || keys.length === 0) {
      return res.status(200).json({ bookings: [] });
    }

    const records = await Promise.all(
      keys.map(async k => {
        const raw = await kv('GET', k);
        try { return JSON.parse(raw); } catch { return null; }
      })
    );

    const today = todayStr();
    const bookings = records
      .filter(b => b && b.date === today && (b.bookingStatus || 'confirmed') !== 'cancelled')
      .map(b => {
        const cents = b.amountPaid ?? b.amountCents ?? 0;
        return {
          bookingId:    b.bookingId,
          studios:      b.studios || [],
          studiosLabel: (b.studios || []).map(s => STUDIO_NAMES[s] || s).join(' + '),
          duration:     DUR_LABELS[b.duration] || b.duration,
          packageName:  b.packageName || null,
          date:         b.date,
          time:         b.time,
          name:         `${b.firstName || ''} ${b.lastName || ''}`.trim() || b.email,
          email:        b.email,
          phone:        b.phone,
          amountRands:  Math.round(cents) / 100,
          paymentStatus: b.paymentStatus || 'unknown',
          status:       b.bookingStatus || 'confirmed',
        };
      })
      .sort((a, b) => (a.time || '').localeCompare(b.time || ''));

    return res.status(200).json({ bookings });
  } catch (err) {
    console.error('[admin/today-bookings]', err);
    return res.status(500).json({ error: err.message });
  }
}
