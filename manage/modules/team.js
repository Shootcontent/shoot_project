/**
 * Team — the one module that is actually built.
 *
 * Staff see their own day: clock in, their leave, team messages, their tasks.
 * Owners and managers additionally approve leave and post messages.
 * Nothing here ever shows one staff member another's leave, pay or punches —
 * that is enforced in the database by RLS, not by hiding buttons.
 */
import { app, can } from '../app.js';
import { $, $$, esc, toast, sheet, fmtTime, fmtDate, dur, initials, today, cap } from '../ui.js';

const TABS = [
  { id:'day',     label:'Your day' },
  { id:'studios', label:'In studio' },
  { id:'leave',   label:'Leave' },
  { id:'msg',     label:'Messages' },
  { id:'tasks',   label:'Tasks' },
];

export async function renderTeam(host) {
  host.innerHTML = `
    <div class="btn-row" id="tabs" style="margin:0 0 20px">
      ${TABS.map((t,i) => `<button class="btn btn--sm ${i?'btn--ghost':''}" data-tab="${t.id}">${esc(t.label)}</button>`).join('')}
    </div>
    <div id="pane"></div>`;

  let timer = null;
  const panes = { day: paintDay, studios: paintStudios, leave: paintLeave, msg: paintMsg, tasks: paintTasks };

  async function show(id) {
    $$('#tabs [data-tab]').forEach(b =>
      b.classList.toggle('btn--ghost', b.dataset.tab !== id));
    clearInterval(timer); timer = null;
    timer = await panes[id]($('#pane'));
  }
  $$('#tabs [data-tab]').forEach(b => b.addEventListener('click', () => show(b.dataset.tab)));
  await show('day');

  return () => clearInterval(timer);   // cleanup when the shell routes away
}

// ══ YOUR DAY ═══════════════════════════════════════════════════════════
async function paintDay(el) {
  el.innerHTML = `
    <button class="clock" id="clockBtn">
      <div class="clock-state" id="clockState">—</div>
      <div class="clock-action" id="clockAction">Clock In</div>
      <div class="clock-meta" id="clockMeta"></div>
    </button>
    <div id="pinned"></div>
    <div class="sect">On site now</div>
    <div class="card" id="onSite"><div class="row-sub">Loading…</div></div>
    <div class="sect">Due today</div>
    <div class="card" id="dayTasks"><div class="row-sub">Loading…</div></div>`;

  let open = null, tick = null;

  const paint = () => {
    const btn = $('#clockBtn');
    clearInterval(tick);
    if (open) {
      btn.classList.add('clock--in');
      $('#clockState').textContent  = 'On site since ' + fmtTime(open.clock_in);
      $('#clockAction').textContent = 'Clock Out';
      const run = () => $('#clockMeta').textContent =
        dur(Math.floor((Date.now() - new Date(open.clock_in)) / 60000));
      run(); tick = setInterval(run, 30000);
    } else {
      btn.classList.remove('clock--in');
      $('#clockState').textContent  = 'Not clocked in';
      $('#clockAction').textContent = 'Clock In';
      $('#clockMeta').textContent   = '';
    }
  };

  const { data: op } = await app.sb.from('punches').select('*')
    .eq('staff_id', app.me.id).is('clock_out', null)
    .order('clock_in', { ascending:false }).limit(1);
  open = op?.[0] || null;
  paint();

  $('#clockBtn').addEventListener('click', async () => {
    const btn = $('#clockBtn'); btn.disabled = true;
    try {
      if (open) {
        const { error } = await app.sb.from('punches')
          .update({ clock_out: new Date().toISOString() }).eq('id', open.id);
        if (error) throw error;
        open = null; toast('Clocked out. Have a good one.');
      } else {
        const { data, error } = await app.sb.from('punches')
          .insert({ staff_id: app.me.id }).select().single();
        if (error) throw error;
        open = data; toast('Clocked in.');
      }
      paint(); loadOnSite();
    } catch (e) { toast(e.message || 'Could not record that', true); }
    finally { btn.disabled = false; }
  });

  async function loadOnSite() {
    const { data } = await app.sb.from('on_site').select('*');
    $('#onSite').innerHTML = data?.length ? data.map(p => `
      <div class="row">
        <div class="avatar">${esc(initials(p.full_name))}</div>
        <div class="row-main">
          <div class="row-title">${esc(p.preferred_name || p.full_name)}</div>
          <div class="row-sub">Since ${fmtTime(p.clock_in)} · ${dur(p.minutes_so_far)}</div>
        </div>
        <div class="dot"></div>
      </div>`).join('') : '<div class="row-sub">Nobody is clocked in.</div>';
  }
  await loadOnSite();

  const { data: pin } = await app.sb.from('broadcasts').select('*')
    .eq('pinned', true).order('posted_at', { ascending:false }).limit(1);
  $('#pinned').innerHTML = pin?.length ? `
    <div class="card card--lime" style="margin-top:16px">
      <div class="row-title">${esc(pin[0].title)}</div>
      <div style="margin-top:7px;font-size:13.5px;line-height:1.55">${esc(pin[0].body).replace(/\n/g,'<br>')}</div>
    </div>` : '';

  const { data: tasks } = await app.sb.from('tasks').select('*')
    .in('status', ['open','in_progress']).lte('due_date', today())
    .order('priority');
  const mine = (tasks || []).filter(t => t.assigned_to === app.me.id || t.assigned_to == null);
  $('#dayTasks').innerHTML = mine.length ? mine.map(taskRow).join('')
    : '<div class="row-sub">Nothing due today.</div>';

  return tick;
}

