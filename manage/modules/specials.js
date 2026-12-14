/**
 * Specials — member specials management and redemption tracking.
 *
 * Data lives in ops.member_specials and ops.special_redemptions.
 * Manager+ only.
 */
import { app, can } from '../app.js';
import { $, $$, esc, toast, sheet, fmtDate } from '../ui.js';

const ops = () => app.sb.schema('ops');

const DAYS = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];

function ensureStyles() {
  if ($('#spec-css')) return;
  const el = document.createElement('style');
  el.id = 'spec-css';
  el.textContent = `
  .spec-card{background:var(--g850);border:1px solid var(--border);border-radius:13px;
             padding:16px 18px;margin-bottom:10px;cursor:pointer}
  .spec-card:hover{opacity:.85}
  .spec-card h3{font-size:15px;font-weight:900;margin:0 0 4px}
  .spec-meta{font-size:11.5px;color:var(--mid);display:flex;align-items:center;gap:10px;
             flex-wrap:wrap;margin-top:4px}
  .spec-actions{display:flex;gap:8px;margin-top:12px}
  .spec-chk{display:flex;flex-wrap:wrap;gap:8px;margin-top:6px}
  .spec-chk label{display:flex;align-items:center;gap:5px;font-size:12.5px;cursor:pointer}`;
  document.head.appendChild(el);
}

export async function renderSpecials(host) {
  ensureStyles();
  host.innerHTML = '<div class="row-sub">Loading specials\u2026</div>';

  const { data: specials, error } = await ops()
    .from('member_specials').select('*').order('created_at', { ascending: false });

  if (error) {
    host.innerHTML = `<div class="empty">Could not load specials.<br><span style="color:var(--dim);font-size:12px">${esc(error.message)}</span></div>`;
    return;
  }

  const all = specials || [];
  const now = new Date();
  const active = all.filter(s => s.active && (!s.end_date || new Date(s.end_date) >= now));
  const past   = all.filter(s => !s.active || (s.end_date && new Date(s.end_date) < now));

  host.innerHTML = `
    <div style="display:flex;align-items:center;gap:13px;margin-bottom:18px">
      <span style="font-size:11px;font-weight:900;letter-spacing:2px;text-transform:uppercase;color:var(--mid)">Specials</span>
      <span style="flex:1;height:1px;background:var(--border)"></span>
      ${can('manager') ? '<button class="btn btn--sm" id="addSpecialBtn">+ New special</button>' : ''}
    </div>

    ${active.length ? `
    <div style="font-size:10px;font-weight:900;letter-spacing:1.6px;text-transform:uppercase;color:var(--mid);margin-bottom:10px">Active</div>
    ${active.map(s => specialCard(s)).join('')}` : '<div class="empty" style="margin-bottom:16px">No active specials.</div>'}

    ${past.length ? `
    <div style="font-size:10px;font-weight:900;letter-spacing:1.6px;text-transform:uppercase;color:var(--mid);margin:20px 0 10px">Past</div>
    ${past.map(s => specialCard(s)).join('')}` : ''}
  `;

  $$('.spec-card').forEach(c => c.addEventListener('click', () => openSpecial(c.dataset.sid, host)));
  $('#addSpecialBtn')?.addEventListener('click', () => openSpecialForm(host));
}

function specialCard(s) {
  const dateRange = [s.start_date ? fmtDate(s.start_date) : '', s.end_date ? fmtDate(s.end_date) : ''].filter(Boolean).join(' \u2013 ') || 'No dates';
  const isActive = s.active;
  return `<div class="spec-card" data-sid="${esc(s.id)}">
    <h3>${esc(s.name)}</h3>
    <div class="spec-meta">
      <span class="pill" style="${isActive ? 'background:rgba(61,220,132,.16);color:#3ddc84' : 'background:var(--g700);color:var(--mid)'}">${isActive ? 'Active' : 'Ended'}</span>
      <span>${dateRange}</span>
      ${s.total_limit ? `<span>Redemptions: ${s.redemption_count || 0} / ${s.total_limit}</span>` : ''}
    </div>
  </div>`;
}

