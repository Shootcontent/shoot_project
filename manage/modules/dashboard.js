/**
 * Dashboard — where the business is, right now.
 *
 * Reads /api/admin/dashboard, which reads Redis.
 *
 * WHAT CHANGED AND WHY
 * The old version led with a booking COUNT and put the money underneath in
 * small grey type, so "4" was the headline and R3 550 was a footnote. On a
 * revenue tile that is backwards — four bookings is only interesting
 * because of what they were worth. Money is now the number you read first.
 *
 * It also showed "This month 4" and "Month confirmed 4" as two separate
 * tiles saying the same thing, and put the period buttons at the BOTTOM,
 * below the booking list, even though they control everything above them.
 *
 * And a number on its own means nothing. Every period is now shown against
 * the one before it, so R3 550 reads as up or down rather than just a
 * figure you have to remember last month's version of.
 */
import { app, can } from '../app.js';
import { $, $$, esc, toast, rands } from '../ui.js';

const pub = () => app.sb.schema('public');

/* Each period carries the comparison it should be read against. */
const PERIODS = [
  { key:'today',     label:'Today',      vs:'yesterday',  vsLabel:'yesterday' },
  { key:'yesterday', label:'Yesterday',  vs:'dayBefore',  vsLabel:'the day before' },
  { key:'week',      label:'This week',  vs:'lastWeek',   vsLabel:'last week' },
  { key:'month',     label:'This month', vs:'lastMonth',  vsLabel:'last month' },
  { key:'lastMonth', label:'Last month', vs:'monthBefore',vsLabel:'the month before' },
];

/** Local SA calendar date — never toISOString, which shifts a day at UTC+2. */
const dateStr = d => d.toLocaleDateString('en-CA', { timeZone: 'Africa/Johannesburg' });
const shift = (d, n) => { const r = new Date(d); r.setDate(r.getDate() + n); return r; };

function ranges() {
  const now = new Date();
  const today = dateStr(now);
  const dow = now.getDay() || 7;                       // 1 = Monday
  const mon = shift(now, -(dow - 1));

  const mStart = (y, m) => dateStr(new Date(y, m, 1));
  const mEnd   = (y, m) => dateStr(new Date(y, m + 1, 0));
  const Y = now.getFullYear(), M = now.getMonth();

  return {
    today:       { from: today, to: today },
    yesterday:   { from: dateStr(shift(now, -1)), to: dateStr(shift(now, -1)) },
    dayBefore:   { from: dateStr(shift(now, -2)), to: dateStr(shift(now, -2)) },
    week:        { from: dateStr(mon), to: today },
    lastWeek:    { from: dateStr(shift(mon, -7)), to: dateStr(shift(mon, -1)) },
    month:       { from: mStart(Y, M), to: today },
    lastMonth:   { from: mStart(Y, M - 1), to: mEnd(Y, M - 1) },
    monthBefore: { from: mStart(Y, M - 2), to: mEnd(Y, M - 2) },
  };
}

async function fetchDash(from, to) {
  const r = await fetch(`/api/admin/dashboard?from=${from}&to=${to}`);
  if (!r.ok) throw new Error('Could not load dashboard data');
  return r.json();
}

/** Money, big and readable. R3 550 rather than R3550. */
const money = v => rands(Math.round(v || 0));

/** Honest delta: no percentage when the base is zero, because it isn't one. */
function delta(now, prev, label) {
  if (!prev) {
    return now
      ? `<span style="color:var(--green)">${money(now)}</span> <span style="color:var(--mid)">· nothing ${esc(label)}</span>`
      : `<span style="color:var(--mid)">nothing ${esc(label)} either</span>`;
  }
  const diff = now - prev;
  const pct = Math.round(Math.abs(diff) / prev * 100);
  if (diff === 0) return `<span style="color:var(--mid)">level with ${esc(label)}</span>`;
  const up = diff > 0;
  return `<span style="color:${up ? 'var(--green)' : 'var(--red)'}">${up ? '▲' : '▼'} ${pct}%</span>
          <span style="color:var(--mid)">vs ${esc(label)} (${money(prev)})</span>`;
}