// ══ IN STUDIO ═════════════════════════════════════════════════════════
async function paintStudios(el) {
  el.innerHTML = `
    <div class="sect">In the studios today</div>
    <div class="card" id="studioList"><div class="row-sub">Loading…</div></div>`;

  try {
    const r = await fetch('/api/admin/today-bookings');
    if (!r.ok) throw new Error('Could not load bookings');
    const { bookings } = await r.json();

    const confirmed = (bookings || []).filter(b => b.status !== 'cancelled');
    confirmed.sort((a, b) => (a.time || '').localeCompare(b.time || ''));

    if (!confirmed.length) {
      $('#studioList').innerHTML = '<div class="row-sub">No bookings today.</div>';
      return null;
    }

    const payLabel = b => {
      const ps = b.paymentStatus || '';
      if (ps === 'paid' || ps === 'paid_full_discount') return 'paid';
      if (b.amountRands === 0) return 'free';
      if (ps === 'pending') return 'deposit outstanding';
      return ps || 'unknown';
    };

    const chase = b => payLabel(b) === 'deposit outstanding';

    $('#studioList').innerHTML = confirmed.map(b => {
      const durLabel = b.packageName || b.duration || '';
      const studioLine = esc(b.studiosLabel || 'Studio') + (durLabel ? ' \u00b7 ' + esc(durLabel) : '');
      const clientLine = esc(b.name || 'Unknown') + ' \u00b7 ' + esc(payLabel(b));
      const timeStr = b.time || '—';
      const isChase = chase(b);
      return `
        <div class="row" style="align-items:flex-start;padding:14px 0;border-bottom:1px solid rgba(255,255,255,.06)">
          <div class="row-main" style="min-width:0">
            <div class="row-title" style="font-weight:700">${studioLine}</div>
            <div class="row-sub">${clientLine}</div>
          </div>
          <div style="text-align:right;flex-shrink:0;padding-left:12px">
            <div style="font-weight:700;font-size:15px">${esc(timeStr)}</div>
            ${isChase ? '<div style="color:var(--warn,#f59e0b);font-weight:700;font-size:12px;margin-top:2px">CHASE</div>' : ''}
          </div>
        </div>`;
    }).join('');
  } catch (e) {
    console.error('[team/studios]', e);
    $('#studioList').innerHTML = `<div class="row-sub">Could not load today\u2019s bookings.</div>`;
  }

  return null;
}

