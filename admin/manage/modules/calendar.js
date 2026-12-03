/**
 * Booking Calendar — who is in which studio, when.
 *
 * Fetches bookings from /api/admin/bookings and blocks from /api/admin/slots.
 * Shows month/week views with studio columns.
 */
import { app, can } from '../app.js';
import { $, $$, esc, toast, sheet, rands, fmtDate } from '../ui.js';

const STUDIOS = [
  { id:'curve',   label:'The Curve',   color:'#c6ff00' },
  { id:'studio1', label:'Studio One',  color:'#4da3ff' },
  { id:'pool',    label:'The Pool',    color:'#c77dff' },
];

const HOURS = Array.from({ length: 14 }, (_, i) => i + 7); // 07:00–20:00

function dateStr(d) { return d.toISOString().slice(0, 10); }

function addDays(d, n) { const r = new Date(d); r.setDate(r.getDate() + n); return r; }

function weekDates(anchor) {
  const d = new Date(anchor);
  const dow = d.getDay() || 7;
  const mon = addDays(d, -(dow - 1));
  return Array.from({ length: 7 }, (_, i) => dateStr(addDays(mon, i)));
}

function monthDates(anchor) {
  const d = new Date(anchor);
  const start = new Date(d.getFullYear(), d.getMonth(), 1);
  const end = new Date(d.getFullYear(), d.getMonth() + 1, 0);
  const dates = [];
  for (let c = new Date(start); c <= end; c.setDate(c.getDate() + 1)) {
    dates.push(dateStr(c));
  }
  return dates;
}

const DAY_NAMES = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const MONTH_NAMES = ['January','February','March','April','May','June','July','August','September','October','November','December'];

