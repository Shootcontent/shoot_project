/**
 * Access — who exists, what they can open, and their sign-in credentials.
 *
 * Owner only. Everything here changes what other people can reach, so it
 * is the one screen where a mistake is quiet and expensive. Two rules:
 *   - Nothing here is the security boundary. Switching a module off hides
 *     a nav item; the RLS policies are what actually refuse the data.
 *   - An owner resetting someone's PIN always forces a change on next
 *     sign-in, so the owner never stays able to clock in as them.
 */
import { app, can } from '../app.js';
import { $, $$, esc, toast, sheet, fmtDate, initials } from '../ui.js';

const MODULE_LIST = [
  ['dashboard', 'Dashboard'],
  ['calendar',  'Booking Calendar'],
  ['bookings',  'Booking Portal'],
  ['pipeline',  'Pipeline'],
  ['directory', 'Directory'],
  ['packages',  'Packages & Prices'],
  ['members',   'Members & Club'],
  ['reports',   'Reports'],
  ['team',      'Team'],
  ['access',    'Access'],
];

const ROLE_NOTE = {
  owner:   'Everything, including pay, leave decisions, Reports and this screen.',
  manager: 'Operational screens. No pay, no leave approval, no Reports, no access control.',
  staff:   'Directory and Team only.',
  casual:  'Team only.',
};

