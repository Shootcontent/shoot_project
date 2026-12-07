/**
 * Studio Booking — staff self-service.
 *
 * Two paths from one screen:
 *   CLIENT BOOKING  — quote → lock → payment link → client pays → confirmed
 *   PORTFOLIO       — allowance check → ops.studio_bookings → block via staff-slots → confirmed
 *
 * Client bookings use the existing admin quote flow (createQuote → lockQuoteSlots → createPaymentRequest).
 * Portfolio bookings use the staff-slots endpoint which checks both bookings and blocks before writing.
 *
 * Auto-approve: Mon–Thu 08:00–13:00 (off-peak). Everything else goes to Elad.
 */
import { app, can } from '../app.js';
import { $, $$, esc, toast, sheet, rands } from '../ui.js';

const STUDIOS = [
  { id:'curve',   label:'The Curve' },
  { id:'studio1', label:'Studio One' },
  { id:'pool',    label:'The Pool' },
];
const DURATIONS = [
  { id:'90min',   label:'90 min',             hrs: 1.5 },
  { id:'2hrs',    label:'2 hours',            hrs: 2 },
  { id:'3hrs',    label:'3 hours',            hrs: 3 },
  { id:'halfday', label:'Half day (5 hrs)',   hrs: 5 },
  { id:'fullday', label:'Full day (10 hrs)',  hrs: 10 },
];
const TIMES = Array.from({ length: 26 }, (_, i) => {
  const h = Math.floor(i / 2) + 7;
  const m = i % 2 === 0 ? '00' : '30';
  return `${String(h).padStart(2,'0')}:${m}`;
});

const ymd = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;

/** Mon–Thu 08:00–13:00 is off-peak and auto-approved. */
function isOffPeak(date, time) {
  const d = new Date(date + 'T12:00:00');
  const dow = d.getDay(); // 0=Sun, 1=Mon...
  if (dow < 1 || dow > 4) return false;
  const [hh, mm] = time.split(':').map(Number);
  const mins = hh * 60 + mm;
  return mins >= 480 && mins < 780; // 08:00 – 13:00
}

function ensureStyles() {
  if ($('#stu-css')) return;
  const el = document.createElement('style');
  el.id = 'stu-css';
  el.textContent = `
  .stu-tabs{display:flex;gap:0;margin-bottom:22px;border:1px solid var(--border);border-radius:10px;overflow:hidden}
  .stu-tab{flex:1;padding:14px 10px;text-align:center;font-size:12px;font-weight:900;
           letter-spacing:1.2px;text-transform:uppercase;cursor:pointer;background:transparent;
           color:var(--mid);border:none;transition:background .15s,color .15s}
  .stu-tab.on{background:var(--lime);color:#000}
  .stu-form{max-width:520px}
  .stu-form label{display:block;font-size:10px;font-weight:900;letter-spacing:1.4px;
                  text-transform:uppercase;color:var(--mid);margin:16px 0 6px}
  .stu-form label:first-child{margin-top:0}
  .stu-row{display:grid;grid-template-columns:1fr 1fr;gap:10px}
  .stu-result{margin-top:22px;padding:18px;background:var(--g850);border:1px solid var(--border);border-radius:13px}
  .stu-verdict{font-size:13px;line-height:1.6;margin-top:8px}
  .stu-link{word-break:break-all;font-size:12px;padding:12px;background:var(--g900);
            border:1px solid var(--border);border-radius:8px;margin-top:10px;
            font-family:ui-monospace,monospace;user-select:all}
  .stu-hist{margin-top:28px}
  .stu-hist-row{display:flex;gap:12px;align-items:center;padding:12px 0;border-bottom:1px solid var(--border)}
  .stu-hist-row:last-child{border-bottom:none}
  `;
  document.head.appendChild(el);
}

