/**
 * Dashboard — where the business is, right now.
 *
 * Calls the existing /api/admin/dashboard endpoint which reads from Redis.
 * Shows today, this week, this month, all-time side by side.
 */
import { app, can } from '../app.js';
import { $, $$, esc, toast, rands, fmtDate } from '../ui.js';

const PERIODS = [
  { key:'today',     label:'Today' },
  { key:'yesterday', label:'Yesterday' },
  { key:'week',      label:'This week' },
  { key:'month',     label:'This month' },
  { key:'lastMonth', label:'Last month' },
];

function dateStr(d) { return d.toLocaleDateString('en-CA', { timeZone: 'Africa/Johannesburg' }); }

function ranges() {
  const now = new Date();
  const today = dateStr(now);

  const y = new Date(now); y.setDate(y.getDate() - 1);
  const yesterday = dateStr(y);

  const dow = now.getDay() || 7;
  const mon = new Date(now); mon.setDate(mon.getDate() - (dow - 1));
  const weekStart = dateStr(mon);

  const monthStart = today.slice(0, 8) + '01';

  const lm = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const lmEnd = new Date(now.getFullYear(), now.getMonth(), 0);

  return {
    today:     { from: today, to: today },
    yesterday: { from: yesterday, to: yesterday },
    week:      { from: weekStart, to: today },
    month:     { from: monthStart, to: today },
    lastMonth: { from: dateStr(lm), to: dateStr(lmEnd) },
  };
}

async function fetchDash(from, to) {
  const r = await fetch(`/api/admin/dashboard?from=${from}&to=${to}`);
  if (!r.ok) throw new Error('Could not load dashboard data');
  return r.json();
}

export async function renderDashboard(host) {
  host.innerHTML = '<div class="row-sub">Loading dashboard…</div>';

  try {
    const r = ranges();
    // Fetch today and month in parallel (most important), plus all-time
    const [todayData, monthData] = await Promise.all([
      fetchDash(r.today.from, r.today.to),
      fetchDash(r.month.from, r.month.to),
    ]);

    const allTotal = monthData.allTotal || 0;
    const allRevenue = monthData.allRevenue || 0;

    host.innerHTML = `
      <div class="grid" style="margin-bottom:20px">
        <div class="stat">
          <div class="stat-k">Today</div>
          <div class="stat-v">${todayData.totalBookings}</div>
          <div class="stat-d">${rands(todayData.totalRevenue)}</div>
        </div>
        <div class="stat">
          <div class="stat-k">This month</div>
          <div class="stat-v">${monthData.totalBookings}</div>
          <div class="stat-d">${rands(monthData.totalRevenue)}</div>
        </div>
        <div class="stat">
          <div class="stat-k">All time</div>
          <div class="stat-v">${allTotal}</div>
          <div class="stat-d">${rands(allRevenue)}</div>
        </div>
        <div class="stat" style="border-color:rgba(255,176,32,.35)">
          <div class="stat-k" style="color:var(--amber)">Pending payment</div>
          <div class="stat-v" style="color:var(--amber)">${monthData.pendingPaymentCount || 0}</div>
          <div class="stat-d">${monthData.draftCount || 0} draft quote${monthData.draftCount !== 1 ? 's' : ''}</div>
        </div>
      </div>

      <div class="grid" style="margin-bottom:20px">
        <div class="stat">
          <div class="stat-k">Month confirmed</div>
          <div class="stat-v" style="color:var(--green)">${monthData.confirmedCount || 0}</div>
        </div>
        <div class="stat">
          <div class="stat-k">Month cancelled</div>
          <div class="stat-v" style="color:var(--red)">${monthData.cancelledCount || 0}</div>
        </div>
        <div class="stat">
          <div class="stat-k">Avg booking value</div>
          <div class="stat-v">${rands(monthData.avgBookingValue || 0)}</div>
        </div>
      </div>

      <div class="sect">Recent bookings</div>
      <div class="card" style="padding:6px 18px">
        ${(monthData.recent || []).length ? monthData.recent.map(b => `
          <div class="row">
            <div class="row-main">
              <div class="row-title">${esc(b.name)}</div>
              <div class="row-sub">${esc(b.studios)} · ${esc(b.duration)} · ${esc(b.date)} ${esc(b.time)}</div>
            </div>
            <div style="text-align:right">
              <div style="font-size:14px;font-weight:900">${rands(b.amountRands)}</div>
              <span class="pill ${b.status === 'confirmed' ? 'pill--ok' : b.status === 'cancelled' ? 'pill--no' : 'pill--pend'}" style="margin-top:4px">${esc(b.status)}</span>
            </div>
          </div>
        `).join('') : '<div class="empty">No bookings in this period.</div>'}
      </div>

      <div style="margin-top:16px;display:flex;flex-wrap:wrap;gap:8px" id="periodBtns">
        ${PERIODS.map(p => `<button class="tb" data-period="${p.key}">${esc(p.label)}</button>`).join('')}
      </div>
      <div class="card" id="periodResult" style="margin-top:12px;display:none"></div>
    `;

    // Period drill-down
    $$('#periodBtns [data-period]').forEach(btn => btn.addEventListener('click', async () => {
      const key = btn.dataset.period;
      const range = r[key];
      if (!range) return;
      $$('#periodBtns .tb').forEach(b => b.classList.toggle('on', b === btn));
      const el = $('#periodResult');
      el.style.display = 'block';
      el.innerHTML = '<div class="row-sub">Loading…</div>';
      try {
        const data = await fetchDash(range.from, range.to);
        el.innerHTML = `
          <div style="display:flex;flex-wrap:wrap;gap:24px;align-items:center">
            <div><div class="stat-k">Bookings</div><div style="font-size:28px;font-weight:900;font-style:italic">${data.totalBookings}</div></div>
            <div><div class="stat-k">Revenue</div><div style="font-size:28px;font-weight:900;font-style:italic">${rands(data.totalRevenue)}</div></div>
            <div><div class="stat-k">Confirmed</div><div style="font-size:28px;font-weight:900;font-style:italic;color:var(--green)">${data.confirmedCount}</div></div>
            <div><div class="stat-k">Cancelled</div><div style="font-size:28px;font-weight:900;font-style:italic;color:var(--red)">${data.cancelledCount}</div></div>
            <div><div class="stat-k">Avg value</div><div style="font-size:28px;font-weight:900;font-style:italic">${rands(data.avgBookingValue)}</div></div>
          </div>
        `;
      } catch (e) { el.innerHTML = `<div class="row-sub" style="color:var(--red)">${esc(e.message)}</div>`; }
    }));
  } catch (e) {
    host.innerHTML = `<div class="empty">Could not load dashboard.<br><span style="color:var(--dim);font-size:12px">${esc(e.message)}</span></div>`;
  }
}