export async function renderAccess(host) {
  if (!can('owner')) {
    host.innerHTML = '<div class="empty">Owners only.</div>';
    return null;
  }

  host.innerHTML = `
    <div class="card" style="border-color: rgba(198,255,0,.3)">
      <div class="row-title" style="margin-bottom: 7px">Switching a screen off is a convenience, not a lock</div>
      <div class="row-sub">It hides the nav item. What actually refuses the data is the policy on each
      table, which checks the signed-in person against the row. Treat this as tidying someone's app,
      not as securing it.</div>
    </div>
    <div class="sect">Team</div>
    <div id="people"><div class="row-sub">Loading\u2026</div></div>
    <button class="btn btn--ghost" id="addBtn">Add someone</button>`;

  await load();
  $('#addBtn').addEventListener('click', addPerson);
  return null;

  // ── list ────────────────────────────────────────────────────────────
  async function load() {
    const { data, error } = await app.sb.from('my_access').select('*').order('role_level');
    if (error) { $('#people').innerHTML = `<div class="empty">${esc(error.message)}</div>`; return; }

    const { data: staff } = await app.sb.from('staff')
      .select('id, login_code, job_title, active, employment_type');
    const byId = Object.fromEntries((staff || []).map(s => [s.id, s]));

    $('#people').innerHTML = (data || []).map(p => {
      const s = byId[p.staff_id] || {};
      const on = new Set(p.modules || []);
      return `
      <div class="card">
        <div style="display:flex; align-items:flex-start; gap:12px">
          <div class="avatar">${esc(initials(p.full_name))}</div>
          <div class="row-main">
            <div class="row-title">${esc(p.full_name)}</div>
            <div class="row-sub">${esc(s.job_title || '')}${s.login_code ? ' \u00b7 code ' + esc(s.login_code) : ''}</div>
          </div>
          <span class="pill ${p.role_level === 'owner' ? 'pill--lime' : p.role_level === 'manager' ? 'pill--info' : 'pill--soon'}">${esc(p.role_level)}</span>
        </div>

        <div class="row-sub" style="margin:12px 0 10px">${esc(ROLE_NOTE[p.role_level] || '')}</div>

        <div style="display:flex; gap:7px; flex-wrap:wrap; margin-bottom:12px">
          <span class="pill ${p.has_pin ? 'pill--ok' : 'pill--no'}">${p.has_pin ? 'PIN set' : 'No PIN'}</span>
          <span class="pill ${p.has_passkey ? 'pill--ok' : 'pill--soon'}">${p.has_passkey ? 'Passkey' : 'No passkey'}</span>
          ${p.pin_must_change ? '<span class="pill pill--pend">Must change PIN</span>' : ''}
          ${p.modules_overridden ? '<span class="pill pill--info">Custom access</span>' : ''}
        </div>

        <div style="display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,160px),1fr)); gap:6px">
          ${MODULE_LIST.map(([id, label]) => `
            <label style="display:flex; align-items:center; gap:9px; text-transform:none;
                          letter-spacing:0; font-size:12.5px; color:#ddd; margin:0;
                          padding:8px 10px; border:1px solid var(--border); border-radius:9px;
                          cursor:pointer">
              <input type="checkbox" style="width:auto; margin:0" data-mod="${id}"
                     data-staff="${p.staff_id}" ${on.has(id) ? 'checked' : ''}>
              ${esc(label)}
            </label>`).join('')}
        </div>

        <div class="btn-row">
          <button class="btn btn--sm" data-save="${p.staff_id}">Save access</button>
          <button class="btn btn--sm btn--ghost" data-reset="${p.staff_id}">Reset PIN</button>
          <button class="btn btn--sm btn--ghost" data-enrol="${p.staff_id}">Enrolment code</button>
          <button class="btn btn--sm btn--ghost" data-role="${p.staff_id}">Change role</button>
          ${p.modules_overridden ? `<button class="btn btn--sm btn--ghost" data-default="${p.staff_id}">Back to role default</button>` : ''}
          <button class="btn btn--sm btn--ghost" style="color:var(--red);border-color:var(--red)" data-del="${p.staff_id}" data-delname="${esc(p.full_name)}">Remove</button>
        </div>
      </div>`;
    }).join('') || '<div class="empty">Nobody yet.</div>';

    $$('[data-save]').forEach(b => b.addEventListener('click', () => saveModules(b.dataset.save)));
    $$('[data-reset]').forEach(b => b.addEventListener('click', () => resetPin(b.dataset.reset)));
    $$('[data-enrol]').forEach(b => b.addEventListener('click', () => makeCode(b.dataset.enrol)));
    $$('[data-role]').forEach(b => b.addEventListener('click', () => changeRole(b.dataset.role)));
    $$('[data-default]').forEach(b => b.addEventListener('click', () => clearOverride(b.dataset.default)));
    $$('[data-del]').forEach(b => b.addEventListener('click', () => deletePerson(b.dataset.del, b.dataset.delname)));
  }

  // ── actions ─────────────────────────────────────────────────────────
  async function saveModules(id) {
    const mods = $$(`[data-staff="${id}"]`).filter(c => c.checked).map(c => c.dataset.mod);
    if (id === app.me.id && !mods.includes('access')) {
      return toast('You would lock yourself out of this screen', true);
    }
    const { error } = await app.sb.from('staff').update({ modules: mods }).eq('id', id);
    toast(error ? (error.message || 'Could not save') : 'Access updated', !!error);
    if (!error) load();
  }

  async function clearOverride(id) {
    const { error } = await app.sb.from('staff').update({ modules: null }).eq('id', id);
    toast(error ? (error.message || 'Failed') : 'Back to role default', !!error);
    if (!error) load();
  }

  async function deletePerson(id, name) {
    if (id === app.me.id) return toast('You cannot remove yourself', true);
    sheet.open(`
      <div class="h1" style="font-size:25px;margin:0 0 4px">Remove ${esc(name)}?</div>
      <p class="sub">This deactivates their account. They won't be able to sign in and won't
      appear in the team list. Their history (punches, leave, bookings) stays in the audit log.</p>
      <button class="btn" style="background:var(--red);color:#fff" id="d-go">Remove ${esc(name)}</button>
      <button class="btn btn--ghost" id="d-x">Cancel</button>`);
    $('#d-x').onclick = sheet.close;
    $('#d-go').onclick = async () => {
      const { error } = await app.sb.from('staff').update({ active: false }).eq('id', id);
      if (error) return toast(error.message || 'Could not remove', true);
      sheet.close(); toast(`${name} removed`); load();
    };
  }

  async function changeRole(id) {
    sheet.open(`
      <div class="h1" style="font-size:25px;margin:0 0 4px">Change role.</div>
      <p class="sub" style="margin-bottom:0">Role sets the default screens. Anything switched on by
      hand for this person stays switched on until you put them back on the default.</p>
      <label>Role</label>
      <select id="r-sel">
        <option value="casual">Casual \u2014 Team only</option>
        <option value="staff">Staff \u2014 Directory and Team</option>
        <option value="manager">Manager \u2014 operational screens, no pay or Reports</option>
        <option value="owner">Owner \u2014 everything</option>
      </select>
      <button class="btn" id="r-go">Change role</button>
      <button class="btn btn--ghost" id="r-x">Cancel</button>`);
    $('#r-x').onclick = sheet.close;
    $('#r-go').onclick = async () => {
      const role = $('#r-sel').value;
      if (id === app.me.id && role !== 'owner') {
        return toast('You cannot demote yourself', true);
      }
      const { error } = await app.sb.from('staff').update({ role_level: role }).eq('id', id);
      if (error) return toast(error.message || 'Failed', true);
      sheet.close(); toast('Role changed'); load();
    };
  }

  async function resetPin(id) {
    const pin = String(Math.floor(100000 + Math.random() * 900000));
    sheet.open(`
      <div class="h1" style="font-size:25px;margin:0 0 4px">Reset PIN.</div>
      <p class="sub">Read it to them, don't message it. They'll be made to change it the first time
      they sign in, so it stops working after that.</p>
      <div class="card" style="text-align:center; padding:26px">
        <div style="font-size:46px; font-weight:900; font-style:italic; letter-spacing:6px;
                    color:var(--lime); font-variant-numeric:tabular-nums">${pin}</div>
      </div>
      <button class="btn" id="p-go">Set this PIN</button>
      <button class="btn btn--ghost" id="p-x">Cancel</button>`);
    $('#p-x').onclick = sheet.close;
    $('#p-go').onclick = async () => {
      const { error } = await app.sb.rpc('set_pin', {
        p_staff_id: id, p_pin: pin, p_forced: true,
      });
      if (error) return toast(error.message || 'Could not set PIN', true);
      sheet.close(); toast('PIN reset \u2014 they must change it on next sign-in'); load();
    };
  }

  async function makeCode(id) {
    const AL = 'ACDEFGHJKMNPQRTUVWXY2346789';
    const code = Array.from({ length: 6 }, () => AL[Math.floor(Math.random() * AL.length)]).join('');
    const expires = new Date(Date.now() + 7 * 864e5).toISOString();
    const { error } = await app.sb.from('enrolment_codes')
      .insert({ code, staff_id: id, expires_at: expires });
    if (error) return toast(error.message || 'Could not create code', true);
    sheet.open(`
      <div class="h1" style="font-size:25px;margin:0 0 4px">Enrolment code.</div>
      <p class="sub">For adding Face ID on their phone. Single use, expires in 7 days, and only ever
      binds one device.</p>
      <div class="card" style="text-align:center; padding:26px">
        <div style="font-size:40px; font-weight:900; font-style:italic; letter-spacing:5px;
                    color:var(--lime)">${code}</div>
      </div>
      <button class="btn" id="c-x">Done</button>`);
    $('#c-x').onclick = () => { sheet.close(); load(); };
  }

  async function addPerson() {
    sheet.open(`
      <div class="h1" style="font-size:25px;margin:0 0 4px">Add someone.</div>
      <label>Full name</label><input id="a-name" placeholder="Jorden-Lee Daid">
      <label>What they're called</label><input id="a-pref" placeholder="Jorden">
      <label>Sign-in code</label><input id="a-code" placeholder="JORDEN">
      <label>Job title</label><input id="a-job" placeholder="Studio assistant">
      <label>Role</label>
      <select id="a-role">
        <option value="casual">Casual \u2014 Team only</option>
        <option value="staff" selected>Staff \u2014 Directory and Team</option>
        <option value="manager">Manager \u2014 operational screens</option>
        <option value="owner">Owner \u2014 everything</option>
      </select>
      <label>Days a week</label>
      <input id="a-days" type="number" min="1" max="7" step="0.5" value="5">
      <p class="sub" style="margin:12px 0 0">Days a week drives leave accrual, so get it right \u2014
      15 working days a year is for a 5-day week and pro-rates from there.</p>
      <button class="btn" id="a-go">Add</button>
      <button class="btn btn--ghost" id="a-x">Cancel</button>`);
    $('#a-x').onclick = sheet.close;
    $('#a-go').onclick = async () => {
      const name = $('#a-name').value.trim();
      const code = $('#a-code').value.trim().toUpperCase();
      if (!name || !code) return toast('Name and sign-in code are needed', true);
      const { error } = await app.sb.from('staff').insert({
        full_name: name,
        preferred_name: $('#a-pref').value.trim() || name.split(' ')[0],
        login_code: code,
        job_title: $('#a-job').value.trim(),
        role_level: $('#a-role').value,
        days_per_week: Number($('#a-days').value) || 5,
      });
      if (error) return toast(error.message || 'Could not add', true);
      sheet.close(); toast(`${name} added \u2014 now set a PIN`); load();
    };
  }
}
