/**
 * Booking Portal — take and manage bookings.
 *
 * Lists all bookings with search/filter, opens detail sheets,
 * supports cancel and notes editing. Create-booking form with
 * live price calculation via /api/admin/calc-price.
 */
import { app, can } from '../app.js';
import { $, $$, esc, toast, sheet, rands, fmtDate } from '../ui.js';

const STUDIOS = [
  { id:'curve',   label:'The Curve' },
  { id:'studio1', label:'Studio One' },
  { id:'pool',    label:'The Pool' },
];
const DURATIONS = [
  { id:'90min',   label:'90 min' },
  { id:'2hrs',    label:'2 hours' },
  { id:'3hrs',    label:'3 hours' },
  { id:'halfday', label:'Half day (5hrs)' },
  { id:'8hrs',    label:'Working day (8hrs)' },
  { id:'fullday', label:'Full day (10hrs)' },
];
const TIMES = Array.from({ length: 26 }, (_, i) => {
  const h = Math.floor(i / 2) + 7;
  const m = i % 2 === 0 ? '00' : '30';
  return `${String(h).padStart(2,'0')}:${m}`;
});

export async function renderBookings(host) {
  let bookings = [];
  let page = 1;
  let totalPages = 1;
  let search = '';
  let studioFilter = '';

  async function load() {
    const params = new URLSearchParams({ page, limit: 25 });
    if (search) params.set('search', search);
    if (studioFilter) params.set('studio', studioFilter);
    const r = await fetch(`/api/admin/bookings?${params}`);
    if (!r.ok) throw new Error('Could not load bookings');
    const data = await r.json();
    bookings = data.bookings || [];
    totalPages = data.pages || 1;
  }

  function paint() {
    host.innerHTML = `
      <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:18px">
        <input class="inp" id="searchInp" placeholder="Search name, email, booking ID…" value="${esc(search)}" style="flex:1 1 200px">
        <select class="inp" id="studioSel" style="flex:0 0 140px">
          <option value="">All studios</option>
          ${STUDIOS.map(s => `<option value="${s.id}" ${studioFilter===s.id?'selected':''}>${esc(s.label)}</option>`).join('')}
        </select>
        <button class="tb" id="searchBtn">Search</button>
        <button class="tb" id="blockBtn">⛔ Block studio</button>
        <button class="tb" id="createBtn" style="background:var(--lime);color:#000;border-color:var(--lime)">+ Create booking</button>
      </div>

      <div class="card" style="padding:2px 18px 10px;overflow-x:auto">
        ${bookings.length ? `<table style="width:100%;border-collapse:collapse;min-width:700px">
          <thead><tr>
            ${['ID','Client','Studio','Date','Time','Amount','Status'].map(h =>
              `<th style="text-align:left;font-size:10px;font-weight:900;letter-spacing:1.4px;text-transform:uppercase;color:var(--mid);padding:14px 10px 12px 0">${h}</th>`
            ).join('')}
          </tr></thead>
          <tbody>${bookings.map(b => `<tr data-open="${b.bookingId}" style="cursor:pointer">
            <td style="padding:12px 10px 12px 0;border-top:1px solid var(--border);font-size:12px;font-family:ui-monospace,monospace">${esc(b.bookingId)}</td>
            <td style="padding:12px 10px 12px 0;border-top:1px solid var(--border)"><div style="font-weight:700;font-size:13px">${esc(b.name)}</div><div style="font-size:11px;color:var(--mid)">${esc(b.email)}</div></td>
            <td style="padding:12px 10px 12px 0;border-top:1px solid var(--border);font-size:12.5px">${esc(b.studiosLabel)}</td>
            <td style="padding:12px 10px 12px 0;border-top:1px solid var(--border);font-size:12.5px">${esc(b.date)}</td>
            <td style="padding:12px 10px 12px 0;border-top:1px solid var(--border);font-size:12.5px">${esc(b.time)}</td>
            <td style="padding:12px 10px 12px 0;border-top:1px solid var(--border);font-size:13px;font-weight:900">${rands(b.amountRands)}</td>
            <td style="padding:12px 10px 12px 0;border-top:1px solid var(--border)"><span class="pill ${b.status==='confirmed'?'pill--ok':b.status==='cancelled'?'pill--no':'pill--pend'}">${esc(b.status)}</span></td>
          </tr>`).join('')}</tbody>
        </table>` : '<div class="empty">No bookings found.</div>'}
      </div>

      ${totalPages > 1 ? `<div style="display:flex;gap:8px;justify-content:center;margin-top:16px">
        ${page > 1 ? '<button class="tb" id="prevPage">&larr; Prev</button>' : ''}
        <span style="font-size:12px;color:var(--mid);padding:10px">Page ${page} of ${totalPages}</span>
        ${page < totalPages ? '<button class="tb" id="nextPage">Next &rarr;</button>' : ''}
      </div>` : ''}
    `;

    // Wire
    $('#searchBtn')?.addEventListener('click', () => {
      search = $('#searchInp')?.value?.trim() || '';
      studioFilter = $('#studioSel')?.value || '';
      page = 1;
      refresh();
    });
    $('#searchInp')?.addEventListener('keydown', e => { if (e.key === 'Enter') $('#searchBtn')?.click(); });
    $$('[data-open]').forEach(el => el.addEventListener('click', () => openDetail(el.dataset.open)));
    $('#prevPage')?.addEventListener('click', () => { page--; refresh(); });
    $('#nextPage')?.addEventListener('click', () => { page++; refresh(); });
    $('#createBtn')?.addEventListener('click', openCreateForm);
    $('#blockBtn')?.addEventListener('click', openBlockForm);
  }

  async function openDetail(id) {
    const r = await fetch(`/api/admin/booking?id=${encodeURIComponent(id)}`);
    if (!r.ok) return toast('Could not load booking', true);
    const b = await r.json();

    sheet.open(`
      <div style="font-size:18px;font-weight:900;margin:0 0 4px">${esc(b.bookingId)}</div>
      <div class="pm" style="margin:0 0 16px">${esc([b.firstName, b.lastName].filter(Boolean).join(' '))} · ${esc(b.email)}</div>
      <div class="card" style="margin-bottom:12px;padding:12px 16px">
        <div class="row" style="border:none;padding:6px 0"><div class="row-main"><div class="row-sub">Studios</div><div class="row-title" style="font-size:13px">${esc(b.studiosLabel)}</div></div></div>
        <div class="row" style="padding:6px 0"><div class="row-main"><div class="row-sub">Date & time</div><div class="row-title" style="font-size:13px">${esc(b.date)} at ${esc(b.time)}</div></div></div>
        <div class="row" style="padding:6px 0"><div class="row-main"><div class="row-sub">Duration</div><div class="row-title" style="font-size:13px">${esc(b.durationLabel)}${b.extraHours ? ' + ' + b.extraHours + 'h extra' : ''}</div></div></div>
        <div class="row" style="padding:6px 0"><div class="row-main"><div class="row-sub">Amount</div><div class="row-title" style="font-size:13px">${rands(b.amountRands)}</div></div></div>
        <div class="row" style="padding:6px 0"><div class="row-main"><div class="row-sub">Payment</div><span class="pill ${b.paymentStatus==='paid'?'pill--ok':'pill--pend'}">${esc(b.paymentStatus)}</span></div></div>
        <div class="row" style="padding:6px 0"><div class="row-main"><div class="row-sub">Booking status</div><span class="pill ${b.bookingStatus==='confirmed'?'pill--ok':b.bookingStatus==='cancelled'?'pill--no':'pill--pend'}">${esc(b.bookingStatus)}</span></div></div>
        ${b.phone ? `<div class="row" style="padding:6px 0"><div class="row-main"><div class="row-sub">Phone</div><div class="row-title" style="font-size:13px"><a href="tel:${esc(b.phone)}">${esc(b.phone)}</a></div></div></div>` : ''}
        ${b.discountCode ? `<div class="row" style="padding:6px 0"><div class="row-main"><div class="row-sub">Discount code</div><div class="row-title" style="font-size:13px">${esc(b.discountCode)}</div></div></div>` : ''}
        ${b.addons?.length ? `<div class="row" style="padding:6px 0"><div class="row-main"><div class="row-sub">Add-ons</div><div class="row-title" style="font-size:13px">${b.addons.map(a => esc(a)).join(', ')}</div></div></div>` : ''}
      </div>
      <label>Admin notes</label>
      <textarea id="dNotes" class="inp" rows="3" style="width:100%">${esc(b.notes || '')}</textarea>
      <button class="btn btn--sm" id="saveNotes" style="margin-top:8px">Save notes</button>
      ${b.bookingStatus !== 'cancelled' ? '<button class="btn" style="background:var(--red);margin-top:12px" id="cancelBk">Cancel booking</button>' : ''}
      <button class="btn btn--ghost" onclick="document.getElementById('sheet').classList.remove('on')">Close</button>
    `);

    $('#saveNotes')?.addEventListener('click', async () => {
      const r = await fetch(`/api/admin/booking?id=${encodeURIComponent(id)}`, {
        method:'PATCH', headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ notes: $('#dNotes').value }),
      });
      if (!r.ok) return toast('Save failed', true);
      toast('Notes saved');
    });

    $('#cancelBk')?.addEventListener('click', async () => {
      if (!confirm('Cancel this booking? This frees the slot.')) return;
      const r = await fetch(`/api/admin/booking?id=${encodeURIComponent(id)}`, { method:'DELETE' });
      if (!r.ok) return toast('Cancel failed', true);
      toast('Cancelled');
      sheet.close();
      await refresh();
    });
  }

  function openCreateForm() {
    sheet.open(`
      <div style="font-size:16px;font-weight:900;margin-bottom:16px">Create booking</div>
      <label>Studios</label>
      <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;margin-bottom:4px">
        ${STUDIOS.map(s => `<label style="display:flex;align-items:center;gap:7px;font-size:12.5px;white-space:nowrap;text-transform:none;letter-spacing:0;color:var(--white);margin:0"><input type="checkbox" class="cStudio" value="${s.id}" style="flex:none;margin:0"> ${esc(s.label)}</label>`).join('')}
      </div>
      <label>Duration</label>
      <select id="cDur" class="inp">${DURATIONS.map(d => `<option value="${d.id}">${esc(d.label)}</option>`).join('')}</select>
      <div class="two">
        <div><label>Date</label><input id="cDate" type="date" class="inp" value="${new Date().toISOString().slice(0,10)}"></div>
        <div><label>Time</label><select id="cTime" class="inp">${TIMES.map(t => `<option value="${t}" ${t==='09:00'?'selected':''}>${t}</option>`).join('')}</select></div>
      </div>
      <div class="two">
        <div><label>First name</label><input id="cFn" class="inp" placeholder="First name"></div>
        <div><label>Last name</label><input id="cLn" class="inp" placeholder="Last name"></div>
      </div>
      <label>Email</label><input id="cEmail" class="inp" type="email" placeholder="client@example.com">
      <label>Phone</label><input id="cPhone" class="inp" type="tel" placeholder="+27 ...">
      <div id="pricePreview" style="margin-top:16px"></div>
      <button class="btn" id="calcBtn" style="margin-top:12px">Calculate price</button>
      <button class="btn btn--ghost" onclick="document.getElementById('sheet').classList.remove('on')">Cancel</button>
    `);

    $('#calcBtn')?.addEventListener('click', async () => {
      const studios = [...document.querySelectorAll('.cStudio:checked')].map(c => c.value);
      if (!studios.length) return toast('Select at least one studio', true);
      const body = {
        studios,
        duration: $('#cDur').value,
        date: $('#cDate').value,
        time: $('#cTime').value,
        extraHours: 0,
      };
      const r = await fetch('/api/admin/calc-price', {
        method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(body),
      });
      if (!r.ok) return toast('Price calc failed', true);
      const p = await r.json();
      $('#pricePreview').innerHTML = `
        <div class="card" style="padding:14px 18px">
          <div style="font-size:10px;font-weight:900;letter-spacing:1.6px;text-transform:uppercase;color:var(--mid);margin-bottom:8px">Calculated price</div>
          <div style="font-size:28px;font-weight:900;font-style:italic">${rands(p.subtotal)}</div>
          <div style="font-size:11px;color:var(--mid);margin-top:6px">Studio ${rands(p.studioTotal)}${p.surcharge ? ' + surcharge ' + rands(p.surcharge) : ''}</div>
        </div>`;
    });
  }

  /**
   * Block a studio — internal production, portfolio shoots, maintenance.
   * Writes through POST /api/admin/slots, which already existed and which the
   * calendar already draws; there was simply no way to create one from the app.
   */
  function openBlockForm() {
    const today = new Date().toISOString().slice(0, 10);
    sheet.open(`
      <div style="font-size:16px;font-weight:900;margin-bottom:4px">Block a studio</div>
      <div class="pm" style="margin:0 0 16px">Takes the studio off sale. No client, no invoice.</div>

      <label>Studio</label>
      <select id="bStudio" class="inp">${STUDIOS.map(s => `<option value="${s.id}">${esc(s.label)}</option>`).join('')}</select>

      <label>Date</label>
      <input id="bDate" type="date" class="inp" value="${today}">

      <label>How much of the day</label>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:4px">
        <label style="display:flex;align-items:center;gap:7px;font-size:12.5px;white-space:nowrap;text-transform:none;letter-spacing:0;color:var(--white);margin:0"><input type="radio" name="bScope" value="full_day" checked style="flex:none;margin:0"> Full day</label>
        <label style="display:flex;align-items:center;gap:7px;font-size:12.5px;white-space:nowrap;text-transform:none;letter-spacing:0;color:var(--white);margin:0"><input type="radio" name="bScope" value="time_slot" style="flex:none;margin:0"> Part of the day</label>
      </div>

      <div id="bSlotFields" class="two" style="display:none">
        <div><label>Start</label><select id="bTime" class="inp">${TIMES.map(t => `<option value="${t}" ${t==='09:00'?'selected':''}>${t}</option>`).join('')}</select></div>
        <div><label>Length</label><select id="bDur" class="inp">${DURATIONS.map(d => `<option value="${d.id}">${esc(d.label)}</option>`).join('')}</select></div>
      </div>

      <label>Reason</label>
      <input id="bReason" class="inp" placeholder="e.g. Portfolio / content production" value="Portfolio / content production">

      <div id="bExisting" style="margin-top:14px"></div>
      <div id="bWarn" style="margin-top:12px"></div>

      <button class="btn" id="bSave" style="margin-top:12px;background:var(--red)">Block studio</button>
      <button class="btn btn--ghost" onclick="document.getElementById('sheet').classList.remove('on')">Cancel</button>
    `);

    const scopeInputs = [...document.querySelectorAll('input[name="bScope"]')];
    const syncScope = () => {
      const slot = scopeInputs.find(i => i.checked)?.value === 'time_slot';
      $('#bSlotFields').style.display = slot ? '' : 'none';
    };
    scopeInputs.forEach(i => i.addEventListener('change', syncScope));
    syncScope();

    async function showExisting() {
      const studio = $('#bStudio').value, date = $('#bDate').value;
      if (!studio || !date) return;
      try {
        const r = await fetch(`/api/admin/slots?studio=${encodeURIComponent(studio)}&date=${encodeURIComponent(date)}`);
        if (!r.ok) return;
        const { blocks = [] } = await r.json();
        $('#bExisting').innerHTML = blocks.length ? `
          <div style="font-size:10px;font-weight:900;letter-spacing:1.6px;text-transform:uppercase;color:var(--mid);margin-bottom:6px">Already blocked that day</div>
          ${blocks.map(b => `<div class="row" style="padding:8px 0">
            <div class="row-main">
              <div class="row-title" style="font-size:13px">${b.scope === 'full_day' ? 'Full day' : esc(b.time || '')}</div>
              <div class="row-sub">${esc(b.reason || 'No reason given')}</div>
            </div>
            <button class="tb" data-unblock="${esc(b.blockId)}">Remove</button>
          </div>`).join('')}` : '';
        $$('[data-unblock]').forEach(btn => btn.addEventListener('click', async () => {
          if (!confirm('Remove this block? The studio goes back on sale.')) return;
          const d = await fetch(`/api/admin/slots?blockId=${encodeURIComponent(btn.dataset.unblock)}`, { method: 'DELETE' });
          if (!d.ok) return toast('Could not remove block', true);
          toast('Block removed');
          showExisting();
        }));
      } catch { /* listing is a convenience, not a gate */ }
    }
    $('#bStudio').addEventListener('change', showExisting);
    $('#bDate').addEventListener('change', showExisting);
    showExisting();

    $('#bSave')?.addEventListener('click', async () => {
      const scope = scopeInputs.find(i => i.checked)?.value || 'full_day';
      const body = {
        studio: $('#bStudio').value,
        date:   $('#bDate').value,
        scope,
        reason: $('#bReason').value.trim(),
      };
      if (scope === 'time_slot') { body.time = $('#bTime').value; body.duration = $('#bDur').value; }
      if (!body.date) return toast('Pick a date', true);

      const btn = $('#bSave');
      btn.disabled = true; btn.textContent = 'Blocking\u2026';
      try {
        const r = await fetch('/api/admin/slots', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) { toast(data.error || 'Could not block', true); return; }

        // The API blocks regardless, but it tells us when a paid booking is
        // already sitting in that window. That has to be said out loud.
        const clash = data.block?.confirmedConflicts || [];
        if (clash.length) {
          $('#bWarn').innerHTML = `<div class="card" style="padding:12px 16px;border-color:var(--red)">
            <div style="font-size:12px;font-weight:800;color:var(--red);margin-bottom:4px">Blocked, but ${clash.length} confirmed booking${clash.length>1?'s':''} already sits in that window</div>
            <div style="font-size:11.5px;color:var(--mid)">${clash.map(c => esc(c.bookingId) + ' at ' + esc(c.time)).join(', ')} \u2014 the client still has it. Move or cancel it.</div>
          </div>`;
          toast('Blocked \u2014 check the clash warning', true);
        } else {
          toast('Studio blocked');
          sheet.close();
        }
        showExisting();
      } finally {
        btn.disabled = false; btn.textContent = 'Block studio';
      }
    });
  }

  async function refresh() {
    host.innerHTML = '<div class="row-sub">Loading…</div>';
    try { await load(); paint(); }
    catch (e) { host.innerHTML = `<div class="empty">Could not load bookings.<br><span style="color:var(--dim);font-size:12px">${esc(e.message)}</span></div>`; }
  }

  await refresh();
}