function ensureStyles() {
  if ($('#dash-css')) return;
  const el = document.createElement('style');
  el.id = 'dash-css';
  el.textContent = `
  .dh{background:var(--g850);border:1px solid var(--border);border-radius:16px;
      padding:26px 28px;margin-bottom:12px}
  .dh-k{font-size:10.5px;font-weight:900;letter-spacing:1.8px;text-transform:uppercase;
        color:var(--mid);margin-bottom:12px}
  .dh-v{font-size:clamp(44px,7vw,68px);font-weight:900;font-style:italic;letter-spacing:-3px;
        line-height:.92;font-variant-numeric:tabular-nums}
  .dh-sub{font-size:13px;margin-top:12px;line-height:1.5}
  .dh-side{display:flex;gap:34px;flex-wrap:wrap;margin-top:22px;padding-top:18px;
           border-top:1px solid var(--border)}
  .dh-side div span{display:block;font-size:10px;font-weight:900;letter-spacing:1.4px;
                    text-transform:uppercase;color:var(--mid);margin-bottom:6px}
  .dh-side div b{font-size:22px;font-weight:900;font-style:italic;letter-spacing:-.8px;
                 font-variant-numeric:tabular-nums}

  .dg{display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr));
      margin-bottom:12px}
  .dc{background:var(--g850);border:1px solid var(--border);border-radius:13px;padding:16px 18px}
  .dc-k{font-size:10px;font-weight:900;letter-spacing:1.5px;text-transform:uppercase;
        color:var(--mid);margin-bottom:9px}
  .dc-v{font-size:26px;font-weight:900;font-style:italic;letter-spacing:-1.1px;line-height:1;
        font-variant-numeric:tabular-nums}
  .dc-d{font-size:11.5px;color:var(--mid);margin-top:6px}
  .dc.warn{border-color:rgba(255,176,32,.4);background:rgba(255,176,32,.05)}

  .db-row{display:flex;align-items:center;gap:14px;padding:13px 0;
          border-bottom:1px solid var(--border)}
  .db-row:last-child{border-bottom:none}
  .db-row b{display:block;font-size:14px;font-weight:900;line-height:1.3}
  .db-row span{display:block;font-size:11.5px;color:var(--mid);margin-top:3px}
  .db-amt{text-align:right;flex:none}
  .db-amt b{font-size:15px;font-variant-numeric:tabular-nums}

  @media (max-width:560px){
    .dh{padding:20px}
    .dh-side{gap:22px}
    .db-row{gap:10px}
  }`;
  document.head.appendChild(el);
}

