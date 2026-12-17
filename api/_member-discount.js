/**
 * _member-discount.js — Pure member discount calculation logic
 *
 * Rates (per membership.html):
 *   Off-peak  Mon–Thu 08:00–13:00 → 15% off discountable
 *   All other hours (incl weekends/holidays) → 10% off discountable
 *   Founding members get +5% on both → 20% / 15%
 *
 * Discountable = studio hire + extra hours + addons + equipment
 * NOT discountable = photo packages + surcharges
 *
 * Savings cap enforced per member per year.
 */

const OFF_PEAK_RATE = 15; // percent — Mon–Thu 08:00–13:00
const OTHER_RATE    = 10; // percent — all other hours incl weekends/holidays

/**
 * Get the member discount rate for a given date and time.
 * Returns { rate, label } where rate is 10 or 15.
 */
export function getMemberRate(date, time) {
  if (!date) return { rate: OTHER_RATE, label: '10% off' };

  const d   = new Date(date + 'T00:00:00');
  const dow = d.getDay(); // 0=Sun, 6=Sat

  // Mon–Thu off-peak (08:00–13:00) = 15%
  if (dow >= 1 && dow <= 4 && time) {
    const [hh, mm] = time.split(':').map(Number);
    const startHour = hh + mm / 60;
    if (startHour >= 8 && startHour < 13) {
      return { rate: OFF_PEAK_RATE, label: '15% off — off-peak' };
    }
  }

  // All other hours (weekday afternoons/evenings, Fri, weekends, holidays)
  return { rate: OTHER_RATE, label: '10% off' };
}

/**
 * Calculate member discount in rands (integer).
 * @param {object} opts
 * @param {number} opts.discountableAmount — studio + extra + addons + equipment in rands
 * @param {string} opts.date — YYYY-MM-DD
 * @param {string} opts.time — HH:MM
 * @param {number} opts.remainingCapCents — remaining savings cap in cents
 * @returns {{ discountRands: number, rate: number, label: string, cappedAt: number|null }}
 */
export function calcMemberDiscount({ discountableAmount, date, time, remainingCapCents }) {
  const { rate, label } = getMemberRate(date, time);

  if (rate === 0) {
    return { discountRands: 0, rate: 0, label, cappedAt: null };
  }

  let discountRands = Math.round(discountableAmount * rate / 100);

  // Enforce savings cap
  const discountCents = discountRands * 100;
  let cappedAt = null;
  if (remainingCapCents !== undefined && remainingCapCents !== null && discountCents > remainingCapCents) {
    discountRands = Math.floor(remainingCapCents / 100);
    cappedAt = discountRands;
  }

  return { discountRands, rate, label, cappedAt };
}