// ══ LEAVE ══════════════════════════════════════════════════════════════
async function paintLeave(el) {
  el.innerHTML = `
    <div class="card">
      <div style="display:flex;align-items:flex-end;gap:14px">
        <div style="font-size:60px;font-weight:900;font-style:italic;letter-spacing:-3px;line-height:.85;color:var(--lime)" id="balNum">—</div>
        <div style="font-size:13px;color:var(--mid);padding-bottom:7px">days<br>annual leave</div>
      </div>
      <div class="row-sub" id="balNote" style="margin-top:14px"></div>
    </div>
    <button class="btn" id="reqBtn">Request leave</button>
    <div class="sect">Your requests</div>
    <div class="card" id="leaveList"><div class="row-sub">Loading…</div></div>
    ${can('owner') ? '<div class="sect">Awaiting your decision</div><div class="card" id="approveList"></div>' : ''}`;

  await load();

  async function load() {
    const { data: bal } = await app.sb.from('leave_balance').select('*')
      .eq('staff_id', app.me.id).eq('leave_type','annual').maybeSingle();
    $('#balNum').textContent = bal ? Number(bal.balance).toFixed(1) : '—';
    $('#balNote').textContent = bal
      ? `${Number(bal.accrued_days).toFixed(1)} accrued, ${Number(bal.days_taken).toFixed(1)} taken. Accrues at 15 working days a year on a 5-day week.`
      : 'No opening balance set yet — ask Elad to add one.';

    const { data: mine } = await app.sb.from('leave_requests').select('*')
      .eq('staff_id', app.me.id).order('start_date', { ascending:false }).limit(20);
    $('#leaveList').innerHTML = mine?.length ? mine.map(r => `
      <div class="row">
        <div class="row-main">
          <div class="row-title">${esc(cap(r.leave_type))} · ${r.days} day${r.days==1?'':'s'}</div>
          <div class="row-sub">${fmtDate(r.start_date)} – ${fmtDate(r.end_date)}${r.decision_note ? ' · ' + esc(r.decision_note) : ''}</div>
        </div>
        <span class="pill pill--${r.status==='approved'?'ok':r.status==='declined'?'no':'pend'}">${esc(r.status)}</span>
      </div>`).join('') : '<div class="row-sub">No requests yet.</div>';

    if (can('owner')) {
      const { data: pend } = await app.sb.from('leave_requests')
        .select('*, staff:staff_id(full_name,preferred_name)')
        .eq('status','pending').order('start_date');
      $('#approveList').innerHTML = pend?.length ? pend.map(r => `
        <div class="row">
          <div class="row-main">
            <div class="row-title">${esc(r.staff?.preferred_name || r.staff?.full_name || '')} · ${esc(cap(r.leave_type))}</div>
            <div class="row-sub">${fmtDate(r.start_date)} – ${fmtDate(r.end_date)} · ${r.days} day${r.days==1?'':'s'}${r.reason ? ' · ' + esc(r.reason) : ''}</div>
            <div class="btn-row">
              <button class="btn btn--sm" data-ok="${r.id}">Approve</button>
              <button class="btn btn--sm btn--ghost" data-no="${r.id}">Decline</button>
            </div>
          </div>
        </div>`).join('') : '<div class="row-sub">Nothing waiting.</div>';

      $$('[data-ok],[data-no]').forEach(b => b.addEventListener('click', async () => {
        const ok = b.dataset.ok;
        const { error } = await app.sb.from('leave_requests').update({
          status: ok ? 'approved' : 'declined',
          decided_by: app.me.full_name,
          decided_at: new Date().toISOString(),
        }).eq('id', ok || b.dataset.no);
        toast(error ? (error.message || 'Failed') : (ok ? 'Approved' : 'Declined'), !!error);
        load();
      }));
    }
  }

  $('#reqBtn').addEventListener('click', async () => {
    const { data: bl } = await app.sb.from('leave_blackouts').select('*').eq('active', true);
    sheet.open(`
      <div class="h1" style="font-size:25px;margin:0 0 4px">Request leave.</div>
      <label>Type</label>
      <select id="f-type">
        <option value="annual">Annual leave</option>
        <option value="sick">Sick leave</option>
        <option value="family">Family responsibility</option>
        <option value="study">Study leave</option>
        <option value="unpaid">Unpaid leave</option>
      </select>
      <div class="two">
        <div><label>From</label><input type="date" id="f-from" value="${today()}"></div>
        <div><label>To</label><input type="date" id="f-to" value="${today()}"></div>
      </div>
      <label>Reason (optional)</label>
      <textarea id="f-why" placeholder="Anything Elad should know"></textarea>
      <div class="row-sub" id="f-warn" style="margin-top:12px"></div>
      <button class="btn" id="f-go">Submit request</button>
      <button class="btn btn--ghost" id="f-x">Cancel</button>`);

    $('#f-x').onclick = sheet.close;

    // Sick and family responsibility leave arise from an event and can never be
    // blocked — the database forbids a blackout that covers them, so this only
    // ever warns about annual and unpaid.
    const warn = () => {
      const t = $('#f-type').value, a = $('#f-from').value, b = $('#f-to').value;
      const hit = (bl || []).find(x => x.applies_to.includes(t) && a <= x.end_date && b >= x.start_date);
      $('#f-warn').textContent = hit
        ? `Heads up: ${hit.name} runs ${fmtDate(hit.start_date)}–${fmtDate(hit.end_date)}.${hit.hard_block ? ' Annual leave is not normally approved then.' : ''}`
        : '';
    };
    ['f-type','f-from','f-to'].forEach(id => $('#'+id).addEventListener('change', warn));

    $('#f-go').onclick = async () => {
      const from = $('#f-from').value, to = $('#f-to').value;
      if (!from || !to || to < from) return toast('Check those dates', true);
      let days = 0;
      for (let d = new Date(from); d <= new Date(to); d.setDate(d.getDate()+1)) {
        const w = d.getDay(); if (w !== 0 && w !== 6) days++;     // working days only
      }
      if (!days) return toast('That range has no working days', true);
      const { error } = await app.sb.from('leave_requests').insert({
        staff_id: app.me.id, leave_type: $('#f-type').value,
        start_date: from, end_date: to, days, reason: $('#f-why').value.trim(),
      });
      if (error) return toast(error.message || 'Could not submit', true);
      sheet.close(); toast(`${days} day${days==1?'':'s'} requested`); load();
    };
  });

  return null;
}