export async function renderStudio(host) {
  ensureStyles();
  let mode = 'client'; // 'client' or 'portfolio'

  const canClient = can('manager');

  function paint() {
    // Casual/staff only see portfolio; managers+ see both tabs
    if (!canClient) mode = 'portfolio';

    host.innerHTML = `
      ${canClient ? `<div class="stu-tabs">
        <button class="stu-tab ${mode==='client'?'on':''}" data-mode="client">Client booking</button>
        <button class="stu-tab ${mode==='portfolio'?'on':''}" data-mode="portfolio">Portfolio (own work)</button>
      </div>` : ''}
      <div id="stuBody"></div>`;

    $$('.stu-tab').forEach(b => b.addEventListener('click', () => {
      mode = b.dataset.mode;
      paint();
    }));

    if (mode === 'client') paintClient();
    else paintPortfolio();
  }

  /* ═══════════════════════════════════════════════════════════════════
   * CLIENT BOOKING
   * ═══════════════════════════════════════════════════════════════════ */
  function paintClient() {
    const body = $('#stuBody');
    body.innerHTML = `
      <div class="stu-form">
        <label>Studio</label>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          ${STUDIOS.map(s => `<label style="display:flex;align-items:center;gap:6px;font-size:13px;text-transform:none;letter-spacing:0;color:var(--white);margin:0;cursor:pointer">
            <input type="checkbox" class="cStudio" value="${s.id}"> ${esc(s.label)}</label>`).join('')}
        </div>

        <div class="stu-row">
          <div><label>Date</label><input id="cDate" type="date" class="inp" value="${ymd(new Date())}"></div>
          <div><label>Time</label><select id="cTime" class="inp">${TIMES.map(t => `<option value="${t}" ${t==='09:00'?'selected':''}>${t}</option>`).join('')}</select></div>
        </div>

        <label>Duration</label>
        <select id="cDur" class="inp">${DURATIONS.map(d => `<option value="${d.id}">${esc(d.label)}</option>`).join('')}</select>

        <div id="priceBox" style="margin-top:16px"></div>

        <button class="btn btn--sm" id="calcBtn" style="margin-top:14px">Check price</button>

        <div style="margin-top:22px;border-top:1px solid var(--border);padding-top:18px">
          <label>Client first name</label><input id="cFn" class="inp" placeholder="First name">
          <label>Client last name</label><input id="cLn" class="inp" placeholder="Last name">
          <label>Client email</label><input id="cEmail" class="inp" type="email" placeholder="client@example.com">
          <label>Client phone</label><input id="cPhone" class="inp" type="tel" placeholder="+27 ...">
          <label>Notes for client</label><textarea id="cNotes" class="inp" rows="3" placeholder="What's included, special instructions..."></textarea>
        </div>

        <button class="btn" id="sendBtn" style="margin-top:16px;background:var(--lime);color:#000;border-color:var(--lime)">Create quote & send payment link</button>
        <div id="clientResult"></div>
      </div>`;

    $('#calcBtn').addEventListener('click', calcPrice);
    $('#sendBtn').addEventListener('click', sendClientBooking);
  }

  async function calcPrice() {
    const studios = [...document.querySelectorAll('.cStudio:checked')].map(c => c.value);
    if (!studios.length) return toast('Select at least one studio', true);
    const body = {
      studios,
      duration: $('#cDur').value,
      date: $('#cDate').value,
      time: $('#cTime').value,
      extraHours: 0,
    };
    try {
      const r = await fetch('/api/admin/calc-price', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!r.ok) { toast('Price calculation failed', true); return; }
      const p = await r.json();
      $('#priceBox').innerHTML = `
        <div class="stu-result">
          <div style="font-size:10px;font-weight:900;letter-spacing:1.6px;text-transform:uppercase;color:var(--mid);margin-bottom:8px">Calculated price</div>
          <div style="font-size:28px;font-weight:900;font-style:italic">${rands(p.subtotal)}</div>
          <div style="font-size:11px;color:var(--mid);margin-top:6px">Studio ${rands(p.studioTotal)}${p.surcharge ? ' + surcharge ' + rands(p.surcharge) : ''}</div>
        </div>`;
    } catch (e) {
      toast(e.message || 'Price check failed', true);
    }
  }

  async function sendClientBooking() {
    const studios = [...document.querySelectorAll('.cStudio:checked')].map(c => c.value);
    const duration = $('#cDur').value;
    const date = $('#cDate').value;
    const time = $('#cTime').value;
    const firstName = $('#cFn').value.trim();
    const lastName = $('#cLn').value.trim();
    const email = $('#cEmail').value.trim();
    const phone = $('#cPhone').value.trim();
    const clientNotes = $('#cNotes').value.trim();

    if (!studios.length) return toast('Select at least one studio', true);
    if (!firstName || !email) return toast('Client name and email are required', true);
    if (!date || !time) return toast('Date and time are required', true);

    const btn = $('#sendBtn');
    btn.disabled = true;
    btn.textContent = 'Creating...';

    try {
      // 1. Get the calculated price
      const priceRes = await fetch('/api/admin/calc-price', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ studios, duration, date, time, extraHours: 0 }),
      });
      if (!priceRes.ok) throw new Error('Could not calculate price');
      const price = await priceRes.json();

      // 2. Create the quote
      const quoteRes = await fetch('/api/admin/quotes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          studios, duration, date, time,
          firstName, lastName, email, phone,
          customPriceCents: price.subtotalCents,
          clientNotes,
        }),
      });
      if (!quoteRes.ok) throw new Error((await quoteRes.json()).error || 'Could not create quote');
      const { quote } = await quoteRes.json();

      // 3. Send payment request (locks slots + sends email)
      const sendRes = await fetch(`/api/admin/quote?id=${encodeURIComponent(quote.quoteId)}&action=send-payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expiresInHours: 48 }),
      });
      if (!sendRes.ok) throw new Error((await sendRes.json()).error || 'Could not send payment link');
      const { token } = await sendRes.json();

      // 4. Write ops.jobs row to credit this staff member
      try {
        await app.sb.from('jobs').insert({
          staff_id: app.me.id,
          sourced_by: app.me.id,
          delivered_by: app.me.id,
          booking_ref: quote.quoteId,
          job_type: 'client_booking',
          description: `${studios.map(s => STUDIOS.find(x=>x.id===s)?.label || s).join(' + ')} · ${duration} · ${date}`,
          status: 'pending_payment',
        });
      } catch {
        // jobs table may not exist yet — don't block the booking
      }

      const payLink = `${location.protocol}//${location.host}/pay.html?token=${token}`;

      $('#clientResult').innerHTML = `
        <div class="stu-result" style="margin-top:16px">
          <div style="font-size:10px;font-weight:900;letter-spacing:1.6px;text-transform:uppercase;color:var(--green);margin-bottom:8px">Payment link sent</div>
          <div style="font-size:14px;font-weight:700;margin-bottom:6px">${esc(firstName)} ${esc(lastName)} · ${rands(price.subtotal)}</div>
          <div style="font-size:11px;color:var(--mid)">Email sent to ${esc(email)}</div>
          <div class="stu-link">${esc(payLink)}</div>
          <button class="btn btn--sm" id="copyLink" style="margin-top:10px">Copy link</button>
        </div>`;

      $('#copyLink')?.addEventListener('click', () => {
        navigator.clipboard.writeText(payLink).then(() => toast('Copied'));
      });

      toast('Quote created and payment link sent');
    } catch (e) {
      toast(e.message || 'Something went wrong', true);
      $('#clientResult').innerHTML = `<div style="color:var(--red);font-size:13px;margin-top:12px">${esc(e.message)}</div>`;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Create quote & send payment link';
    }
  }

  /* ═══════════════════════════════════════════════════════════════════
   * PORTFOLIO BOOKING (own work)
   * ═══════════════════════════════════════════════════════════════════ */
  function paintPortfolio() {
    const body = $('#stuBody');
    body.innerHTML = `
      <div class="stu-form">
        <label>Studio</label>
        <select id="pStudio" class="inp">
          ${STUDIOS.map(s => `<option value="${s.id}">${esc(s.label)}</option>`).join('')}
        </select>

        <div class="stu-row">
          <div><label>Date</label><input id="pDate" type="date" class="inp" value="${ymd(new Date())}"></div>
          <div><label>Time</label><select id="pTime" class="inp">${TIMES.map(t => `<option value="${t}" ${t==='09:00'?'selected':''}>${t}</option>`).join('')}</select></div>
        </div>

        <label>Duration</label>
        <select id="pDur" class="inp">${DURATIONS.map(d => `<option value="${d.id}">${esc(d.label)}</option>`).join('')}</select>

        <div id="allowanceBox" style="margin-top:16px"></div>

        <button class="btn" id="checkBtn" style="margin-top:14px">Check availability & allowance</button>
        <button class="btn" id="bookBtn" style="margin-top:10px;background:var(--lime);color:#000;border-color:var(--lime);display:none">Book this slot</button>

        <div id="portfolioResult"></div>
      </div>

      <div class="stu-hist" id="myBookings"></div>`;

    $('#checkBtn').addEventListener('click', checkPortfolio);
    $('#bookBtn').addEventListener('click', bookPortfolio);

    loadMyBookings();
  }

  async function checkPortfolio() {
    const studio = $('#pStudio').value;
    const date = $('#pDate').value;
    const time = $('#pTime').value;
    const duration = $('#pDur').value;
    const box = $('#allowanceBox');
    const bookBtn = $('#bookBtn');
    bookBtn.style.display = 'none';

    if (!date || !time) return toast('Pick a date and time', true);

    box.innerHTML = '<div style="color:var(--mid);font-size:12px">Checking...</div>';

    try {
      // 1. Check slot availability via staff-slots endpoint
      const slotRes = await fetch('/api/staff-slots', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${app.token}` },
        body: JSON.stringify({ action: 'check', studio, date, time, duration }),
      });
      const slotData = await slotRes.json();

      if (!slotRes.ok) {
        box.innerHTML = `
          <div class="stu-result">
            <div style="color:var(--red);font-weight:900;margin-bottom:6px">Slot unavailable</div>
            <div class="stu-verdict">${esc(slotData.error || 'That slot is taken.')}</div>
            ${slotData.conflicts ? `<div style="font-size:11px;color:var(--mid);margin-top:8px">
              ${slotData.conflicts.map(c => `${esc(c.kind)} ${esc(c.from)}–${esc(c.to)}`).join('<br>')}
            </div>` : ''}
          </div>`;
        return;
      }

      // 2. Check allowance via Supabase RPC
      let allowanceHtml = '';
      try {
        const { data: allow, error } = await app.sb.rpc('allowance_check', {
          p_staff_id: app.me.id,
          p_date: date,
          p_duration: duration,
        });
        if (!error && allow?.length) {
          const a = allow[0];
          const color = a.verdict === 'ok' ? 'var(--green)'
                      : a.verdict === 'untracked' ? 'var(--mid)'
                      : a.verdict === 'over_block' ? 'var(--red)'
                      : 'var(--amber)';
          allowanceHtml = `
            <div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border)">
              <div style="font-size:10px;font-weight:900;letter-spacing:1.4px;text-transform:uppercase;color:${color};margin-bottom:6px">Allowance</div>
              <div class="stu-verdict">${esc(a.message)}</div>
              ${a.allowed != null ? `<div style="font-size:11px;color:var(--mid);margin-top:6px">${a.used} of ${a.allowed} hours used this month</div>` : ''}
            </div>`;
        }
      } catch {
        // allowance_check may not exist yet — proceed without it
      }

      const offPeak = isOffPeak(date, time);

      box.innerHTML = `
        <div class="stu-result">
          <div style="color:var(--green);font-weight:900;margin-bottom:6px">Slot available</div>
          <div class="stu-verdict">
            ${esc(STUDIOS.find(s=>s.id===studio)?.label)} · ${esc(date)} at ${esc(time)} · ${esc(DURATIONS.find(d=>d.id===duration)?.label)}
          </div>
          <div style="font-size:11px;margin-top:8px;color:${offPeak ? 'var(--green)' : 'var(--amber)'}">
            ${offPeak ? 'Off-peak — will be auto-approved' : 'Peak time — needs Elad to approve'}
          </div>
          ${allowanceHtml}
        </div>`;

      bookBtn.style.display = '';
    } catch (e) {
      box.innerHTML = `<div style="color:var(--red);font-size:13px">${esc(e.message || 'Check failed')}</div>`;
    }
  }

  async function bookPortfolio() {
    const studio = $('#pStudio').value;
    const date = $('#pDate').value;
    const time = $('#pTime').value;
    const duration = $('#pDur').value;
    const btn = $('#bookBtn');
    const result = $('#portfolioResult');
    const offPeak = isOffPeak(date, time);

    btn.disabled = true;
    btn.textContent = 'Booking...';

    try {
      // 1. Block the slot via staff-slots
      const blockRes = await fetch('/api/staff-slots', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${app.token}` },
        body: JSON.stringify({
          action: 'block',
          studio, date, time, duration,
          reason: `Portfolio: ${app.me.preferred_name || app.me.full_name}`,
          blockedBy: `staff:${app.me.id}`,
        }),
      });
      const blockData = await blockRes.json();

      if (!blockRes.ok) {
        throw new Error(blockData.error || 'Could not block that slot');
      }

      const blockId = blockData.blockId;

      // 2. Insert ops.studio_bookings
      const status = offPeak ? 'confirmed' : 'pending';
      try {
        const { error } = await app.sb.from('studio_bookings').insert({
          staff_id: app.me.id,
          studio,
          booking_date: date,
          start_time: time,
          duration,
          is_personal: true,
          status,
          block_id: blockId,
          notes: `Booked via staff app${offPeak ? ' (auto-approved off-peak)' : ''}`,
        });
        if (error) throw error;
      } catch (dbErr) {
        // If DB insert fails, release the block
        await fetch('/api/staff-slots', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${app.token}` },
          body: JSON.stringify({ action: 'release', blockId, blockedBy: `staff:${app.me.id}` }),
        }).catch(() => {});
        throw new Error(dbErr.message || 'Could not save booking');
      }

      result.innerHTML = `
        <div class="stu-result" style="margin-top:16px">
          <div style="color:var(--green);font-weight:900;margin-bottom:6px">
            ${offPeak ? 'Booked and confirmed' : 'Booked — awaiting approval'}
          </div>
          <div class="stu-verdict">
            ${esc(STUDIOS.find(s=>s.id===studio)?.label)} · ${esc(date)} at ${esc(time)} · ${esc(DURATIONS.find(d=>d.id===duration)?.label)}
          </div>
          ${!offPeak ? '<div style="font-size:11px;color:var(--amber);margin-top:8px">Elad will confirm or decline this booking.</div>' : ''}
        </div>`;

      toast(offPeak ? 'Booked and confirmed' : 'Booked — pending approval');
      loadMyBookings();
    } catch (e) {
      toast(e.message || 'Booking failed', true);
      result.innerHTML = `<div style="color:var(--red);font-size:13px;margin-top:12px">${esc(e.message)}</div>`;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Book this slot';
    }
  }

  async function loadMyBookings() {
    const el = $('#myBookings');
    if (!el) return;

    try {
      const { data, error } = await app.sb
        .from('studio_bookings')
        .select('*')
        .eq('staff_id', app.me.id)
        .eq('is_personal', true)
        .order('booking_date', { ascending: false })
        .limit(10);

      if (error || !data?.length) {
        el.innerHTML = '';
        return;
      }

      el.innerHTML = `
        <div class="sect">Your recent portfolio bookings</div>
        <div class="card" style="padding:4px 18px">
          ${data.map(b => `
            <div class="stu-hist-row">
              <div style="flex:1;min-width:0">
                <div style="font-weight:900;font-size:13px">${esc(STUDIOS.find(s=>s.id===b.studio)?.label || b.studio)}</div>
                <div style="font-size:11px;color:var(--mid);margin-top:3px">${esc(b.booking_date)} at ${esc(b.start_time)} · ${esc(DURATIONS.find(d=>d.id===b.duration)?.label || b.duration)}</div>
              </div>
              <span class="pill ${b.status==='confirmed'?'pill--ok':b.status==='cancelled'?'pill--no':'pill--pend'}">${esc(b.status)}</span>
              ${b.status !== 'cancelled' && b.status !== 'confirmed' ? '' : ''}
              ${b.status === 'pending' || b.status === 'confirmed' ? `<button class="tb" data-cancel-id="${esc(b.id)}" data-cancel-block="${esc(b.block_id || '')}" style="font-size:10px;color:var(--red)">Cancel</button>` : ''}
            </div>`).join('')}
        </div>`;

      $$('[data-cancel-id]').forEach(btn => btn.addEventListener('click', async () => {
        if (!confirm('Cancel this booking? The slot goes back on sale.')) return;
        const id = btn.dataset.cancelId;
        const blockId = btn.dataset.cancelBlock;

        try {
          // Release the block
          if (blockId) {
            await fetch('/api/staff-slots', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${app.token}` },
              body: JSON.stringify({ action: 'release', blockId, blockedBy: `staff:${app.me.id}` }),
            });
          }
          // Update status
          await app.sb.from('studio_bookings').update({ status: 'cancelled' }).eq('id', id);
          toast('Booking cancelled');
          loadMyBookings();
        } catch (e) {
          toast(e.message || 'Could not cancel', true);
        }
      }));
    } catch {
      // studio_bookings table may not exist yet
      el.innerHTML = '';
    }
  }

  paint();
}
