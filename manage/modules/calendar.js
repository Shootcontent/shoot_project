/**
 * Booking Calendar — who is in which studio, when.
 *
 * Bookings come from /api/admin/bookings, blocks from /api/admin/slots.
 *
 * THREE THINGS THAT WERE WRONG AND ARE FIXED HERE
 *
 * 1. Dates were built with toISOString(), which converts to UTC. At
 *    UTC+2 a local midnight becomes 22:00 the previous day, so the month
 *    grid ran 30 Nov – 30 Dec while the heading said December, and a
 *    booking on the 31st could not be displayed at all. Everything below
 *    uses ymd(), which reads the local calendar date and never converts.
 *
 * 2. Month navigation moved the anchor by 30 days. Months are not 30 days:
 *    from 31 March, +30 lands on 30 April and skips nothing visibly, but
 *    from 31 December, −30 lands on 1 December and "previous month" does
 *    nothing at all. Now it steps setMonth and pins to the 1st.
 *
 * 3. The week view placed a booking only when its start time matched the
 *    hour exactly, so anything starting at :30 vanished, and a ten-hour
 *    day looked identical to a 90-minute session. Blocks were worse —
 *    a full-day block was redrawn in all fourteen hour rows. Bookings are
 *    now positioned and sized by real start and duration.
 *
 * Mobile: a seven-column hour grid is unreadable under about 720px, so
 * below that the week becomes an agenda — each day a heading, each
 * booking a row. Same data, shape that fits the screen.
 */
import { app, can } from '../app.js';
import { $, $$, esc, toast, sheet, rands } from '../ui.js';

const STUDIOS = [
  { id:'curve',   label:'The Curve',  short:'Curve',  color:'#c6ff00' },
  { id:'studio1', label:'Studio One', short:'One',    color:'#4da3ff' },
  { id:'pool',    label:'The Pool',   short:'Pool',   color:'#c77dff' },
];
const STUDIO_BY_ID = Object.fromEntries(STUDIOS.map(s => [s.id, s]));

// Must match DURATION_MINS in the booking engine. If a duration is added
// there and not here it falls back to 60 and draws too short.
const DUR_MINS = { '90min':90, '2hrs':120, '3hrs':180, halfday:300, fullday:600 };

const DAY_SHORT = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
const MONTHS = ['January','February','March','April','May','June','July',
                'August','September','October','November','December'];

const PX_PER_MIN = 1.05;        // 63px an hour — a 90-minute booking reads clearly
const DEFAULT_FROM = 7 * 60;    // 07:00
const DEFAULT_TO   = 19 * 60;   // 19:00

/* ── local-calendar date helpers; never toISOString ──────────────────── */
const ymd = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const addDays = (d, n) => { const r = new Date(d); r.setDate(r.getDate()+n); return r; };
const parseYmd = s => { const [y,m,dd] = s.split('-').map(Number); return new Date(y, m-1, dd); };
const todayYmd = () => ymd(new Date());

const mins = t => { const [h,m] = (t||'00:00').split(':').map(Number); return h*60 + (m||0); };
const hhmm = m => `${String(Math.floor(m/60)).padStart(2,'0')}:${String(m%60).padStart(2,'0')}`;

/** Monday-first week containing `anchor`. */
function weekDates(anchor) {
  const dow = (anchor.getDay() + 6) % 7;            // 0 = Monday
  const mon = addDays(anchor, -dow);
  return Array.from({ length: 7 }, (_, i) => ymd(addDays(mon, i)));
}

/** Whole Mon–Sun weeks covering the month — always complete rows. */
function monthWeeks(anchor) {
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const last  = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0);
  const start = addDays(first, -((first.getDay() + 6) % 7));
  const end   = addDays(last,  6 - ((last.getDay() + 6) % 7));
  const weeks = [];
  for (let c = new Date(start); c <= end; c = addDays(c, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, i) => ymd(addDays(c, i))));
  }
  return weeks;
}

const bStatus = b => b.status || b.bookingStatus || '';
const bName   = b => b.name || [b.firstName, b.lastName].filter(Boolean).join(' ')
                     || (b.email || '').split('@')[0] || 'Booking';