// ══ MESSAGES ═══════════════════════════════════════════════════════════
async function paintMsg(el) {
  el.innerHTML = `${can('manager') ? '<button class="btn btn--ghost" id="postBtn" style="margin-top:0">Post a message</button>' : ''}
    <div id="msgList" style="margin-top:18px"><div class="row-sub">Loading…</div></div>`;

  const { data: msgs } = await app.sb.from('broadcasts').select('*')
    .or(`expires_on.is.null,expires_on.gte.${today()}`)
    .order('pinned', { ascending:false }).order('posted_at', { ascending:false }).limit(40);
  const { data: reads } = await app.sb.from('broadcast_reads')
    .select('broadcast_id').eq('staff_id', app.me.id);
  const seen = new Set((reads || []).map(r => r.broadcast_id));

  $('#msgList').innerHTML = msgs?.length ? msgs.map(m => `
    <div class="card ${m.pinned ? 'card--lime' : ''}">
      <div style="display:flex;gap:10px;align-items:flex-start">
        <div class="row-main">
          <div class="row-title">${esc(m.title)}</div>
          <div class="row-sub" style="${m.pinned ? 'color:rgba(0,0,0,.6)' : ''}">${esc(m.posted_by || 'Elad')} · ${fmtDate(m.posted_at)}</div>
        </div>
        ${!seen.has(m.id) ? '<span class="pill pill--lime">New</span>' : ''}
      </div>
      <div style="margin-top:11px;font-size:14px;line-height:1.55;${m.pinned ? '' : 'color:#ddd'}">${esc(m.body).replace(/\n/g,'<br>')}</div>
    </div>`).join('') : '<div class="empty">No messages yet.</div>';

  // Opening the tab is the read receipt.
  const fresh = (msgs || []).filter(m => !seen.has(m.id));
  if (fresh.length) {
    await app.sb.from('broadcast_reads').upsert(
      fresh.map(m => ({ broadcast_id: m.id, staff_id: app.me.id })),
      { onConflict: 'broadcast_id,staff_id', ignoreDuplicates: true });
  }

  $('#postBtn')?.addEventListener('click', () => {
    sheet.open(`
      <div class="h1" style="font-size:25px;margin:0 0 4px">New message.</div>
      <label>Title</label><input id="m-title" placeholder="Saturday cover">
      <label>Message</label><textarea id="m-body" placeholder="What the team needs to know"></textarea>
      <label>Category</label>
      <select id="m-cat">
        <option value="general">General</option><option value="urgent">Urgent</option>
        <option value="roster">Roster</option><option value="policy">Policy</option>
        <option value="wellbeing">Wellbeing</option>
      </select>
      <label style="display:flex;align-items:center;gap:10px;text-transform:none;letter-spacing:0;font-size:14px;color:#fff;margin-top:18px">
        <input type="checkbox" id="m-pin" style="width:auto"> Pin to everyone's home screen
      </label>
      <button class="btn" id="m-go">Post to team</button>
      <button class="btn btn--ghost" id="m-x">Cancel</button>`);
    $('#m-x').onclick = sheet.close;
    $('#m-go').onclick = async () => {
      const title = $('#m-title').value.trim(), body = $('#m-body').value.trim();
      if (!title || !body) return toast('Needs a title and a message', true);
      const { error } = await app.sb.from('broadcasts').insert({
        title, body, category: $('#m-cat').value,
        pinned: $('#m-pin').checked, posted_by: app.me.full_name,
      });
      if (error) return toast(error.message || 'Could not post', true);
      sheet.close(); toast('Posted to the team'); paintMsg(el);
    };
  });

  return null;
}

