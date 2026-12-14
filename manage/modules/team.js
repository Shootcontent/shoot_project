/**
 * Team — unified staff screen.
 *
 * Shows: staff card, today's shift with clock in/out, in-studio bookings,
 * latest team message, tasks, leave balance. All in one scrollable view
 * matching the SHOOT-staff-screen mockup.
 *
 * Owners and managers additionally approve leave and post messages.
 */
import { app, can } from '../app.js';
import { $, $$, esc, toast, sheet, fmtTime, fmtDate, dur, initials, today, cap } from '../ui.js';

export async function renderTeam(host) {
  host.innerHTML = `
    <!-- Staff card -->
    <div id="staffCard"></div>

    <!-- Today's shift -->
    <div style="font-size:11px;font-weight:900;letter-spacing:2px;text-transform:uppercase;color:var(--mid);margin:28px 0 13px">Today</div>
    <div id="shiftBlock"></div>

    <!-- In the studios today -->
    <div style="font-size:11px;font-weight:900;letter-spacing:2px;text-transform:uppercase;color:var(--mid);margin:28px 0 13px">In the studios today</div>
    <div class="card" id="studioList"><div class="row-sub">Loading…</div></div>

    <!-- From Elad / team message -->
    <div style="font-size:11px;font-weight:900;letter-spacing:2px;text-transform:uppercase;color:var(--mid);margin:28px 0 13px">From Elad</div>
    <div id="messageBlock"><div class="card"><div class="row-sub">Loading…</div></div></div>

    <!-- Your tasks -->
    <div style="font-size:11px;font-weight:900;letter-spacing:2px;text-transform:uppercase;color:var(--mid);margin:28px 0 13px;display:flex;align-items:center;gap:13px">Your tasks<span style="flex:1;height:1px;background:var(--border)"></span></div>
    <div class="card" id="taskList"><div class="row-sub">Loading…</div></div>

    <!-- Leave -->
    <div style="font-size:11px;font-weight:900;letter-spacing:2px;text-transform:uppercase;color:var(--mid);margin:28px 0 13px;display:flex;align-items:center;gap:13px">Leave<span style="flex:1;height:1px;background:var(--border)"></span></div>
    <div id="leaveBlock"></div>

    ${can('manager') ? `
    <!-- Pending approvals (managers/owners only) -->
    <div id="approvalSection" style="display:none">
      <div style="font-size:11px;font-weight:900;letter-spacing:2px;text-transform:uppercase;color:var(--mid);margin:28px 0 13px;display:flex;align-items:center;gap:13px">Leave requests<span style="flex:1;height:1px;background:var(--border)"></span></div>
      <div class="card" id="approveList"></div>
    </div>
    ` : ''}
  `;

  let clockTick = null;

  // Load all sections in parallel
  await Promise.all([
    paintCard(),
    paintShift(),
    paintStudios(),
    paintMessage(),
    paintTasks(),
    paintLeave(),
  ]);

  return () => clearInterval(clockTick);

  // ── STAFF CARD ──────────────────────────────────────────────────────
  async function paintCard() {
    const me = app.me;
    const name = me.preferred_name || me.full_name || 'Staff';
    const role = cap(me.role_level || 'staff');
    const issuedDate = me.created_at
      ? new Date(me.created_at).toLocaleDateString('en-ZA', { month: '2-digit', year: '2-digit' })
      : '\u2014';

    // Count staff for numbering
    const { count } = await app.sb.from('staff').select('id', { count: 'exact', head: true });
    const staffNum = String(count || 1).padStart(3, '0');

    $('#staffCard').innerHTML = `
      <div class="card" style="border-left:4px solid var(--lime);position:relative;overflow:hidden">
        <div style="display:flex;justify-content:space-between;align-items:flex-start">
          <div style="font-size:8px;font-weight:900;letter-spacing:2.4px;text-transform:uppercase;color:rgba(255,255,255,.35)">Photographic studios</div>
          <div>
            <span style="font-size:9px;font-weight:900;letter-spacing:1.4px;text-transform:uppercase;padding:4px 9px;border-radius:99px;background:var(--lime);color:#000">Staff</span>
            <div style="font-size:11px;font-weight:700;color:var(--lime);text-align:right;margin-top:4px">N\u00b0 ${staffNum}</div>
          </div>
        </div>
        <div style="font-size:28px;font-weight:900;font-style:italic;letter-spacing:-1.2px;line-height:1.1;margin:14px 0 2px">${esc(name)}</div>
        <div style="font-size:13px;font-weight:700;color:var(--lime);margin-bottom:6px">${esc(role)}</div>
        <div style="font-size:9px;font-weight:900;letter-spacing:2px;text-transform:uppercase;color:rgba(255,255,255,.35)">Issued<br><span style="color:rgba(255,255,255,.65)">${issuedDate}</span></div>
        <div style="font-size:60px;font-weight:900;font-style:italic;letter-spacing:-3px;color:var(--lime);opacity:.12;margin-top:8px;line-height:.9">SHOOT.</div>
      </div>
      <div style="font-size:11px;color:var(--dim);margin:8px 0 0;line-height:1.5">The lime edge means staff. It opens the building \u2014 it is not a member card and carries no client rates.</div>
    `;
  }

  // ── TODAY'S SHIFT + CLOCK IN ───────────────────────────────────────
  async function paintShift() {
    const todayStr = new Date().toLocaleDateString('en-ZA', { weekday: 'long', day: 'numeric', month: 'short' });

    $('#shiftBlock').innerHTML = `
      <div class="card" style="text-align:center">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
          <div id="shiftTime" style="font-size:36px;font-weight:900;font-style:italic;letter-spacing:-1.6px;line-height:1">\u2014</div>
          <div style="font-size:13px;color:var(--mid)">${esc(todayStr)}</div>
        </div>
        <button style="width:100%;background:var(--lime);color:#000;border-radius:14px;padding:16px;font-size:13px;font-weight:900;letter-spacing:2px;text-transform:uppercase" id="clockBtn">Clock In</button>
        <div id="clockMeta" style="font-size:11.5px;color:var(--dim);margin-top:10px"></div>
      </div>
    `;

    let open = null;

    // Check for open punch
    const { data: op } = await app.sb.from('punches').select('*')
      .eq('staff_id', app.me.id).is('clock_out', null)
      .order('clock_in', { ascending: false }).limit(1);
    open = op?.[0] || null;

    function paintClock() {
      clearInterval(clockTick);
      const btn = $('#clockBtn');
      if (!btn) return;
      if (open) {
        const inTime = fmtTime(open.clock_in);
        $('#shiftTime').textContent = inTime + '\u2013now';
        btn.textContent = 'Clock Out';
        btn.style.background = '#fff';
        btn.style.color = '#000';
        const run = () => {
          const mins = Math.floor((Date.now() - new Date(open.clock_in)) / 60000);
          const meta = $('#clockMeta');
          if (meta) meta.textContent = 'On site ' + dur(mins);
        };
        run();
        clockTick = setInterval(run, 30000);
      } else {
        $('#shiftTime').textContent = '09:00\u201317:00';
        btn.textContent = 'Clock In';
        btn.style.background = 'var(--lime)';
        btn.style.color = '#000';

        // Last shift
        app.sb.from('punches').select('*')
          .eq('staff_id', app.me.id).not('clock_out', 'is', null)
          .order('clock_in', { ascending: false }).limit(1)
          .then(({ data }) => {
            const meta = $('#clockMeta');
            if (meta && data?.[0]) {
              const p = data[0];
              const mins = Math.round((new Date(p.clock_out) - new Date(p.clock_in)) / 60000);
              meta.textContent = `Last shift ${fmtDate(p.clock_in)} \u00b7 ${fmtTime(p.clock_in)}\u2013${fmtTime(p.clock_out)} \u00b7 ${dur(mins)}`;
            }
          });
      }
    }
    paintClock();

    $('#clockBtn').addEventListener('click', async () => {
      const btn = $('#clockBtn');
      btn.disabled = true;
      try {
        if (open) {
          const { error } = await app.sb.from('punches')
            .update({ clock_out: new Date().toISOString() }).eq('id', open.id);
          if (error) throw error;
          open = null;
          toast('Clocked out. Have a good one.');
        } else {
          const { data, error } = await app.sb.from('punches')
            .insert({ staff_id: app.me.id }).select().single();
          if (error) throw error;
          open = data;
          toast('Clocked in.');
        }
        paintClock();
      } catch (e) {
        toast(e.message || 'Could not record that', true);
      } finally {
        btn.disabled = false;
      }
    });
  }

  // ── IN THE STUDIOS TODAY ───────────────────────────────────────────
  async function paintStudios() {
    try {
      const r = await fetch('/api/admin/today-bookings');
      if (!r.ok) throw new Error('Could not load bookings');
      const { bookings } = await r.json();
      const confirmed = (bookings || []).filter(b => b.status !== 'cancelled');
      confirmed.sort((a, b) => (a.time || '').localeCompare(b.time || ''));

      if (!confirmed.length) {
        $('#studioList').innerHTML = '<div class="row-sub">No bookings today.</div>';
        return;
      }

      const payLabel = b => {
        const ps = b.paymentStatus || '';
        if (ps === 'paid' || ps === 'paid_full_discount') return 'paid';
        if (b.amountRands === 0) return 'free';
        if (ps === 'pending') return 'deposit outstanding';
        return ps || 'unknown';
      };

      $('#studioList').innerHTML = confirmed.map(b => {
        const studioLine = esc(b.studiosLabel || 'Studio') + (b.duration ? ' \u00b7 ' + esc(b.packageName || b.duration) : '');
        const clientLine = esc(b.name || 'Unknown') + ' \u00b7 ' + esc(payLabel(b));
        const isChase = payLabel(b) === 'deposit outstanding';
        return `
          <div class="row" style="align-items:flex-start;padding:14px 0;border-bottom:1px solid rgba(255,255,255,.06)">
            <div class="row-main" style="min-width:0">
              <div class="row-title" style="font-weight:700">${studioLine}</div>
              <div class="row-sub">${clientLine}</div>
            </div>
            <div style="text-align:right;flex-shrink:0;padding-left:12px">
              <div style="font-weight:700;font-size:15px">${esc(b.time || '\u2014')}</div>
              ${isChase ? '<div style="color:var(--amber);font-weight:700;font-size:12px;margin-top:2px">CHASE</div>' : ''}
            </div>
          </div>`;
      }).join('');
    } catch (e) {
      console.error('[team/studios]', e);
      $('#studioList').innerHTML = '<div class="row-sub">Could not load today\u2019s bookings.</div>';
    }
  }

  // ── FROM ELAD / TEAM MESSAGE ────────────────────────────────────────
  async function paintMessage() {
    const { data: msgs } = await app.sb.from('broadcasts').select('*')
      .or(`expires_on.is.null,expires_on.gte.${today()}`)
      .order('pinned', { ascending: false }).order('posted_at', { ascending: false }).limit(1);

    const m = msgs?.[0];
    if (m) {
      $('#messageBlock').innerHTML = `
        <div class="card card--lime">
          <div style="font-size:9px;font-weight:900;letter-spacing:1.4px;text-transform:uppercase;opacity:.62;margin-bottom:8px">Team message</div>
          <div style="font-size:22px;font-weight:900;font-style:italic;letter-spacing:-.6px;line-height:1.2;margin-bottom:10px">${esc(m.title)}</div>
          <div style="font-size:13px;line-height:1.6;opacity:.85">${esc(m.body).replace(/\n/g, '<br>')}</div>
          <div style="font-size:11px;opacity:.55;margin-top:12px">Posted ${fmtDate(m.posted_at)}</div>
        </div>
        ${can('manager') ? '<button class="btn btn--ghost" id="postMsgBtn" style="margin-top:8px;width:auto;display:inline-block;padding:9px 18px;font-size:10px">Post a message</button>' : ''}
      `;
    } else {
      $('#messageBlock').innerHTML = `
        <div class="card"><div class="row-sub">No team messages.</div></div>
        ${can('manager') ? '<button class="btn btn--ghost" id="postMsgBtn" style="margin-top:8px;width:auto;display:inline-block;padding:9px 18px;font-size:10px">Post a message</button>' : ''}
      `;
    }

    // Mark read
    if (m) {
      app.sb.from('broadcast_reads').upsert(
        [{ broadcast_id: m.id, staff_id: app.me.id }],
        { onConflict: 'broadcast_id,staff_id', ignoreDuplicates: true }
      ).catch(() => {});
    }

    // Post message button
    $('#postMsgBtn')?.addEventListener('click', () => {
      sheet.open(`
        <div class="h1" style="font-size:25px;margin:0 0 4px">New message.</div>
        <label>Title</label><input id="m-title" placeholder="Saturday cover">
        <label>Message</label><textarea id="m-body" placeholder="What the team needs to know"></textarea>
        <label>Category</label>
        <select id="m-cat">
          <option value="general">General</option><option value="urgent">Urgent</option>
          <option value="roster">Roster</option><option value="policy">Policy</option>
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
        sheet.close(); toast('Posted to the team'); paintMessage();
      };
    });
  }

  // ── YOUR TASKS ─────────────────────────────────────────────────────
  async function paintTasks() {
    const { data } = await app.sb.from('tasks').select('*')
      .in('status', ['open', 'in_progress'])
      .order('due_date', { ascending: true, nullsFirst: false }).order('priority');
    const mine = (data || []).filter(t => t.assigned_to === app.me.id || t.assigned_to == null);

    if (!mine.length) {
      $('#taskList').innerHTML = '<div class="row-sub">Nothing open. Enjoy it.</div>';
      return;
    }

    $('#taskList').innerHTML = mine.map(t => {
      const done = t.status === 'done';
      return `
        <div class="row" style="${done ? 'opacity:.45;text-decoration:line-through' : ''}">
          <button style="width:28px;height:28px;border-radius:8px;border:2px solid ${done ? 'var(--lime)' : 'var(--border)'};
            background:${done ? 'var(--lime)' : 'none'};flex:none;display:grid;place-items:center;cursor:pointer"
            data-done="${t.id}">${done ? '\u2713' : ''}</button>
          <div class="row-main">
            <div class="row-title">${esc(t.title)}</div>
            ${t.detail ? `<div class="row-sub">${esc(t.detail)}</div>` : ''}
          </div>
        </div>`;
    }).join('');

    $$('[data-done]').forEach(b => b.addEventListener('click', async () => {
      const { error } = await app.sb.from('tasks').update({
        status: 'done', completed_at: new Date().toISOString(), completed_by: app.me.id,
      }).eq('id', b.dataset.done);
      toast(error ? (error.message || 'Failed') : 'Done', !!error);
      paintTasks();
    }));
  }

  // ── LEAVE ──────────────────────────────────────────────────────────
  async function paintLeave() {
    const { data: bal } = await app.sb.from('leave_balance').select('*')
      .eq('staff_id', app.me.id).eq('leave_type', 'annual').maybeSingle();

    const days = bal ? Number(bal.balance).toFixed(1) : '\u2014';

    $('#leaveBlock').innerHTML = `
      <div class="card">
        <div style="display:flex;align-items:flex-end;gap:14px">
          <div style="font-size:52px;font-weight:900;font-style:italic;letter-spacing:-2.5px;line-height:.85;color:var(--lime)">${days}</div>
          <div style="font-size:13px;color:var(--mid);padding-bottom:5px">days<br>left this year</div>
        </div>
        <button style="width:100%;background:var(--lime);color:#000;border-radius:12px;padding:14px;
          font-size:11px;font-weight:900;letter-spacing:2px;text-transform:uppercase;margin-top:16px;cursor:pointer"
          id="reqLeaveBtn">Request leave</button>
      </div>
    `;

    // Leave request button
    $('#reqLeaveBtn').addEventListener('click', async () => {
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

      const warn = () => {
        const t = $('#f-type').value, a = $('#f-from').value, b = $('#f-to').value;
        const hit = (bl || []).find(x => x.applies_to.includes(t) && a <= x.end_date && b >= x.start_date);
        $('#f-warn').textContent = hit
          ? `Heads up: ${hit.name} runs ${fmtDate(hit.start_date)}\u2013${fmtDate(hit.end_date)}.${hit.hard_block ? ' Annual leave is not normally approved then.' : ''}`
          : '';
      };
      ['f-type', 'f-from', 'f-to'].forEach(id => $('#' + id).addEventListener('change', warn));

      $('#f-go').onclick = async () => {
        const from = $('#f-from').value, to = $('#f-to').value;
        if (!from || !to || to < from) return toast('Check those dates', true);
        let daysCount = 0;
        for (let d = new Date(from); d <= new Date(to); d.setDate(d.getDate() + 1)) {
          const w = d.getDay();
          if (w !== 0 && w !== 6) daysCount++;
        }
        if (!daysCount) return toast('That range has no working days', true);
        const { error } = await app.sb.from('leave_requests').insert({
          staff_id: app.me.id, leave_type: $('#f-type').value,
          start_date: from, end_date: to, days: daysCount, reason: $('#f-why').value.trim(),
        });
        if (error) return toast(error.message || 'Could not submit', true);
        sheet.close();
        toast(`${daysCount} day${daysCount === 1 ? '' : 's'} requested`);
        paintLeave();
      };
    });

    // Approval section (managers/owners)
    if (can('manager')) {
      const { data: pend } = await app.sb.from('leave_requests')
        .select('*, staff:staff_id(full_name,preferred_name)')
        .eq('status', 'pending').order('start_date');
      if (pend?.length) {
        const section = $('#approvalSection');
        if (section) section.style.display = '';
        $('#approveList').innerHTML = pend.map(r => `
          <div class="row">
            <div class="row-main">
              <div class="row-title">${esc(r.staff?.preferred_name || r.staff?.full_name || '')} \u00b7 ${esc(cap(r.leave_type))}</div>
              <div class="row-sub">${fmtDate(r.start_date)} \u2013 ${fmtDate(r.end_date)} \u00b7 ${r.days} day${r.days === 1 ? '' : 's'}${r.reason ? ' \u00b7 ' + esc(r.reason) : ''}</div>
              <div class="btn-row">
                <button class="btn btn--sm" data-ok="${r.id}">Approve</button>
                <button class="btn btn--sm btn--ghost" data-no="${r.id}">Decline</button>
              </div>
            </div>
          </div>`).join('');

        $$('[data-ok],[data-no]').forEach(b => b.addEventListener('click', async () => {
          const ok = b.dataset.ok;
          const { error } = await app.sb.from('leave_requests').update({
            status: ok ? 'approved' : 'declined',
            decided_by: app.me.full_name,
            decided_at: new Date().toISOString(),
          }).eq('id', ok || b.dataset.no);
          toast(error ? (error.message || 'Failed') : (ok ? 'Approved' : 'Declined'), !!error);
          paintLeave();
        }));
      }
    }
  }
}