const bStudios = b => (b.studios || []).map(id => STUDIO_BY_ID[id]).filter(Boolean);
const bColor  = b => bStudios(b)[0]?.color || '#8a8a8a';
const bSpan   = b => {
  const start = mins(b.time);
  return { start, end: start + (DUR_MINS[b.duration] ?? 60) };
};

/* ── styles, injected once ───────────────────────────────────────────── */
function ensureStyles() {
  if ($('#cal-css')) return;
  const el = document.createElement('style');
  el.id = 'cal-css';
  el.textContent = `
  .cal-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:16px}
  .cal-label{font-size:14px;font-weight:900;letter-spacing:-.2px;min-width:168px;text-align:center}
  .cal-key{display:flex;gap:14px;flex-wrap:wrap;margin:0 0 14px;font-size:11.5px;color:var(--mid)}
  .cal-key i{width:10px;height:10px;border-radius:3px;display:inline-block;margin-right:6px;vertical-align:-1px}

  /* ── week grid (desktop) ── */
  .wk{display:grid;grid-template-columns:52px repeat(7,minmax(0,1fr));
      border:1px solid var(--border);border-radius:14px;overflow:hidden;background:var(--g900)}
  .wk-h{padding:10px 6px;text-align:center;font-size:10.5px;font-weight:900;
        letter-spacing:1px;text-transform:uppercase;color:var(--mid);
        border-bottom:1px solid var(--border);background:rgba(255,255,255,.02)}
  .wk-h.today{color:var(--lime)}
  .wk-h b{display:block;font-size:17px;font-style:italic;letter-spacing:-.6px;margin-top:3px}
  .wk-gut{border-right:1px solid var(--border);position:relative}
  .wk-gut span{position:absolute;right:7px;font-size:10px;color:var(--dim);
               transform:translateY(-50%);font-variant-numeric:tabular-nums}
  .wk-col{position:relative;border-right:1px solid rgba(255,255,255,.06)}
  .wk-col:last-child{border-right:none}
  .wk-col.today{background:rgba(198,255,0,.035)}
  .wk-col.weekend{background:rgba(255,255,255,.015)}
  .wk-line{position:absolute;left:0;right:0;height:1px;background:rgba(255,255,255,.06)}
  .wk-now{position:absolute;left:0;right:0;height:1.5px;background:var(--lime);z-index:4;opacity:.75}
  .wk-now::before{content:'';position:absolute;left:-3px;top:-3px;width:7px;height:7px;
                  border-radius:50%;background:var(--lime)}

  .ev{position:absolute;left:3px;right:3px;border-radius:7px;padding:5px 7px;
      overflow:hidden;cursor:pointer;z-index:2;border-left:3px solid;
      transition:filter .12s,transform .12s}
  .ev:hover{filter:brightness(1.35);transform:translateX(1px);z-index:5}
  .ev b{display:block;font-size:11.5px;font-weight:900;line-height:1.2;
        white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .ev span{display:block;font-size:9.5px;opacity:.8;margin-top:2px;line-height:1.25;
           white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .ev.blk{background:repeating-linear-gradient(45deg,rgba(255,77,77,.14) 0 6px,transparent 6px 12px);
          border-left-color:var(--red);cursor:default;z-index:1}
  .ev.pend{opacity:.72;border-left-style:dashed}

  /* ── month grid ── */
  .mo{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));
      border:1px solid var(--border);border-radius:14px;overflow:hidden;background:var(--g900)}
  .mo-h{padding:9px 4px;text-align:center;font-size:10px;font-weight:900;letter-spacing:1.2px;
        text-transform:uppercase;color:var(--mid);border-bottom:1px solid var(--border);
        background:rgba(255,255,255,.02)}
  .mo-d{min-height:96px;padding:8px;border-top:1px solid rgba(255,255,255,.07);
        border-right:1px solid rgba(255,255,255,.07);cursor:pointer;transition:background .12s}
  .mo-d:nth-child(7n+7){border-right:none}
  .mo-d:hover{background:rgba(255,255,255,.035)}
  .mo-d.out{opacity:.3}
  .mo-d.today{background:rgba(198,255,0,.07);box-shadow:inset 0 0 0 1px rgba(198,255,0,.35)}
  .mo-n{font-size:13.5px;font-weight:900;font-variant-numeric:tabular-nums}
  .mo-d.today .mo-n{color:var(--lime)}
  .mo-pip{display:flex;gap:3px;flex-wrap:wrap;margin-top:7px}
  .mo-pip i{width:100%;height:4px;border-radius:2px;display:block}
  .mo-mini{font-size:10.5px;line-height:1.35;margin-top:5px;white-space:nowrap;
           overflow:hidden;text-overflow:ellipsis}
  .mo-rev{font-size:10px;color:var(--mid);margin-top:3px;font-variant-numeric:tabular-nums}

  /* ── agenda (phones) ── */
  .ag-day{margin-bottom:6px}
  .ag-h{display:flex;align-items:baseline;gap:9px;padding:14px 2px 8px;
        border-bottom:1px solid var(--border);margin-bottom:8px}
  .ag-h b{font-size:15px;font-weight:900;font-style:italic;text-transform:uppercase;
          letter-spacing:-.4px}
  .ag-h span{font-size:11px;color:var(--mid)}
  .ag-h.today b{color:var(--lime)}
  .ag-row{display:flex;gap:11px;align-items:flex-start;padding:10px;margin-bottom:7px;
          background:var(--g850);border:1px solid var(--border);border-left:3px solid;
          border-radius:11px;cursor:pointer}
  .ag-t{width:46px;flex:none;font-size:11.5px;font-weight:900;color:var(--mid);
        font-variant-numeric:tabular-nums;padding-top:1px}
  .ag-m{flex:1;min-width:0}
  .ag-m b{display:block;font-size:13.5px;font-weight:900;line-height:1.25}
  .ag-m span{display:block;font-size:11px;color:var(--mid);margin-top:3px}
  .ag-empty{font-size:12px;color:var(--dim);padding:4px 2px 10px}

  .cal-wide{display:block}
  .cal-narrow{display:none}
  @media (max-width:720px){
    .cal-wide{display:none}
    .cal-narrow{display:block}
    .cal-label{min-width:0;flex:1 1 100%;order:-1;text-align:left;font-size:17px;
               font-style:italic;letter-spacing:-.5px;margin-bottom:4px}
    .mo-d{min-height:62px;padding:5px 4px}
    .mo-n{font-size:12px}
    .mo-mini,.mo-rev{display:none}
  }`;
  document.head.appendChild(el);
}

