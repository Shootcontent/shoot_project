/**
 * SHOOT. Manage — application shell.
 *
 * Uses the existing admin session (PIN login at /admin/).
 * After session validation, fetches a per-staff Supabase JWT
 * via /api/admin/ops-token so RLS works per person.
 */
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { $, $$, esc, initials, toast, sheet, ICON } from './ui.js';
import { MODULES } from './modules/index.js';

export { $, $$, esc, toast, sheet, ICON } from './ui.js';

// ── state ──────────────────────────────────────────────────────────────
export const app = { sb: null, me: null, token: null };

const ROLE_RANK = { casual: 0, staff: 1, manager: 2, owner: 3 };
export const can = need => ROLE_RANK[app.me?.role_level ?? 'casual'] >= ROLE_RANK[need];

// ══ AUTH (reuses existing admin session) ══════════════════════════════
async function init() {
  const msg = $('#gateMsg');

  // 1. Check admin session
  const meRes = await fetch('/api/admin/me');
  if (!meRes.ok) {
    window.location.href = '/admin/';
    return;
  }

  // 2. Fetch staff list + Supabase config
  msg.textContent = 'Loading staff…';
  const listRes = await fetch('/api/admin/ops-token');
  if (!listRes.ok) {
    msg.textContent = 'Could not load staff. Is the ops schema set up?';
    return;
  }
  const { staff: staffList, config } = await listRes.json();

  if (!staffList || staffList.length === 0) {
    msg.textContent = 'No staff members found. Insert at least one row in ops.staff.';
    return;
  }

  // 3. Auto-select if one person, otherwise show picker
  const saved = sessionStorage.getItem('shoot_staff');
  const match = saved && staffList.find(s => s.id === saved);

  if (match) {
    await selectStaff(match.id, config);
  } else if (staffList.length === 1) {
    await selectStaff(staffList[0].id, config);
  } else {
    showPicker(staffList, config);
  }
}

function showPicker(staffList, config) {
  const picker = $('#staffPicker');
  picker.innerHTML = staffList.map(s =>
    `<option value="${s.id}">${esc(s.preferred_name || s.full_name)} — ${s.role_level}</option>`
  ).join('');
  picker.classList.remove('hide');

  const btn = $('#continueBtn');
  btn.classList.remove('hide');
  btn.onclick = () => selectStaff(picker.value, config);

  $('#gateMsg').textContent = 'Who are you?';
}

async function selectStaff(staffId, config) {
  const msg = $('#gateMsg');
  msg.textContent = 'Signing in…';
  try {
    const r = await fetch('/api/admin/ops-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ staff_id: staffId })
    });
    if (!r.ok) {
      const err = await r.json().catch(() => ({}));
      throw new Error(err.error || 'Could not get token.');
    }
    const { token } = await r.json();
    sessionStorage.setItem('shoot_staff', staffId);
    await boot(token, config);
  } catch (e) {
    msg.textContent = e.message || 'Could not sign in.';
  }
}

function signOut() {
  sessionStorage.removeItem('shoot_staff');
  window.location.href = '/admin/';
}

// ══ BOOT ═══════════════════════════════════════════════════════════════
async function boot(token, config) {
  app.token = token;
  app.sb = createClient(config.url, config.anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth:   { persistSession: false, autoRefreshToken: false },
    db:     { schema: 'ops' }
  });

  let claims;
  try { claims = JSON.parse(atob(token.split('.')[1])); }
  catch { $('#gateMsg').textContent = 'Invalid token.'; return; }

  const { data: staff, error } = await app.sb
    .from('staff').select('*').eq('id', claims.staff_id).single();
  if (error || !staff) {
    console.error('[boot] staff query error:', error);
    $('#gateMsg').textContent = `Could not load profile: ${error?.message || 'no data'}`;
    return;
  }
  app.me = staff;

  $('#meAv').textContent = initials(staff.full_name);
  $('#gate').style.display = 'none';
  $('#shell').classList.add('on');

  buildNav();
  await route(location.hash.slice(1) || defaultModule());
}

// ══ NAV & ROUTING ══════════════════════════════════════════════════════
const visible = () => MODULES.filter(m => can(m.minRole));
const defaultModule = () => can('manager') ? 'dashboard' : 'team';

function buildNav() {
  const mods = visible();

  const groups = {};
  mods.forEach(m => (groups[m.group] ??= []).push(m));
  $('#rail').innerHTML =
    `<div class="rail-brand">SHOOT<span>.</span></div>` +
    Object.entries(groups).map(([g, list]) => `
      <div class="rail-group">${esc(g)}</div>
      ${list.map(m => `<a data-go="${m.id}">${m.icon}${esc(m.title)}</a>`).join('')}
    `).join('');

  const pinned = mods.filter(m => m.pinned).slice(0, 4);
  $('#bottomNav').innerHTML =
    pinned.map(m => `<button data-go="${m.id}">${m.icon}${esc(m.short || m.title)}</button>`).join('') +
    `<button data-more="1">${ICON.more}More</button>`;

  $$('[data-go]').forEach(el => el.addEventListener('click', () => route(el.dataset.go)));
  $('[data-more]')?.addEventListener('click', () => {
    sheet.open(`<div class="h1" style="font-size:24px;margin:0 0 18px">All screens.</div>` +
      mods.map(m => `<div class="row" data-jump="${m.id}" style="cursor:pointer">
        <div class="row-main"><div class="row-title">${esc(m.title)}</div>
        <div class="row-sub">${esc(m.blurb)}</div></div>
        ${m.built ? '' : '<span class="pill pill--soon">Soon</span>'}
      </div>`).join(''));
    $$('[data-jump]').forEach(el =>
      el.addEventListener('click', () => { sheet.close(); route(el.dataset.jump); }));
  });
}

let currentCleanup = null;

export async function route(id) {
  const mod = visible().find(m => m.id === id) || visible()[0];
  if (!mod) return;

  if (typeof currentCleanup === 'function') { try { currentCleanup(); } catch {} }
  currentCleanup = null;

  history.replaceState(null, '', '#' + mod.id);
  $$('[data-go]').forEach(el => el.classList.toggle('on', el.dataset.go === mod.id));

  const host = $('#views');
  host.innerHTML = `<h1 class="h1">${esc(mod.title)}.</h1><p class="sub">${esc(mod.blurb)}</p><div id="mod"></div>`;

  try {
    currentCleanup = await mod.render($('#mod'));
  } catch (e) {
    console.error('[module]', mod.id, e);
    $('#mod').innerHTML = `<div class="empty">This screen could not load.<br><span style="color:var(--dim);font-size:12px">${esc(e.message || '')}</span></div>`;
  }
  window.scrollTo(0, 0);
}

// ── wire up ────────────────────────────────────────────────────────────
$('#outBtn').addEventListener('click', signOut);
$('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet') sheet.close(); });
window.addEventListener('hashchange', () => route(location.hash.slice(1)));

init().catch(e => {
  console.error('[init]', e);
  $('#gateMsg').textContent = 'Could not start. Check the console.';
});

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/admin/manage/sw.js').catch(() => {});