export async function renderDashboard(host) {
  ensureStyles();
  const R = ranges();
  let period = 'month';          // the month is what people actually ask about

  async function paint() {
    host.innerHTML = `
      <div style="display:flex;flex-wrap:wrap;gap:7px;margin-bottom:18px" id="pBtns">
        ${PERIODS.map(p => `<button class="tb ${p.key===period?'on':''}" data-p="${p.key}">${esc(p.label)}</button>`).join('')}
      </div>
      <div id="dashBody"><div class="row-sub" style="padding:18px 0">Loading…</div></div>`;

    $$('#pBtns [data-p]').forEach(b => b.addEventListener('click', () => {
      period = b.dataset.p; paint();
    }));

    const p = PERIODS.find(x => x.key === period);
    try {
      const [cur, prev] = await Promise.all([
        fetchDash(R[p.key].from, R[p.key].to),
        R[p.vs] ? fetchDash(R[p.vs].from, R[p.vs].to) : Promise.resolve(null),
      ]);
      $('#dashBody').innerHTML = body(p, cur, prev);
    } catch (e) {
      $('#dashBody').innerHTML =
        `<div class="empty">Could not load the dashboard.<br>
         <span style="color:var(--dim);font-size:12px">${esc(e.message)}</span></div>`;
    }
  }

  function body(p, d, prev) {
    const unpaid = d.pendingPaymentCount || 0;
    const takings = d.totalRevenue || 0;

    return `
      <!-- the money, first -->
      <div class="dh">
        <div class="dh-k">${esc(p.label)} · takings</div>
        <div class="dh-v">${money(takings)}</div>
        <div class="dh-sub">${prev ? delta(takings, prev.totalRevenue || 0, p.vsLabel)
                                   : '<span style="color:var(--mid)">No comparison period</span>'}</div>
        <div class="dh-side">
          <div><span>Bookings</span><b>${d.totalBookings || 0}</b></div>
          <div><span>Average</span><b>${money(d.avgBookingValue)}</b></div>
          <div><span>Confirmed</span><b style="color:var(--green)">${d.confirmedCount || 0}</b></div>
          ${d.cancelledCount ? `<div><span>Cancelled</span><b style="color:var(--red)">${d.cancelledCount}</b></div>` : ''}
        </div>
      </div>

      <div class="dg">
        <div class="dc ${unpaid ? 'warn' : ''}">
          <div class="dc-k" style="${unpaid ? 'color:var(--amber)' : ''}">Awaiting payment</div>
          <div class="dc-v" style="${unpaid ? 'color:var(--amber)' : ''}">${unpaid}</div>
          <div class="dc-d">${unpaid ? 'Money booked but not banked' : 'Everything is paid'}</div>
        </div>
        <div class="dc">
          <div class="dc-k">All time</div>
          <div class="dc-v">${money(d.allRevenue)}</div>
          <div class="dc-d">${d.allTotal || 0} bookings since launch</div>
        </div>
        <div class="dc">
          <div class="dc-k">Lifetime average</div>
          <div class="dc-v">${money(d.allTotal ? (d.allRevenue || 0) / d.allTotal : 0)}</div>
          <div class="dc-d">per booking, all time</div>
        </div>
      </div>

      <div class="sect">Recent bookings</div>
      <div class="card" style="padding:4px 18px">
        ${(d.recent || []).length ? d.recent.map(b => `
          <div class="db-row">
            <div style="flex:1;min-width:0">
              <b>${esc(b.name)}</b>
              <span>${esc(b.studios)} · ${esc(b.duration)} · ${esc(b.date)} ${esc(b.time)}</span>
            </div>
            <div class="db-amt">
              <b>${money(b.amountRands)}</b>
              <span class="pill ${b.status==='confirmed'?'pill--ok':b.status==='cancelled'?'pill--no':'pill--pend'}"
                    style="display:inline-block;margin-top:5px">${esc(b.status)}</span>
            </div>
          </div>`).join('')
        : '<div class="empty">No bookings in this period.</div>'}
      </div>`;
  }

  await paint();

  // ── SHOOT. Club panel ───────────────────────────────────────────────
  try {
    const { data: members } = await pub().from('members').select('*');
    const all = members || [];
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const active   = all.filter(m => m.status === 'active' && m.expires_at && new Date(m.expires_at) > now);
    const founding = all.filter(m => m.tier === 'founding');
    const thisMonth = all.filter(m => m.created_at && new Date(m.created_at) >= monthStart);
    const totalSaved = all.reduce((s, m) => s + (m.total_saved_cents || 0), 0);
    const feeRevenue = all.length * 850;

    const clubEl = document.createElement('div');
    clubEl.innerHTML = `
      <div class="sect" style="margin-top:28px">SHOOT. Club</div>
      <div class="dg">
        <div class="dc">
          <div class="dc-k">Active members</div>
          <div class="dc-v">${active.length}</div>
          <div class="dc-d">${all.length} total issued</div>
        </div>
        <div class="dc">
          <div class="dc-k">Founding taken</div>
          <div class="dc-v">${founding.length} <span style="font-size:14px;color:var(--mid);font-weight:500">/ 25</span></div>
          <div class="dc-d">${Math.max(0, 25 - founding.length)} slot${25 - founding.length === 1 ? '' : 's'} left</div>
        </div>
        <div class="dc">
          <div class="dc-k">Joined this month</div>
          <div class="dc-v">${thisMonth.length}</div>
          <div class="dc-d">${thisMonth.length ? 'New blood' : 'Nobody yet'}</div>
        </div>
        <div class="dc">
          <div class="dc-k">Savings dispensed</div>
          <div class="dc-v">${rands(totalSaved / 100)}</div>
          <div class="dc-d">Total member discounts</div>
        </div>
        <div class="dc">
          <div class="dc-k">Membership revenue</div>
          <div class="dc-v">${rands(feeRevenue)}</div>
          <div class="dc-d">${all.length} &times; R850</div>
        </div>
      </div>`;
    host.appendChild(clubEl);
  } catch (_) { /* silent — club panel is non-critical */ }

  return null;
}