async function openSpecial(id, host) {
  const { data: s } = await ops().from('member_specials').select('*').eq('id', id).single();
  if (!s) return toast('Not found', true);

  const { data: redemptions } = await ops().from('special_redemptions').select('*')
    .eq('special_id', id).order('redeemed_at', { ascending: false });

  const reds = redemptions || [];
  const dateRange = [s.start_date ? fmtDate(s.start_date) : '', s.end_date ? fmtDate(s.end_date) : ''].filter(Boolean).join(' \u2013 ') || 'No dates';

  sheet.open(`
    <div class="h1" style="font-size:25px;margin:0 0 2px">${esc(s.name)}</div>
    <div class="row-sub" style="margin-bottom:16px">${dateRange}</div>

    <div class="card" style="margin-bottom:12px">
      ${s.description ? `<div style="font-size:13px;margin-bottom:12px">${esc(s.description)}</div>` : ''}
      <div class="row" style="border:none;padding:8px 0">
        <div class="row-main"><div class="row-sub">Status</div></div>
        <span class="pill" style="${s.active ? 'background:rgba(61,220,132,.16);color:#3ddc84' : 'background:var(--g700);color:var(--mid)'}">${s.active ? 'Active' : 'Ended'}</span>
      </div>
      ${s.per_member_limit ? `<div class="row" style="padding:8px 0">
        <div class="row-main"><div class="row-sub">Per member limit</div></div>
        <span style="font-size:13px;font-weight:700">${s.per_member_limit}</span>
      </div>` : ''}
      ${s.total_limit ? `<div class="row" style="padding:8px 0">
        <div class="row-main"><div class="row-sub">Total limit</div></div>
        <span style="font-size:13px;font-weight:700">${s.redemption_count || 0} / ${s.total_limit}</span>
      </div>` : ''}
      ${s.valid_days && s.valid_days.length ? `<div class="row" style="padding:8px 0">
        <div class="row-main"><div class="row-sub">Valid days</div><div style="font-size:13px;margin-top:3px">${s.valid_days.join(', ')}</div></div>
      </div>` : ''}
      ${s.studios && s.studios.length ? `<div class="row" style="padding:8px 0">
        <div class="row-main"><div class="row-sub">Studios</div><div style="font-size:13px;margin-top:3px">${s.studios.join(', ')}</div></div>
      </div>` : ''}
    </div>

    <div class="card" style="margin-bottom:12px">
      <div style="font-size:10px;font-weight:900;letter-spacing:1.6px;text-transform:uppercase;color:var(--mid);margin-bottom:10px">Redemptions (${reds.length})</div>
      ${reds.length ? reds.map(r => `<div class="row" style="padding:7px 0">
        <div class="row-main">
          <div class="row-title" style="font-size:13px">${esc(r.member_id || 'Unknown')}</div>
          <div class="row-sub">${r.redeemed_at ? fmtDate(r.redeemed_at) : '\u2014'}</div>
        </div>
      </div>`).join('') : '<div class="row-sub">No redemptions yet.</div>'}
    </div>

    ${can('manager') && s.active ? `<button class="btn btn--sm" id="endSpecialBtn" style="border-color:var(--red);color:var(--red)">End special</button>` : ''}
    <button class="btn btn--ghost" id="specClose" style="margin-top:8px">Close</button>
  `);

  $('#specClose').onclick = sheet.close;

  $('#endSpecialBtn')?.addEventListener('click', async () => {
    if (!confirm('End this special? Members will no longer be able to redeem it.')) return;
    const { error } = await ops().from('member_specials').update({ active: false }).eq('id', s.id);
    if (error) return toast(error.message || 'Failed', true);
    sheet.close();
    toast('Special ended');
    renderSpecials(host);
  });
}

function openSpecialForm(host) {
  sheet.open(`
    <div class="h1" style="font-size:25px;margin:0 0 4px">New special</div>
    <label>Name</label>
    <input id="sp-name" placeholder="e.g. 20% off Monday mornings">
    <label>Description</label>
    <textarea id="sp-desc" rows="3" placeholder="What the member gets\u2026"></textarea>
    <label>Studios</label>
    <div class="spec-chk" id="sp-studios">
      ${['Studio A','Studio B','Studio C'].map(s => `<label><input type="checkbox" value="${s}"> ${s}</label>`).join('')}
    </div>
    <label style="margin-top:10px">Valid days</label>
    <div class="spec-chk" id="sp-days">
      ${DAYS.map(d => `<label><input type="checkbox" value="${d}"> ${d}</label>`).join('')}
    </div>
    <div class="two" style="margin-top:10px">
      <div><label>Per member limit</label><input id="sp-pml" type="number" min="0" placeholder="0 = unlimited"></div>
      <div><label>Total limit</label><input id="sp-tl" type="number" min="0" placeholder="0 = unlimited"></div>
    </div>
    <div class="two">
      <div><label>Start date</label><input id="sp-start" type="date"></div>
      <div><label>End date</label><input id="sp-end" type="date"></div>
    </div>
    <button class="btn" id="sp-save" style="margin-top:12px">Create special</button>
    <button class="btn btn--ghost" id="sp-x">Cancel</button>
  `);

  $('#sp-x').onclick = sheet.close;

  $('#sp-save').addEventListener('click', async () => {
    const name = $('#sp-name').value.trim();
    if (!name) return toast('Name is required', true);

    const studios = [...document.querySelectorAll('#sp-studios input:checked')].map(c => c.value);
    const valid_days = [...document.querySelectorAll('#sp-days input:checked')].map(c => c.value);

    const payload = {
      name,
      description: $('#sp-desc').value.trim() || null,
      studios: studios.length ? studios : null,
      valid_days: valid_days.length ? valid_days : null,
      per_member_limit: parseInt($('#sp-pml').value) || null,
      total_limit: parseInt($('#sp-tl').value) || null,
      start_date: $('#sp-start').value || null,
      end_date: $('#sp-end').value || null,
      active: true,
      redemption_count: 0,
      created_at: new Date().toISOString(),
    };

    const btn = $('#sp-save');
    btn.disabled = true;
    btn.textContent = 'Creating\u2026';

    const { error } = await ops().from('member_specials').insert(payload);
    if (error) {
      toast(error.message || 'Failed', true);
      btn.disabled = false;
      btn.textContent = 'Create special';
      return;
    }

    sheet.close();
    toast('Special created');
    renderSpecials(host);
  });
}
