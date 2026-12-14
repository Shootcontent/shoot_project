/**
 * generate-card.js — SVG membership card generator
 *
 * GET /api/admin/generate-card?memberId=SC-001  — member card (club or founding)
 * GET /api/admin/generate-card?staffId=UUID      — staff card
 *
 * Returns image/svg+xml at CR80 proportions (856x540 px).
 * Auth: x-admin-secret header (same as _util.js).
 */

import { supabase } from '../_supabase.js';

/* ── Allowed origins + CORS ─────────────────────────────────────────── */

const ALLOWED_ORIGINS = [
  'https://shootstudios.co.za',
  'https://www.shootstudios.co.za',
];

function setCors(req, res) {
  const origin = req.headers.origin || '';
  if (ALLOWED_ORIGINS.includes(origin) || process.env.NODE_ENV !== 'production') {
    res.setHeader('Access-Control-Allow-Origin', origin || '*');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-admin-secret');
}

function auth(req, res) {
  const secret = process.env.ADMIN_SECRET;
  if (!secret) { res.status(500).json({ error: 'ADMIN_SECRET not set.' }); return false; }
  const provided = req.headers['x-admin-secret'];
  if (!provided || provided !== secret) { res.status(401).json({ error: 'Unauthorized.' }); return false; }
  return true;
}

/* ── Colours ─────────────────────────────────────────────────────────── */

const LIME  = '#c6ff00';
const BLACK = '#000000';
const DARK  = '#111111';
const WHITE = '#ffffff';
const GREY  = '#888888';

/* ── Font embed (Montserrat via Google Fonts) ────────────────────────── */

const FONT_CSS = `
  @import url('https://fonts.googleapis.com/css2?family=Montserrat:ital,wght@0,400;0,600;0,700;0,800;0,900;1,700;1,800;1,900&display=swap');
`;

/* ── SVG helpers ─────────────────────────────────────────────────────── */

const W = 856;
const H = 540;

function esc(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatDate(isoStr) {
  if (!isoStr) return '-- / --';
  const d = new Date(isoStr);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yy = String(d.getFullYear()).slice(-2);
  return `${mm} / ${yy}`;
}

/* ── Card builders ───────────────────────────────────────────────────── */

function buildClubCard({ name, memberId, memberSince }) {
  const number = memberId.replace('SC-', '');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
  <defs><style>${FONT_CSS}</style></defs>

  <!-- Background -->
  <rect width="${W}" height="${H}" fill="${LIME}" rx="20"/>

  <!-- PHOTOGRAPHIC STUDIOS — top left -->
  <text x="48" y="58" fill="${BLACK}"
    font-family="Montserrat, sans-serif" font-size="11" font-weight="600"
    letter-spacing="3" text-transform="uppercase"
    >PHOTOGRAPHIC STUDIOS</text>

  <!-- CLUB badge — top right -->
  <rect x="${W - 48 - 80}" y="32" width="80" height="30" rx="6" fill="${BLACK}"/>
  <text x="${W - 48 - 40}" y="53" fill="${LIME}"
    font-family="Montserrat, sans-serif" font-size="13" font-weight="700"
    text-anchor="middle"
    >CLUB</text>

  <!-- N° XXXX — below badge, right-aligned -->
  <text x="${W - 48}" y="88" fill="${BLACK}"
    font-family="Montserrat, sans-serif" font-size="13" font-weight="600"
    text-anchor="end" letter-spacing="1"
    >N\u00B0 ${esc(number)}</text>

  <!-- Member name — large bold italic, vertically centred -->
  <text x="48" y="265" fill="${BLACK}"
    font-family="Montserrat, sans-serif" font-size="36" font-weight="800"
    font-style="italic"
    >${esc(name)}</text>

  <!-- MEMBER SINCE label -->
  <text x="48" y="310" fill="${BLACK}"
    font-family="Montserrat, sans-serif" font-size="10" font-weight="600"
    letter-spacing="2" opacity="0.6"
    >MEMBER SINCE</text>

  <!-- Date -->
  <text x="48" y="332" fill="${BLACK}"
    font-family="Montserrat, sans-serif" font-size="16" font-weight="600"
    >${esc(memberSince)}</text>

  <!-- SHOOT. wordmark — bottom, cropped -->
  <text x="${W / 2}" y="${H + 30}" fill="${BLACK}"
    font-family="Montserrat, sans-serif" font-size="180" font-weight="900"
    text-anchor="middle" opacity="0.18"
    >SHOOT.</text>
</svg>`;
}

function buildFoundingCard({ name, memberId, memberSince }) {
  const seq = memberId.replace('SC-', '').replace(/^0+/, '') || '0';
  const number = `${seq} / 25`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
  <defs><style>${FONT_CSS}</style></defs>

  <!-- Background -->
  <rect width="${W}" height="${H}" fill="${DARK}" rx="20"/>

  <!-- PHOTOGRAPHIC STUDIOS — top left, lime -->
  <text x="48" y="58" fill="${LIME}"
    font-family="Montserrat, sans-serif" font-size="11" font-weight="600"
    letter-spacing="3"
    >PHOTOGRAPHIC STUDIOS</text>

  <!-- FOUNDING MEMBER badge — top right -->
  <rect x="${W - 48 - 170}" y="32" width="170" height="30" rx="6" fill="${LIME}"/>
  <text x="${W - 48 - 85}" y="53" fill="${BLACK}"
    font-family="Montserrat, sans-serif" font-size="12" font-weight="700"
    text-anchor="middle"
    >FOUNDING MEMBER</text>

  <!-- N° XX / 25 — below badge, right-aligned -->
  <text x="${W - 48}" y="88" fill="${WHITE}"
    font-family="Montserrat, sans-serif" font-size="13" font-weight="600"
    text-anchor="end" letter-spacing="1"
    >N\u00B0 ${esc(number)}</text>

  <!-- Member name — large bold italic, lime -->
  <text x="48" y="265" fill="${LIME}"
    font-family="Montserrat, sans-serif" font-size="36" font-weight="800"
    font-style="italic"
    >${esc(name)}</text>

  <!-- MEMBER SINCE label — grey -->
  <text x="48" y="310" fill="${GREY}"
    font-family="Montserrat, sans-serif" font-size="10" font-weight="600"
    letter-spacing="2"
    >MEMBER SINCE</text>

  <!-- Date — white -->
  <text x="48" y="332" fill="${WHITE}"
    font-family="Montserrat, sans-serif" font-size="16" font-weight="600"
    >${esc(memberSince)}</text>

  <!-- SHOOT. wordmark — bottom, lime, cropped -->
  <text x="${W / 2}" y="${H + 30}" fill="${LIME}"
    font-family="Montserrat, sans-serif" font-size="180" font-weight="900"
    text-anchor="middle" opacity="0.15"
    >SHOOT.</text>
</svg>`;
}

function buildStaffCard({ name, jobTitle, staffNumber, issuedDate }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
  <defs><style>${FONT_CSS}</style></defs>

  <!-- Background -->
  <rect width="${W}" height="${H}" fill="${DARK}" rx="20"/>

  <!-- Left lime stripe -->
  <rect x="0" y="0" width="8" height="${H}" fill="${LIME}" rx="0"/>
  <!-- Round the top-left and bottom-left corners to match the card -->
  <rect x="0" y="0" width="20" height="20" fill="${DARK}"/>
  <rect x="0" y="${H - 20}" width="20" height="20" fill="${DARK}"/>
  <rect x="0" y="0" width="8" height="${H}" fill="${LIME}"/>
  <rect x="0" y="0" width="20" height="20" rx="20" fill="${LIME}"/>
  <rect x="8" y="0" width="12" height="20" fill="${DARK}"/>
  <rect x="0" y="8" width="8" height="${H - 16}" fill="${LIME}"/>
  <rect x="0" y="${H - 20}" width="20" height="20" rx="20" fill="${LIME}"/>
  <rect x="8" y="${H - 20}" width="12" height="20" fill="${DARK}"/>

  <!-- PHOTOGRAPHIC STUDIOS — top left, white -->
  <text x="32" y="58" fill="${WHITE}"
    font-family="Montserrat, sans-serif" font-size="11" font-weight="600"
    letter-spacing="3"
    >PHOTOGRAPHIC STUDIOS</text>

  <!-- STAFF badge — top right, dark with white border -->
  <rect x="${W - 48 - 72}" y="32" width="72" height="30" rx="6"
    fill="none" stroke="${WHITE}" stroke-width="1.5"/>
  <text x="${W - 48 - 36}" y="53" fill="${WHITE}"
    font-family="Montserrat, sans-serif" font-size="12" font-weight="700"
    text-anchor="middle"
    >STAFF</text>

  <!-- N° XXX — below badge, lime, right-aligned -->
  <text x="${W - 48}" y="88" fill="${LIME}"
    font-family="Montserrat, sans-serif" font-size="13" font-weight="600"
    text-anchor="end" letter-spacing="1"
    >N\u00B0 ${esc(staffNumber)}</text>

  <!-- Name — large bold italic, white -->
  <text x="32" y="255" fill="${WHITE}"
    font-family="Montserrat, sans-serif" font-size="36" font-weight="800"
    font-style="italic"
    >${esc(name)}</text>

  <!-- Job title — lime, medium weight -->
  <text x="32" y="290" fill="${LIME}"
    font-family="Montserrat, sans-serif" font-size="16" font-weight="600"
    >${esc(jobTitle)}</text>

  <!-- ISSUED label — grey -->
  <text x="32" y="335" fill="${GREY}"
    font-family="Montserrat, sans-serif" font-size="10" font-weight="600"
    letter-spacing="2"
    >ISSUED</text>

  <!-- Date — white -->
  <text x="32" y="357" fill="${WHITE}"
    font-family="Montserrat, sans-serif" font-size="16" font-weight="600"
    >${esc(issuedDate)}</text>

  <!-- SHOOT. wordmark — bottom, white, cropped -->
  <text x="${W / 2}" y="${H + 30}" fill="${WHITE}"
    font-family="Montserrat, sans-serif" font-size="180" font-weight="900"
    text-anchor="middle" opacity="0.08"
    >SHOOT.</text>

  <!-- Bottom-right address + phone — small grey -->
  <text x="${W - 48}" y="${H - 38}" fill="${GREY}"
    font-family="Montserrat, sans-serif" font-size="9" font-weight="400"
    text-anchor="end"
    >135 Albert Rd, Woodstock</text>
  <text x="${W - 48}" y="${H - 22}" fill="${GREY}"
    font-family="Montserrat, sans-serif" font-size="9" font-weight="400"
    text-anchor="end"
    >060 994 8107</text>
</svg>`;
}

/* ── Handler ─────────────────────────────────────────────────────────── */

export default async function handler(req, res) {
  setCors(req, res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'GET only.' });
  if (!auth(req, res)) return;

  const { memberId, staffId } = req.query;

  try {
    /* ── Member card (club or founding) ──────────────────────────────── */
    if (memberId) {
      const { data: row, error } = await supabase
        .from('members')
        .select('*')
        .eq('id', memberId)
        .maybeSingle();

      if (error) return res.status(500).json({ error: error.message });
      if (!row) return res.status(404).json({ error: `Member ${memberId} not found.` });

      const name = `${row.first_name || ''} ${row.last_name || ''}`.trim() || 'Member';
      const memberSince = formatDate(row.purchase_date || row.created_at);
      const tier = (row.tier || 'standard').toLowerCase();

      let svg;
      if (tier === 'founding') {
        svg = buildFoundingCard({ name, memberId: row.id, memberSince });
      } else {
        svg = buildClubCard({ name, memberId: row.id, memberSince });
      }

      res.setHeader('Content-Type', 'image/svg+xml');
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).send(svg);
    }

    /* ── Staff card ──────────────────────────────────────────────────── */
    if (staffId) {
      const { data: row, error } = await supabase
        .from('ops.staff')
        .select('id, full_name, preferred_name, job_title, created_at')
        .eq('id', staffId)
        .maybeSingle();

      // Fallback: try without schema prefix (depends on Supabase config)
      let staff = row;
      if (!staff && !error) {
        const r2 = await supabase.schema('ops').from('staff')
          .select('id, full_name, preferred_name, job_title, created_at')
          .eq('id', staffId)
          .maybeSingle();
        staff = r2.data;
        if (r2.error && !staff) {
          return res.status(500).json({ error: r2.error.message });
        }
      }
      if (error && !staff) return res.status(500).json({ error: error.message });
      if (!staff) return res.status(404).json({ error: `Staff ${staffId} not found.` });

      const name = staff.full_name || staff.preferred_name || 'Staff';
      const jobTitle = staff.job_title || '';
      const staffNumber = staff.id.slice(0, 3).toUpperCase();
      const issuedDate = formatDate(staff.created_at);

      const svg = buildStaffCard({ name, jobTitle, staffNumber, issuedDate });

      res.setHeader('Content-Type', 'image/svg+xml');
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).send(svg);
    }

    return res.status(400).json({ error: 'Provide ?memberId=SC-001 or ?staffId=UUID' });

  } catch (err) {
    console.error('[generate-card]', err);
    return res.status(500).json({ error: err.message });
  }
}