/* ════════════════════════════════════════════════════════════════════ */
export async function renderCalendar(host) {
  ensureStyles();

  let view   = 'week';
  let anchor = new Date();
  let bookings = [], blocks = [];
  let nowTimer = null;

  async function load() {
    const dates = view === 'week' ? weekDates(anchor) : monthWeeks(anchor).flat();
    const from = dates[0], to = dates[dates.length - 1];
    try {
      const [bRes, sRes] = await Promise.all([
        fetch(`/api/admin/bookings?from=${from}&to=${to}&limit=500`).then(r => r.json()),
        fetch('/api/admin/slots?all=1').then(r => r.json()),
      ]);
      bookings = (bRes.bookings || []).filter(b => bStatus(b) !== 'cancelled');
      blocks   = (sRes.blocks || []).filter(b => b.date >= from && b.date <= to);
    } catch {
      bookings = []; blocks = [];
      toast('Could not load the calendar', true);
    }
  }

  /** Only show hours that are actually in use, with a sensible floor. */
  function hourRange(dates) {
    let lo = DEFAULT_FROM, hi = DEFAULT_TO;
    const consider = (s, e) => { lo = Math.min(lo, s); hi = Math.max(hi, e); };
    bookings.filter(b => dates.includes(b.date)).forEach(b => {
      const { start, end } = bSpan(b); consider(start, end);
    });
    blocks.filter(b => dates.includes(b.date) && b.scope !== 'full_day').forEach(b => {
      consider(Number(b.startMins ?? mins(b.time)), Number(b.endMins ?? mins(b.time) + 60));
    });
    return { lo: Math.floor(lo / 60) * 60, hi: Math.ceil(hi / 60) * 60 };
  }

  function paint() {
    const dates = view === 'week' ? weekDates(anchor) : null;
    const label = view === 'week'
      ? (() => {
          const a = parseYmd(dates[0]), b = parseYmd(dates[6]);
          const sameMonth = a.getMonth() === b.getMonth();
          return `${a.getDate()} ${sameMonth ? '' : MONTHS[a.getMonth()].slice(0,3) + ' '}– ${b.getDate()} ${MONTHS[b.getMonth()].slice(0,3)} ${b.getFullYear()}`;
        })()
      : `${MONTHS[anchor.getMonth()]} ${anchor.getFullYear()}`;

    host.innerHTML = `
      <div class="cal-bar">
        <div class="cal-label">${esc(label)}</div>
        <button class="tb" id="prevBtn" aria-label="Previous">&larr;</button>
        <button class="tb" id="todayBtn">Today</button>
        <button class="tb" id="nextBtn" aria-label="Next">&rarr;</button>
        <div style="width:10px"></div>
        <button class="tb ${view==='week'?'on':''}" data-view="week">Week</button>
        <button class="tb ${view==='month'?'on':''}" data-view="month">Month</button>
      </div>
      <div class="cal-key">
        ${STUDIOS.map(s => `<span><i style="background:${s.color}"></i>${esc(s.label)}</span>`).join('')}
        <span><i style="background:rgba(255,77,77,.5)"></i>Blocked</span>
      </div>
      ${view === 'week'
        ? `<div class="cal-wide">${weekGrid(dates)}</div>
           <div class="cal-narrow">${agenda(dates)}</div>`
        : monthGrid()}`;

    wire();
    startNowLine();
  }

  /* ── week, desktop ── */
  function weekGrid(dates) {
    const { lo, hi } = hourRange(dates);
    const height = (hi - lo) * PX_PER_MIN;
    const today = todayYmd();

    const lines = [];
    for (let m = lo; m <= hi; m += 60) {
      lines.push(`<div class="wk-line" style="top:${(m-lo)*PX_PER_MIN}px"></div>`);
    }
    const gutter = [];
    for (let m = lo; m <= hi; m += 60) {
      gutter.push(`<span style="top:${(m-lo)*PX_PER_MIN}px">${hhmm(m)}</span>`);
    }

    const col = d => {
      const dow = (parseYmd(d).getDay() + 6) % 7;
      const evs = [];

      // Blocks first so bookings sit above them.
      blocks.filter(b => b.date === d).forEach(b => {
        const full = b.scope === 'full_day';
        const s = full ? lo : Number(b.startMins ?? mins(b.time));
        const e = full ? hi : Number(b.endMins ?? s + 60);
        evs.push(`<div class="ev blk" style="top:${Math.max(0,(s-lo)*PX_PER_MIN)}px;
          height:${Math.max(20,(Math.min(e,hi)-Math.max(s,lo))*PX_PER_MIN - 2)}px">
          <b style="color:var(--red)">${full ? 'Blocked all day' : 'Blocked'}</b>
          ${b.reason ? `<span>${esc(b.reason)}</span>` : ''}</div>`);
      });

      const dayBks = bookings.filter(b => b.date === d).sort((a,z) => mins(a.time) - mins(z.time));
      // Side-by-side when two bookings overlap, so neither is hidden.
      dayBks.forEach((b, i) => {
        const { start, end } = bSpan(b);
        const overlaps = dayBks.filter(o => {
          const s2 = bSpan(o); return s2.start < end && s2.end > start;
        });
        const idx = overlaps.indexOf(b);
        const w = 100 / overlaps.length;
        const c = bColor(b);
        const pending = bStatus(b) !== 'confirmed';
        evs.push(`<div class="ev ${pending?'pend':''}" data-bid="${esc(b.bookingId)}"
          style="top:${(start-lo)*PX_PER_MIN}px;height:${Math.max(26,(end-start)*PX_PER_MIN - 2)}px;
                 left:calc(${idx*w}% + 3px);right:calc(${(overlaps.length-1-idx)*w}% + 3px);
                 background:${c}22;border-left-color:${c}">
          <b>${esc(bName(b).split(' ')[0])}</b>
          <span>${esc(bStudios(b).map(s=>s.short).join(' + ') || b.studiosLabel || '')} · ${hhmm(start)}</span>
        </div>`);
      });

      return `<div class="wk-col ${d===today?'today':''} ${dow>=5?'weekend':''}"
                   style="height:${height}px" data-col="${d}">
        ${lines.join('')}${evs.join('')}
        ${d===today ? nowLineHtml(lo, hi) : ''}
      </div>`;
    };

    return `<div class="wk">
      <div class="wk-h"></div>
      ${dates.map(d => {
        const dt = parseYmd(d);
        return `<div class="wk-h ${d===today?'today':''}">${DAY_SHORT[(dt.getDay()+6)%7]}<b>${dt.getDate()}</b></div>`;
      }).join('')}
      <div class="wk-gut" style="height:${height}px">${gutter.join('')}</div>
      ${dates.map(col).join('')}
    </div>`;
  }

  function nowLineHtml(lo, hi) {
    const n = new Date();
    const m = n.getHours() * 60 + n.getMinutes();
    if (m < lo || m > hi) return '';
    return `<div class="wk-now" id="nowLine" style="top:${(m-lo)*PX_PER_MIN}px"></div>`;
  }

  /* ── week, phone ── */
  function agenda(dates) {
    const today = todayYmd();
    return dates.map(d => {
      const dt = parseYmd(d);
      const bks = bookings.filter(b => b.date === d)
                          .sort((a,z) => mins(a.time) - mins(z.time));
      const blks = blocks.filter(b => b.date === d);
      return `<div class="ag-day">
        <div class="ag-h ${d===today?'today':''}">
          <b>${DAY_SHORT[(dt.getDay()+6)%7]} ${dt.getDate()}</b>
          <span>${MONTHS[dt.getMonth()].slice(0,3)}${d===today?' · today':''}</span>
          <span style="margin-left:auto">${bks.length || ''}</span>
        </div>
        ${bks.map(b => {
          const c = bColor(b);
          return `<div class="ag-row" data-bid="${esc(b.bookingId)}" style="border-left-color:${c}">
            <div class="ag-t">${esc(b.time || '')}</div>
            <div class="ag-m">
              <b>${esc(bName(b))}</b>
              <span>${esc(b.studiosLabel || bStudios(b).map(s=>s.label).join(' + '))} · ${esc(b.durationLabel || b.duration || '')}</span>
            </div>
            <div style="font-size:12.5px;font-weight:900;white-space:nowrap">${rands(b.amountRands)}</div>
          </div>`;
        }).join('')}
        ${blks.map(b => `<div class="ag-row" style="border-left-color:var(--red);cursor:default">
            <div class="ag-t">${b.scope==='full_day' ? 'All' : esc(b.time||'')}</div>
            <div class="ag-m"><b style="color:var(--red)">Blocked</b>
              <span>${esc(b.reason || STUDIO_BY_ID[b.studio]?.label || '')}</span></div>
          </div>`).join('')}
        ${!bks.length && !blks.length ? '<div class="ag-empty">Nothing booked.</div>' : ''}
      </div>`;
    }).join('');
  }

  /* ── month ── */
  function monthGrid() {
    const weeks = monthWeeks(anchor);
    const today = todayYmd();
    const thisMonth = anchor.getMonth();

    const byDate = {}, blkByDate = {};
    bookings.forEach(b => (byDate[b.date] ??= []).push(b));
    blocks.forEach(b => (blkByDate[b.date] ??= []).push(b));

    return `<div class="mo">
      ${DAY_SHORT.map(d => `<div class="mo-h">${d}</div>`).join('')}
      ${weeks.flat().map(d => {
        const dt = parseYmd(d);
        const out = dt.getMonth() !== thisMonth;
        const bks = byDate[d] || [];
        const blks = blkByDate[d] || [];
        const rev = bks.reduce((s,b) => s + (b.amountRands || 0), 0);
        // One bar per booking, coloured by studio — the shape of the day
        // at a glance, which a bare count never gives you.
        const pips = bks.slice(0,4).map(b =>
          `<i style="background:${bColor(b)}"></i>`).join('');
        return `<div class="mo-d ${out?'out':''} ${d===today?'today':''}" data-day="${d}">
          <div class="mo-n">${dt.getDate()}</div>
          ${pips ? `<div class="mo-pip">${pips}${bks.length>4?`<i style="background:var(--mid)"></i>`:''}</div>` : ''}
          ${bks.length ? `<div class="mo-mini">${bks.length} booking${bks.length>1?'s':''}</div>` : ''}
          ${rev ? `<div class="mo-rev">${rands(rev)}</div>` : ''}
          ${blks.length ? `<div class="mo-rev" style="color:var(--red)">${blks.length} blocked</div>` : ''}
        </div>`;
      }).join('')}
    </div>`;
  }

  /* ── now line, kept honest ── */
  function startNowLine() {
    clearInterval(nowTimer);
    if (view !== 'week') return;
    nowTimer = setInterval(() => {
      const el = $('#nowLine');
      if (!el) return;
      const dates = weekDates(anchor);
      const { lo, hi } = hourRange(dates);
      const n = new Date(); const m = n.getHours()*60 + n.getMinutes();
      if (m < lo || m > hi) { el.remove(); return; }
      el.style.top = `${(m - lo) * PX_PER_MIN}px`;
    }, 60000);
  }

  /* ── events ── */
  function wire() {
    $('#prevBtn')?.addEventListener('click', () => { step(-1); });
    $('#nextBtn')?.addEventListener('click', () => { step(1); });
    $('#todayBtn')?.addEventListener('click', () => { anchor = new Date(); refresh(); });
    $$('[data-view]').forEach(b => b.addEventListener('click', () => {
      view = b.dataset.view; refresh();
    }));
    $$('[data-bid]').forEach(el => el.addEventListener('click', () => openBooking(el.dataset.bid)));
    $$('[data-day]').forEach(el => el.addEventListener('click', () => openDay(el.dataset.day)));
  }

  /** Weeks move 7 days; months move a month, pinned to the 1st. */
  function step(dir) {
    if (view === 'week') {
      anchor = addDays(anchor, dir * 7);
    } else {
      anchor = new Date(anchor.getFullYear(), anchor.getMonth() + dir, 1);
    }
    refresh();
  }

  async function openBooking(id) {
    const r = await fetch(`/api/admin/booking?id=${encodeURIComponent(id)}`);
    if (!r.ok) return toast('Could not load booking', true);
    const b = await r.json();
    const row = (k, v) => `<div class="row" style="padding:7px 0"><div class="row-main">
      <div class="row-sub">${k}</div><div class="row-title" style="font-size:13px">${v}</div></div></div>`;
    sheet.open(`
      <div style="font-size:20px;font-weight:900;font-style:italic;margin:0 0 4px">${esc(b.bookingId)}</div>
      <div class="row-sub" style="margin:0 0 16px">${esc([b.firstName,b.lastName].filter(Boolean).join(' '))} · ${esc(b.email)}</div>
      <div class="card" style="margin-bottom:12px;padding:10px 16px">
        ${row('Studios', esc(b.studiosLabel))}
        ${row('Date &amp; time', `${esc(b.date)} at ${esc(b.time)}`)}
        ${row('Duration', esc(b.durationLabel))}
        ${row('Amount', rands(b.amountRands))}
        <div class="row" style="padding:7px 0"><div class="row-main"><div class="row-sub">Status</div>
          <span class="pill ${b.bookingStatus==='confirmed'?'pill--ok':b.bookingStatus==='cancelled'?'pill--no':'pill--pend'}">${esc(b.bookingStatus)}</span>
        </div></div>
        ${b.phone ? row('Phone', `<a href="tel:${esc(b.phone)}">${esc(b.phone)}</a>`) : ''}
        ${b.addons?.length ? row('Add-ons', b.addons.map(esc).join(', ')) : ''}
        ${b.discountCode ? row('Discount', esc(b.discountCode)) : ''}
        ${b.clientNotes ? `<div class="row" style="padding:7px 0"><div class="row-main">
          <div class="row-sub">Client notes</div>
          <div style="font-size:12px;color:#aaa;margin-top:3px">${esc(b.clientNotes)}</div></div></div>` : ''}
      </div>
      ${b.bookingStatus !== 'cancelled' && can('manager')
        ? '<button class="btn" style="background:var(--red);color:#fff" id="cancelBooking">Cancel booking</button>' : ''}
      <button class="btn btn--ghost" id="closeSheet">Close</button>`);

    $('#closeSheet')?.addEventListener('click', sheet.close);
    $('#cancelBooking')?.addEventListener('click', async () => {
      if (!confirm('Cancel this booking? The slot goes back on sale.')) return;
      const cr = await fetch(`/api/admin/booking?id=${encodeURIComponent(id)}`, { method:'DELETE' });
      if (!cr.ok) return toast('Cancel failed', true);
      toast('Booking cancelled'); sheet.close(); await refresh();
    });
  }

  function openDay(d) {
    const dt = parseYmd(d);
    const bks = bookings.filter(b => b.date === d).sort((a,z) => mins(a.time) - mins(z.time));
    const blks = blocks.filter(b => b.date === d);
    const rev = bks.reduce((s,b) => s + (b.amountRands || 0), 0);

    sheet.open(`
      <div style="font-size:21px;font-weight:900;font-style:italic;text-transform:uppercase;
                  letter-spacing:-.5px;margin-bottom:4px">
        ${DAY_SHORT[(dt.getDay()+6)%7]} ${dt.getDate()} ${MONTHS[dt.getMonth()]}</div>
      <div class="row-sub" style="margin-bottom:16px">
        ${bks.length} booking${bks.length!==1?'s':''}${blks.length?`, ${blks.length} blocked`:''}${rev?` · ${rands(rev)}`:''}</div>
      ${bks.length ? bks.map(b => `
        <div class="row" data-bid2="${esc(b.bookingId)}" style="cursor:pointer">
          <div style="width:4px;height:34px;border-radius:2px;background:${bColor(b)};flex:none"></div>
          <div style="width:46px;font-size:12px;color:var(--mid);font-weight:700">${esc(b.time)}</div>
          <div class="row-main">
            <div class="row-title">${esc(bName(b))}</div>
            <div class="row-sub">${esc(b.studiosLabel)} · ${esc(b.durationLabel || b.duration || '')}</div>
          </div>
          <div style="font-size:13px;font-weight:900">${rands(b.amountRands)}</div>
        </div>`).join('') : '<div class="empty">Nothing booked this day.</div>'}
      ${blks.length ? `<div class="sect">Blocked</div>${blks.map(b => `
        <div class="row"><div class="row-main">
          <div class="row-title" style="color:var(--red)">${esc(STUDIO_BY_ID[b.studio]?.label || b.studio || '')} — ${b.scope==='full_day'?'all day':esc(b.time||'')}</div>
          <div class="row-sub">${esc(b.reason || 'No reason given')}</div></div></div>`).join('')}` : ''}
      <button class="btn btn--ghost" id="closeDay">Close</button>`);

    $('#closeDay')?.addEventListener('click', sheet.close);
    $$('[data-bid2]').forEach(el => el.addEventListener('click', () => {
      sheet.close(); setTimeout(() => openBooking(el.dataset.bid2), 180);
    }));
  }

  async function refresh() {
    host.innerHTML = '<div class="row-sub" style="padding:20px 0">Loading…</div>';
    await load();
    paint();
  }

  await refresh();
  return () => clearInterval(nowTimer);   // the shell calls this on route away
}