export async function renderCalendar(host) {
  let view = 'week'; // 'week' or 'month'
  let anchor = new Date();
  let bookings = [];
  let blocks = [];

  async function load() {
    const dates = view === 'week' ? weekDates(anchor) : monthDates(anchor);
    const from = dates[0];
    const to = dates[dates.length - 1];
    const [bRes, sRes] = await Promise.all([
      fetch(`/api/admin/bookings?from=${from}&to=${to}&limit=500`).then(r => r.json()),
      fetch('/api/admin/slots?all=1').then(r => r.json()),
    ]);
    bookings = bRes.bookings || [];
    blocks = (sRes.blocks || []).filter(b => b.date >= from && b.date <= to);
  }

  function paint() {
    const dates = view === 'week' ? weekDates(anchor) : monthDates(anchor);
    const label = view === 'week'
      ? `${fmtDate(dates[0])} — ${fmtDate(dates[dates.length - 1])}`
      : `${MONTH_NAMES[anchor.getMonth()]} ${anchor.getFullYear()}`;

    host.innerHTML = `
      <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:18px">
        <button class="tb" id="prevBtn">&larr;</button>
        <div style="font-size:14px;font-weight:900;min-width:160px;text-align:center">${esc(label)}</div>
        <button class="tb" id="nextBtn">&rarr;</button>
        <div style="width:12px"></div>
        <button class="tb ${view==='week'?'on':''}" data-view="week">Week</button>
        <button class="tb ${view==='month'?'on':''}" data-view="month">Month</button>
        <button class="tb" id="todayBtn">Today</button>
      </div>

      ${view === 'week' ? weekView(dates) : monthView(dates)}
    `;

    wire();
  }

  function weekView(dates) {
    return `<div style="overflow-x:auto">
      <table style="width:100%;border-collapse:collapse;min-width:700px">
        <thead><tr>
          <th style="width:60px;padding:8px;font-size:10px;text-align:left;color:var(--dim)"></th>
          ${dates.map(d => {
            const dt = new Date(d + 'T12:00:00');
            const isToday = d === dateStr(new Date());
            return `<th style="padding:8px;font-size:11px;font-weight:900;text-align:center;${isToday ? 'color:var(--lime)' : 'color:var(--mid)'}">${DAY_NAMES[dt.getDay()]}<br>${d.slice(8)}</th>`;
          }).join('')}
        </tr></thead>
        <tbody>
          ${HOURS.map(h => `<tr>
            <td style="padding:4px 8px;font-size:10px;color:var(--dim);border-top:1px solid var(--border);vertical-align:top">${String(h).padStart(2,'0')}:00</td>
            ${dates.map(d => {
              const timeStr = String(h).padStart(2,'0') + ':00';
              const dayBookings = bookings.filter(b => b.date === d && b.time === timeStr);
              const dayBlocks = blocks.filter(b => b.date === d && (b.time === timeStr || b.scope === 'full_day'));
              const cells = [...dayBookings.map(b => {
                const studioColor = STUDIOS.find(s => (b.studios || []).includes(s.id))?.color || '#fff';
                return `<div style="font-size:10px;padding:3px 6px;margin:1px 0;border-radius:6px;background:${studioColor}22;border-left:3px solid ${studioColor};cursor:pointer" data-bid="${b.bookingId}">
                  <b>${esc(b.name?.split(' ')[0] || b.email?.split('@')[0])}</b> ${esc(b.studiosLabel)}
                </div>`;
              }), ...dayBlocks.map(b => `<div style="font-size:9px;padding:3px 6px;margin:1px 0;border-radius:6px;background:rgba(255,77,77,.12);color:var(--red)">Blocked${b.reason ? ': ' + esc(b.reason) : ''}</div>`)];
              return `<td style="padding:4px;border-top:1px solid var(--border);vertical-align:top;min-width:80px">${cells.join('')}</td>`;
            }).join('')}
          </tr>`).join('')}
        </tbody>
      </table>
    </div>`;
  }

  function monthView(dates) {
    // Group by date, show booking counts
    const byDate = {};
    bookings.forEach(b => { (byDate[b.date] ??= []).push(b); });
    const blocksByDate = {};
    blocks.forEach(b => { (blocksByDate[b.date] ??= []).push(b); });

    // Pad to start on Monday
    const firstDow = (new Date(dates[0] + 'T12:00:00').getDay() + 6) % 7;
    const padded = Array(firstDow).fill(null).concat(dates);
    while (padded.length % 7 !== 0) padded.push(null);

    const weeks = [];
    for (let i = 0; i < padded.length; i += 7) weeks.push(padded.slice(i, i + 7));

    return `<div style="overflow-x:auto">
      <table style="width:100%;border-collapse:collapse;min-width:500px">
        <thead><tr>${['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(d =>
          `<th style="padding:8px;font-size:10px;font-weight:900;color:var(--dim);text-align:center">${d}</th>`
        ).join('')}</tr></thead>
        <tbody>${weeks.map(week => `<tr>${week.map(d => {
          if (!d) return '<td style="border:1px solid var(--border);padding:8px"></td>';
          const isToday = d === dateStr(new Date());
          const bks = byDate[d] || [];
          const blks = blocksByDate[d] || [];
          const confirmed = bks.filter(b => b.status === 'confirmed').length;
          const rev = bks.reduce((s, b) => s + (b.amountRands || 0), 0);
          return `<td style="border:1px solid var(--border);padding:8px;vertical-align:top;cursor:pointer;${isToday ? 'background:rgba(198,255,0,.06)' : ''}" data-day="${d}">
            <div style="font-size:13px;font-weight:900;${isToday ? 'color:var(--lime)' : ''}">${parseInt(d.slice(8))}</div>
            ${confirmed ? `<div style="font-size:10px;color:var(--green);margin-top:4px">${confirmed} booking${confirmed>1?'s':''}</div>` : ''}
            ${rev ? `<div style="font-size:10px;color:var(--mid)">${rands(rev)}</div>` : ''}
            ${blks.length ? `<div style="font-size:9px;color:var(--red);margin-top:2px">${blks.length} blocked</div>` : ''}
          </td>`;
        }).join('')}</tr>`).join('')}</tbody>
      </table>
    </div>`;
  }

  function wire() {
    $('#prevBtn')?.addEventListener('click', () => {
      anchor = addDays(anchor, view === 'week' ? -7 : -30);
      refresh();
    });
    $('#nextBtn')?.addEventListener('click', () => {
      anchor = addDays(anchor, view === 'week' ? 7 : 30);
      refresh();
    });
    $('#todayBtn')?.addEventListener('click', () => { anchor = new Date(); refresh(); });
    $$('[data-view]').forEach(b => b.addEventListener('click', () => {
      view = b.dataset.view; refresh();
    }));
    $$('[data-bid]').forEach(el => el.addEventListener('click', () => openBooking(el.dataset.bid)));
    $$('[data-day]').forEach(el => el.addEventListener('click', () => openDay(el.dataset.day)));
  }

  async function openBooking(id) {
    const r = await fetch(`/api/admin/booking?id=${encodeURIComponent(id)}`);
    if (!r.ok) return toast('Could not load booking', true);
    const b = await r.json();
    sheet.open(`
      <div class="pn" style="font-size:20px;margin:0 0 4px">${esc(b.bookingId)}</div>
      <div class="pm" style="margin:0 0 16px">${esc([b.firstName, b.lastName].filter(Boolean).join(' '))} · ${esc(b.email)}</div>
      <div class="card" style="margin-bottom:12px;padding:12px 16px">
        <div class="row" style="border:none;padding:6px 0"><div class="row-main"><div class="row-sub">Studios</div><div class="row-title" style="font-size:13px">${esc(b.studiosLabel)}</div></div></div>
        <div class="row" style="padding:6px 0"><div class="row-main"><div class="row-sub">Date & time</div><div class="row-title" style="font-size:13px">${esc(b.date)} at ${esc(b.time)}</div></div></div>
        <div class="row" style="padding:6px 0"><div class="row-main"><div class="row-sub">Duration</div><div class="row-title" style="font-size:13px">${esc(b.durationLabel)}</div></div></div>
        <div class="row" style="padding:6px 0"><div class="row-main"><div class="row-sub">Amount</div><div class="row-title" style="font-size:13px">${rands(b.amountRands)}</div></div></div>
        <div class="row" style="padding:6px 0"><div class="row-main"><div class="row-sub">Status</div><span class="pill ${b.bookingStatus === 'confirmed' ? 'pill--ok' : b.bookingStatus === 'cancelled' ? 'pill--no' : 'pill--pend'}">${esc(b.bookingStatus)}</span></div></div>
        ${b.phone ? `<div class="row" style="padding:6px 0"><div class="row-main"><div class="row-sub">Phone</div><div class="row-title" style="font-size:13px"><a href="tel:${esc(b.phone)}">${esc(b.phone)}</a></div></div></div>` : ''}
        ${b.addons?.length ? `<div class="row" style="padding:6px 0"><div class="row-main"><div class="row-sub">Add-ons</div><div class="row-title" style="font-size:13px">${b.addons.map(a => esc(a)).join(', ')}</div></div></div>` : ''}
        ${b.discountCode ? `<div class="row" style="padding:6px 0"><div class="row-main"><div class="row-sub">Discount</div><div class="row-title" style="font-size:13px">${esc(b.discountCode)}</div></div></div>` : ''}
        ${b.clientNotes ? `<div class="row" style="padding:6px 0"><div class="row-main"><div class="row-sub">Client notes</div><div style="font-size:12px;color:#aaa;margin-top:3px">${esc(b.clientNotes)}</div></div></div>` : ''}
      </div>
      ${b.bookingStatus !== 'cancelled' ? '<button class="btn" style="background:var(--red)" id="cancelBooking">Cancel booking</button>' : ''}
      <button class="btn btn--ghost" onclick="document.getElementById('sheet').classList.remove('on')">Close</button>
    `);

    $('#cancelBooking')?.addEventListener('click', async () => {
      if (!confirm('Cancel this booking? This will free the slot.')) return;
      const cr = await fetch(`/api/admin/booking?id=${encodeURIComponent(id)}`, { method:'DELETE' });
      if (!cr.ok) return toast('Cancel failed', true);
      toast('Booking cancelled');
      sheet.close();
      await refresh();
    });
  }

  function openDay(d) {
    const dayBks = bookings.filter(b => b.date === d).sort((a, b) => (a.time || '') > (b.time || '') ? 1 : -1);
    const dayBlocks = blocks.filter(b => b.date === d);
    const dt = new Date(d + 'T12:00:00');

    sheet.open(`
      <div style="font-size:16px;font-weight:900;margin-bottom:4px">${DAY_NAMES[dt.getDay()]} ${parseInt(d.slice(8))} ${MONTH_NAMES[dt.getMonth()]}</div>
      <div class="pm" style="margin-bottom:16px">${dayBks.length} booking${dayBks.length !== 1 ? 's' : ''}${dayBlocks.length ? `, ${dayBlocks.length} blocked` : ''}</div>
      ${dayBks.length ? dayBks.map(b => `
        <div class="row" data-bid2="${b.bookingId}" style="cursor:pointer">
          <div style="width:50px;font-size:12px;color:var(--mid);font-weight:700">${esc(b.time)}</div>
          <div class="row-main">
            <div class="row-title">${esc(b.name)}</div>
            <div class="row-sub">${esc(b.studiosLabel)} · ${esc(b.duration)}</div>
          </div>
          <div style="font-size:13px;font-weight:900">${rands(b.amountRands)}</div>
        </div>
      `).join('') : '<div class="empty">No bookings this day.</div>'}
      ${dayBlocks.length ? `<div class="sect" style="margin-top:16px">Blocks</div>${dayBlocks.map(b => `
        <div class="row"><div class="row-main"><div class="row-title" style="color:var(--red)">${esc(b.studio || '')} — ${esc(b.scope)}</div><div class="row-sub">${esc(b.reason || 'No reason')}</div></div></div>
      `).join('')}` : ''}
    `);
    $$('[data-bid2]').forEach(el => el.addEventListener('click', () => {
      sheet.close();
      setTimeout(() => openBooking(el.dataset.bid2), 200);
    }));
  }

  async function refresh() {
    host.innerHTML = '<div class="row-sub">Loading…</div>';
    await load();
    paint();
  }

  await refresh();
}
