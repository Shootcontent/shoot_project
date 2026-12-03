/**
 * Reports — the numbers, over time.
 *
 * Fetches data from /api/admin/dashboard with custom date ranges
 * and from /api/admin/bookings for studio breakdown.
 * Also pulls pipeline stats from shoot_prospects.
 */
import { app, can } from '../app.js';
import { $, $$, esc, toast, rands, fmtDate } from '../ui.js';

const pub = () => app.sb.schema('public');

function dateStr(d) { return d.toISOString().slice(0, 10); }
const MONTH_NAMES = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

export async function renderReports(host) {
  const now = new Date();
  const thisMonth = dateStr(new Date(now.getFullYear(), now.getMonth(), 1));
  const today = dateStr(now);

  // Default: last 6 months
  const sixAgo = new Date(now.getFullYear(), now.getMonth() - 5, 1);
  let fromDate = dateStr(sixAgo);
  let toDate = today;

  async function fetchDash(from, to) {
    const r = await fetch(`/api/admin/dashboard?from=${from}&to=${to}`);
    if (!r.ok) throw new Error('Dashboard fetch failed');
    return r.json();
  }

  async function fetchBookings(from, to) {
    const r = await fetch(`/api/admin/bookings?from=${from}&to=${to}&limit=500`);
    if (!r.ok) return [];
    const data = await r.json();
    return data.bookings || [];
  }

  async function paint() {
    host.innerHTML = '<div class="row-sub">Loading reports…</div>';

    try {
      const [dashData, allBookings] = await Promise.all([
        fetchDash(fromDate, toDate),
        fetchBookings(fromDate, toDate),
      ]);

      // Pipeline stats
      const { data: prospects } = await pub()
        .from('shoot_prospects')
        .select('stage, assigned_to')
        .not('stage', 'in', '("lost","dormant")');

      const pipelineByStage = {};
      (prospects || []).forEach(p => { pipelineByStage[p.stage] = (pipelineByStage[p.stage] || 0) + 1; });

      // Studio breakdown
      const studioStats = { curve: { bookings: 0, revenue: 0 }, studio1: { bookings: 0, revenue: 0 }, pool: { bookings: 0, revenue: 0 } };
      allBookings.forEach(b => {
        (b.studios || []).forEach(s => {
          if (studioStats[s]) {
            studioStats[s].bookings++;
            studioStats[s].revenue += b.amountRands || 0;
          }
        });
      });

      // Monthly breakdown
      const monthlyData = {};
      allBookings.forEach(b => {
        const m = b.date?.slice(0, 7);
        if (!m) return;
        if (!monthlyData[m]) monthlyData[m] = { bookings: 0, revenue: 0, confirmed: 0, cancelled: 0 };
        monthlyData[m].bookings++;
        monthlyData[m].revenue += b.amountRands || 0;
        if (b.status === 'confirmed') monthlyData[m].confirmed++;
        if (b.status === 'cancelled') monthlyData[m].cancelled++;
      });

      const months = Object.keys(monthlyData).sort();
      const maxRev = Math.max(...months.map(m => monthlyData[m].revenue), 1);

      const STUDIO_LABELS = { curve:'The Curve', studio1:'Studio One', pool:'The Pool' };
      const STUDIO_COLORS = { curve:'#c6ff00', studio1:'#4da3ff', pool:'#c77dff' };

      host.innerHTML = `
        <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:18px">
          <input type="date" class="inp" id="rFrom" value="${fromDate}" style="flex:0 0 150px">
          <span style="color:var(--dim)">to</span>
          <input type="date" class="inp" id="rTo" value="${toDate}" style="flex:0 0 150px">
          <button class="tb" id="rGo">Update</button>
        </div>

        <div class="grid" style="margin-bottom:20px">
          <div class="stat">
            <div class="stat-k">Period bookings</div>
            <div class="stat-v">${dashData.totalBookings}</div>
            <div class="stat-d">${rands(dashData.totalRevenue)} revenue</div>
          </div>
          <div class="stat">
            <div class="stat-k">All time</div>
            <div class="stat-v">${dashData.allTotal}</div>
            <div class="stat-d">${rands(dashData.allRevenue)} total</div>
          </div>
          <div class="stat">
            <div class="stat-k">Avg booking value</div>
            <div class="stat-v">${rands(dashData.avgBookingValue)}</div>
          </div>
          <div class="stat">
            <div class="stat-k">Pipeline active</div>
            <div class="stat-v" style="color:var(--lime)">${(prospects || []).length}</div>
            <div class="stat-d">${pipelineByStage.won || 0} won · ${pipelineByStage.proposal || 0} proposals</div>
          </div>
        </div>

        <div class="sect">Revenue by studio</div>
        <div class="grid" style="margin-bottom:20px">
          ${['curve','studio1','pool'].map(s => `
            <div class="stat">
              <div class="stat-k" style="color:${STUDIO_COLORS[s]}">${STUDIO_LABELS[s]}</div>
              <div class="stat-v">${studioStats[s].bookings}</div>
              <div class="stat-d">${rands(studioStats[s].revenue)}</div>
            </div>
          `).join('')}
        </div>

        <div class="sect">Revenue by month</div>
        <div class="card" style="padding:18px;overflow-x:auto">
          ${months.length ? `
            <div style="display:flex;align-items:end;gap:8px;min-height:160px;min-width:${months.length * 60}px">
              ${months.map(m => {
                const d = monthlyData[m];
                const pct = Math.max(4, (d.revenue / maxRev) * 140);
                const label = MONTH_NAMES[parseInt(m.slice(5)) - 1] + ' ' + m.slice(2, 4);
                return `<div style="flex:1;text-align:center;min-width:48px">
                  <div style="font-size:12px;font-weight:900;margin-bottom:4px">${rands(d.revenue)}</div>
                  <div style="height:${pct}px;background:var(--lime);border-radius:6px 6px 0 0;margin:0 auto;width:70%"></div>
                  <div style="font-size:9px;color:var(--mid);margin-top:6px">${label}</div>
                  <div style="font-size:9px;color:var(--dim)">${d.bookings}bk</div>
                </div>`;
              }).join('')}
            </div>
          ` : '<div class="empty">No data for this period.</div>'}
        </div>

        <div class="sect">Pipeline conversion</div>
        <div class="card" style="padding:18px">
          ${['lead','contacted','meeting','proposal','won'].map(s => {
            const c = pipelineByStage[s] || 0;
            const total = (prospects || []).length || 1;
            const pct = Math.round((c / total) * 100);
            const colors = { lead:'#8a8a8a', contacted:'#4da3ff', meeting:'#c77dff', proposal:'#ffb020', won:'#3ddc84' };
            return `<div style="display:flex;align-items:center;gap:12px;margin-bottom:10px">
              <div style="width:80px;font-size:11px;font-weight:900;color:${colors[s] || '#fff'};text-transform:uppercase">${s}</div>
              <div style="flex:1;height:12px;background:var(--g700);border-radius:6px;overflow:hidden"><div style="width:${pct}%;height:100%;background:${colors[s] || '#fff'}"></div></div>
              <div style="width:50px;text-align:right;font-size:12px;font-weight:900">${c}</div>
            </div>`;
          }).join('')}
        </div>
      `;

      // Wire date picker
      $('#rGo')?.addEventListener('click', () => {
        fromDate = $('#rFrom')?.value || fromDate;
        toDate = $('#rTo')?.value || toDate;
        paint();
      });
    } catch (e) {
      host.innerHTML = `<div class="empty">Could not load reports.<br><span style="color:var(--dim);font-size:12px">${esc(e.message)}</span></div>`;
    }
  }

  await paint();
}