// ══ TASKS ══════════════════════════════════════════════════════════════
async function paintTasks(el) {
  el.innerHTML = '<div class="card" id="taskList"><div class="row-sub">Loading…</div></div>';
  const { data } = await app.sb.from('tasks').select('*')
    .in('status', ['open','in_progress'])
    .order('due_date', { ascending:true, nullsFirst:false }).order('priority');
  const mine = (data || []).filter(t => t.assigned_to === app.me.id || t.assigned_to == null);

  $('#taskList').innerHTML = mine.length ? mine.map(taskRow).join('')
    : '<div class="row-sub">Nothing open. Enjoy it.</div>';

  $$('[data-done]').forEach(b => b.addEventListener('click', async () => {
    const { error } = await app.sb.from('tasks').update({
      status:'done', completed_at:new Date().toISOString(), completed_by: app.me.id,
    }).eq('id', b.dataset.done);
    toast(error ? (error.message || 'Failed') : 'Done', !!error);
    paintTasks(el);
  }));
  return null;
}

// ── shared bits ────────────────────────────────────────────────────────
const taskRow = t => {
  const late = t.due_date && t.due_date < today();
  return `<div class="row">
    <div class="row-main">
      <div class="row-title">${esc(t.title)}</div>
      <div class="row-sub">${t.due_date ? (late ? 'Overdue · ' : 'Due ') + fmtDate(t.due_date) : 'No due date'}${t.detail ? ' · ' + esc(t.detail) : ''}</div>
    </div>
    <button class="btn btn--sm" data-done="${t.id}">Done</button>
  </div>`;
};
