/**
 * _packages.js — Single source of truth for SHOOT. packages.
 *
 * Imported by:
 *   - api/create-booking.js   (server-side price validation)
 *   - api/create-checkout.js  (server-side price validation)
 *   - api/admin/_calc-price.js (staff app quotes)
 *
 * The same table is duplicated in index.html for the frontend UI.
 * If you change a price here, change it there too — or the customer
 * sees a price change at checkout.
 */

// ── Headcount ────────────────────────────────────────────────────────────
// A ceiling per space that rises with the length of the booking:
//   short    = 1 hour or 90 minutes — 4 included, heads 5..cap R250 each
//   standard = 2 hours to half day  — the cap is what the booking includes
//   fullday  = 10 hours             — ditto, at the higher ceiling
// The Agency Day and The Pool Party are exempt; their headcount is agreed per booking.
// NOTE: calcServerAmount() does not charge for extra heads yet. Until the
// booking flow collects a headcount, the R250 is taken on the day.
export const ROOM_CAP = {
  studio1: { short: 6, standard: 6, fullday: 10 },
  curve:   { short: 8, standard: 8, fullday: 12 },
  pool:    { short: 6, standard: 6, fullday: 10 },
};
export const INCLUDED_SHORT = 4;
export const EXTRA_PERSON   = 250;
export const CAP_EXEMPT     = ['agency-day', 'pool-party'];

export function durationTier(d) {
  if (d === '1hr' || d === '90min') return 'short';
  if (d === 'fullday' || d === '8hrs') return 'fullday';
  return 'standard';
}

export function peopleRule(id, p) {
  if (!p || (id && CAP_EXEMPT.includes(id))) return null;
  const pkg = PACKAGES[id];
  // Package-level cap (e.g. student-rate, ten-portraits, frames-25): overrides room cap
  if (pkg && pkg.maxPeople) return { included: pkg.maxPeople, cap: pkg.maxPeople, extra: 0 };
  const room = ROOM_CAP[p.studio];
  if (!room) return null;
  const tier = durationTier(p.duration);
  const cap  = room[tier];
  return { included: tier === 'short' ? INCLUDED_SHORT : cap, cap, extra: EXTRA_PERSON };
}

export const PACKAGES = {
  // ── Group 01: Creators & portraits (bookable) ──────────────────
  'headshot-hour':    { name: 'Headshot Hour',    group: 'creators',  price: 450,  studio: 'studio1', duration: '1hr',    dayRule: 'mon-thu', startWindow: null,          included: 'lighting' },
  'power-90':         { name: 'The Power 90',     group: 'creators',  price: 550,  studio: 'studio1', duration: '90min',  dayRule: 'any',     startWindow: null,          included: 'two-light setup; 4 people included, max 6' },
  'early-call':       { name: 'The Early Call',    group: 'creators',  price: 595,  studio: 'studio1', duration: '2hrs',   dayRule: 'mon-thu', startWindow: [8, 13],       included: 'lighting' },
  'student-rate':     { name: 'Student Rate',      group: 'creators',  price: 495,  studio: 'studio1', duration: '2hrs',   dayRule: 'mon-thu', startWindow: [8, 13],       included: 'lighting; max 2 people; card checked on arrival', maxPeople: 2 },
  'creator-session':  { name: 'Creator Session',   group: 'creators',  price: 1150, studio: 'studio1', duration: '3hrs',   dayRule: 'any',     startWindow: null,          included: 'mic, sunset lamp, snoot' },
  'reel-run':         { name: 'The Reel Run',      group: 'creators',  price: 1450, studio: 'studio1', duration: '4hrs',   dayRule: 'any',     startWindow: null,          included: 'mic, RGB, sunset lamp' },
  'ten-portraits':    { name: 'Ten Portraits',     group: 'creators',  price: 900,  studio: 'studio1', duration: '1hr',    dayRule: 'mon-thu', startWindow: [8, 16],       included: '2 looks, 10 edited images; shot by Wilsy Kituka', photographer: 'wilsy', maxPeople: 2 },
  'frames-25':        { name: 'Twenty-Five Frames', group: 'creators', price: 3450, studio: 'studio1', duration: '3hrs',   dayRule: 'mon-thu', startWindow: [8, 14],       included: '3 looks, 25 edited images + social layouts; styled and shot by Divine Buya', photographer: 'divine', maxPeople: 2 },

  // ── Group 03: Agencies & film (bookable) ───────────────────────
  'pool-party':       { name: 'The Pool Party',    group: 'agencies',  price: 5300, studio: 'pool',    duration: 'fullday', dayRule: 'any',    startWindow: null,          included: 'full day outdoor' },

  // ── 04: Prepaid hours (credit, no date) ────────────────────────
  'block-10':         { name: 'The Block — 10',    group: 'prepaid',   price: 2950, hours: 10, rate: 295, validMonths: 6, studios: ['studio1', 'curve'] },
  'block-20':         { name: 'The Block — 20',    group: 'prepaid',   price: 5400, hours: 20, rate: 270, validMonths: 9, studios: ['studio1', 'curve'] },
};

// Request-only packages (not in PACKAGES because they never enter the pricing path):
// product-run (R3,750), brand-partner (R3,450/month), agency-day (R5,950)
// boudoir-session (R2,450), lingerie-lookbook (R3,950) — approved 14 Dec, check Divine's diary before confirming

export function getPackage(id) {
  return PACKAGES[id] || null;
}

export function isBookable(id) {
  const pkg = PACKAGES[id];
  return pkg && pkg.group !== 'prepaid' && !pkg.photographer;
}

export function isPrepaid(id) {
  const pkg = PACKAGES[id];
  return pkg && pkg.group === 'prepaid';
}
