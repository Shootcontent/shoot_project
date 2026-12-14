/**
 * Enquiries — who wrote, who replied, how fast.
 *
 * Data lives in ops.enquiries and ops.staff.
 * Manager+ only.
 */
import { app, can } from '../app.js';
import { $, $$, esc, toast, sheet, fmtDate } from '../ui.js';

const ops = () => app.sb.schema('ops');

const STATUSES = ['all', 'new', 'replied', 'booked', 'closed'];

function ensureStyles() {
  if ($('#enq-css')) return;
  const el = document.createElement('style');
  el.id = 'enq-css';
  el.textContent = `
  .enq-tabs{display:flex;gap:7px;margin-bottom:16px;flex-wrap:wrap}
  .enq-row{display:flex;align-items:center;gap:14px;padding:13px 0;
           border-bottom:1px solid var(--border);cursor:pointer}
  .enq-row:last-child{border-bottom:none}
  .enq-row:hover{opacity:.85}
  .enq-row.enq-new{border-left:3px solid var(--lime);padding-left:12px}
  .enq-stats{display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(min(100%,160px),1fr));
             margin-bottom:16px}
  .enq-sc{background:var(--g850);border:1px solid var(--border);border-radius:13px;padding:14px 16px}
  .enq-sc-k{font-size:10px;font-weight:900;letter-spacing:1.4px;text-transform:uppercase;
            color:var(--mid);margin-bottom:7px}
  .enq-sc-v{font-size:24px;font-weight:900;font-style:italic;letter-spacing:-1px;line-height:1}`;
  document.head.appendChild(el);
}

function statusPill(s) {
  const styles = {
    new:     'background:rgba(61,220,132,.16);color:#3ddc84',
    replied: 'background:rgba(100,160,255,.16);color:#64a0ff',
    booked:  'background:rgba(61,220,132,.16);color:#3ddc84',
    closed:  'background:var(--g700);color:var(--mid)',
  };
  return `<span class="pill" style="${styles[s] || styles.new}">${esc(s || 'new')}</span>`;
}

export async function renderEnquiries(host) {
  ensureStyles();
  host.innerHTML = '<div class="row-sub">Loading enquiries\u2026</div>';

  const [{ data: enquiries, error }, { data: staff }] = await Promise.all([
    ops().from('enquiries').select('*').order('received_at', { ascending: false }),
    ops().from('staff').select('id,name'),
  ]);

  if (error) {
    host.innerHTML = `<div class="empty">Could not load enquiries.<br><span style="color:var(--dim);font-size:12px">${esc(error.message)}</span></div>`;
    return;
  }

  const all = enquiries || [];
  const staffList = staff || [];
  let filter = 'all';

  function paint() {
    const filtered = filter === 'all' ? all : all.filter(e => (e.status || 'new') === filter);

    const unreplied = all.filter(e => !e.first_reply_at);
    const replied   = all.filter(e => e.hours_to_reply != null);
    const avgHrs    = replied.length
      ? (replied.reduce((s, e) => s + e.hours_to_reply, 0) / replied.length).toFixed(1)
      : '\u2014';

    host.innerHTML = `
      <div class="enq-stats">
        <div class="enq-sc">
          <div class="enq-sc-k">Total enquiries</div>
          <div class="enq-sc-v">${all.length}</div>
        </div>
        <div class="enq-sc">
          <div class="enq-sc-k">Avg hours to reply</div>
          <div class="enq-sc-v">${avgHrs}</div>
        </div>
        <div class="enq-sc ${unreplied.length ? 'warn' : ''}">
          <div class="enq-sc-k" style="${unreplied.length ? 'color:var(--amber)' : ''}">Unreplied</div>
          <div class="enq-sc-v" style="${unreplied.length ? 'color:var(--amber)' : ''}">${unreplied.length}</div>
        </div>
      </div>

      <div class="enq-tabs">
        ${STATUSES.map(s => `<button class="tb ${s === filter ? 'on' : ''}" data-f="${s}">${s === 'all' ? 'All' : esc(s[0].toUpperCase() + s.slice(1))}</button>`).join('')}
      </div>

      <div class="card" style="padding:4px 18px">
        ${filtered.length ? filtered.map(e => {
          const isNew = !e.first_reply_at && (e.status || 'new') === 'new';
          const assignee = e.assigned_to ? staffList.find(s => s.id === e.assigned_to)?.name || '\u2014' : '\u2014';
          return `<div class="enq-row ${isNew ? 'enq-new' : ''}" data-eid="${esc(e.id)}">
            <div style="flex:1;min-width:0">
              <b style="display:block;font-size:14px;font-weight:900;line-height:1.3">${esc(e.from_name || 'Unknown')}</b>
              <span style="display:block;font-size:11.5px;color:var(--mid);margin-top:3px">${esc(e.subject || 'No subject')} &middot; ${e.received_at ? fmtDate(e.received_at) : '\u2014'}</span>
            </div>
            <div style="text-align:right;flex:none">
              ${statusPill(e.status || 'new')}
              <span style="display:block;font-size:11px;color:var(--mid);margin-top:4px">${esc(assignee)}</span>
              ${e.hours_to_reply != null ? `<span style="display:block;font-size:10px;color:var(--mid)">${e.hours_to_reply.toFixed(1)}h</span>` : ''}
            </div>
          </div>`;
        }).join('') : '<div class="empty">No enquiries match this filter.</div>'}
      </div>`;

    $$('[data-f]').forEach(b => b.addEventListener('click', () => {
      filter = b.dataset.f;
      paint();
    }));

    $$('[data-eid]').forEach(row => row.addEventListener('click', () => {
      openEnquiry(row.dataset.eid, all, staffList, host);
    }));
  }

  paint();
}

function openEnquiry(id, all, staffList, host) {
  const e = all.find(x => x.id === id);
  if (!e) return toast('Not found', true);

  const assignee = e.assigned_to ? staffList.find(s => s.id === e.assigned_to)?.name || '\u2014' : 'Unassigned';

  sheet.open(`
    <div class="h1" style="font-size:25px;margin:0 0 2px">${esc(e.from_name || 'Unknown')}</div>
    <div class="row-sub" style="margin-bottom:16px">${esc(e.from_email || '')} &middot; ${e.received_at ? fmtDate(e.received_at) : '\u2014'}</div>

    <div class="card" style="margin-bottom:12px">
      <div class="row" style="border:none;padding:8px 0">
        <div class="row-main"><div class="row-sub">Subject</div><div class="row-title" style="font-size:13.5px">${esc(e.subject || 'No subject')}</div></div>
      </div>
      ${e.body ? `<div class="row" style="padding:8px 0">
        <div class="row-main"><div class="row-sub">Message</div><div style="font-size:13px;margin-top:4px;white-space:pre-wrap">${esc(e.body)}</div></div>
      </div>` : ''}
      <div class="row" style="padding:8px 0">
        <div class="row-main"><div class="row-sub">Status</div><div style="margin-top:4px">${statusPill(e.status || 'new')}</div></div>
      </div>
      <div class="row" style="padding:8px 0">
        <div class="row-main"><div class="row-sub">Assigned to</div><div class="row-title" style="font-size:13.5px">${esc(assignee)}</div></div>
      </div>
      ${e.hours_to_reply != null ? `<div class="row" style="padding:8px 0">
        <div class="row-main"><div class="row-sub">Hours to first reply</div><div class="row-title" style="font-size:13.5px">${e.hours_to_reply.toFixed(1)}h</div></div>
      </div>` : ''}
    </div>

    ${can('manager') ? `
    <div class="card" style="margin-bottom:12px">
      <div style="font-size:10px;font-weight:900;letter-spacing:1.6px;text-transform:uppercase;color:var(--mid);margin-bottom:10px">Actions</div>
      <label>Assign to</label>
      <select id="eq-assign" style="width:100%;padding:8px;border-radius:8px;border:1px solid var(--border);background:var(--g850);color:#fff;font-size:13px">
        <option value="">Unassigned</option>
        ${staffList.map(s => `<option value="${esc(s.id)}" ${e.assigned_to === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
      </select>
      <label style="margin-top:10px">Status</label>
      <select id="eq-status" style="width:100%;padding:8px;border-radius:8px;border:1px solid var(--border);background:var(--g850);color:#fff;font-size:13px">
        ${['new','replied','booked','closed'].map(s => `<option value="${s}" ${(e.status || 'new') === s ? 'selected' : ''}>${s[0].toUpperCase() + s.slice(1)}</option>`).join('')}
      </select>
      <div class="btn-row" style="margin-top:14px">
        <button class="btn btn--sm" id="eq-save">Save changes</button>
        ${!e.first_reply_at ? '<button class="btn btn--sm" id="eq-replied" style="background:var(--lime);color:#000;border-color:var(--lime)">Mark as replied</button>' : ''}
      </div>
    </div>` : ''}
    <button class="btn btn--ghost" id="eq-close">Close</button>
  `);

  $('#eq-close').onclick = sheet.close;

  $('#eq-save')?.addEventListener('click', async () => {
    const payload = {
      assigned_to: $('#eq-assign').value || null,
      status: $('#eq-status').value,
    };
    const { error } = await ops().from('enquiries').update(payload).eq('id', e.id);
    if (error) return toast(error.message || 'Failed', true);
    sheet.close();
    toast('Updated');
    renderEnquiries(host);
  });

  $('#eq-replied')?.addEventListener('click', async () => {
    const now = new Date();
    const received = e.received_at ? new Date(e.received_at) : now;
    const hours = Math.max(0, (now - received) / 3600000);
    const payload = {
      first_reply_at: now.toISOString(),
      hours_to_reply: Math.round(hours * 10) / 10,
      status: 'replied',
    };
    const { error } = await ops().from('enquiries').update(payload).eq('id', e.id);
    if (error) return toast(error.message || 'Failed', true);
    sheet.close();
    toast('Marked as replied \u2014 ' + hours.toFixed(1) + 'h');
    renderEnquiries(host);
  });
}
