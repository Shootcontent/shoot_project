/**
 * SHOOT. Manage — application shell.
 *
 * Owns: auth (PIN + passkey), role gating, routing, navigation, shared UI.
 * Owns no business logic — every screen is a module in /modules.
 */
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { $, $$, esc, initials, toast, sheet, ICON } from './ui.js';
import { MODULES } from './modules/index.js';

export { $, $$, esc, toast, sheet, ICON } from './ui.js';

// ── state ──────────────────────────────────────────────────────────────
export const app = { sb: null, me: null, token: null, authMethod: 'pin' };

const ROLE_RANK = { casual: 0, staff: 1, manager: 2, owner: 3 };
export const can = need => ROLE_RANK[app.me?.role_level ?? 'casual'] >= ROLE_RANK[need];

// ══ AUTH ═══════════════════════════════════════════════════════════════
const b64url = {
  dec: s => Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')), c => c.charCodeAt(0)),
  enc: b => btoa(String.fromCharCode(...new Uint8Array(b)))
          .replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')
};

async function signIn() {
  const msg = $('#gateMsg');
  if (!window.PublicKeyCredential) { msg.textContent = 'This browser has no passkey support.'; return; }
  try {
    msg.textContent = 'Waiting for Face ID\u2026';
    const opts = await (await fetch('/api/admin/auth-challenge', { method:'POST' })).json();
    if (opts.error) throw new Error(opts.error);
    opts.challenge = b64url.dec(opts.challenge);
    (opts.allowCredentials || []).forEach(c => c.id = b64url.dec(c.id));

    const cred = await navigator.credentials.get({ publicKey: opts });
    const r = await fetch('/api/admin/auth-verify', {
      method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({
        id: cred.id, rawId: b64url.enc(cred.rawId), type: cred.type,
        response: {
          clientDataJSON:    b64url.enc(cred.response.clientDataJSON),
          authenticatorData: b64url.enc(cred.response.authenticatorData),
          signature:         b64url.enc(cred.response.signature),
          userHandle:        cred.response.userHandle ? b64url.enc(cred.response.userHandle) : null
        }
      })
    });
    const out = await r.json();
    if (!r.ok || out.error) throw new Error(out.error || 'Sign-in failed');
    sessionStorage.setItem('shoot_tok', out.token);
    await boot(out.token);
  } catch (e) {
    msg.textContent = e.name === 'NotAllowedError' ? 'Cancelled.' : (e.message || 'Could not sign in.');
  }
}

async function enrol() {
  const msg = $('#gateMsg');
  const code = prompt('Enrolment code from Elad:');
  if (!code) return;
  try {
    msg.textContent = 'Registering this device\u2026';
    const opts = await (await fetch('/api/admin/auth-register-begin', {
      method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ code })
    })).json();
    if (opts.error) throw new Error(opts.error);
    opts.challenge = b64url.dec(opts.challenge);
    opts.user.id   = b64url.dec(opts.user.id);
    (opts.excludeCredentials || []).forEach(c => c.id = b64url.dec(c.id));

    const cred = await navigator.credentials.create({ publicKey: opts });
    const r = await fetch('/api/admin/auth-register-finish', {
      method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({
        code, id: cred.id, rawId: b64url.enc(cred.rawId), type: cred.type,
        response: {
          clientDataJSON:    b64url.enc(cred.response.clientDataJSON),
          attestationObject: b64url.enc(cred.response.attestationObject)
        }
      })
    });
    const out = await r.json();
    if (!r.ok || out.error) throw new Error(out.error || 'Registration failed');
    msg.textContent = 'Device registered. Now sign in with Face ID.';
  } catch (e) {
    msg.textContent = e.name === 'NotAllowedError' ? 'Cancelled.' : (e.message || 'Could not register.');
  }
}

async function pinSignIn() {
  const msg = $('#gateMsg');
  const codeEl = $('#pinCode'), pinEl = $('#pinPin');
  const login_code = (codeEl?.value || '').trim().toUpperCase();
  const pin = (pinEl?.value || '').trim();
  if (!login_code || !/^[0-9]{6}$/.test(pin)) {
    msg.textContent = 'Sign-in code and a 6-digit PIN.'; return;
  }
  try {
    msg.textContent = 'Checking\u2026';
    const r = await fetch('/api/admin/auth-pin-login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ login_code, pin })
    });
    const out = await r.json();
    if (!r.ok || out.error) throw new Error(out.error || 'Sign-in failed');
    if (pinEl) pinEl.value = '';
    sessionStorage.setItem('shoot_tok', out.token);
    await boot(out.token);
  } catch (e) {
    msg.textContent = e.message || 'Could not sign in.';
  }
}

/** A PIN the owner issued is a shared secret. Change it before anything else. */
async function forcePinChange() {
  $('#gate').style.display = 'none';
  $('#shell').classList.add('on');
  $('#views').innerHTML = `
    <h1 class="h1">New PIN.</h1>
    <p class="sub">That PIN was set for you, so someone else knows it. Pick your own before
    you carry on \u2014 it is what clocks you in and out, and attendance is pay.</p>
    <div style="max-width:380px">
      <label for="np1">New 6-digit PIN</label>
      <input id="np1" type="password" inputmode="numeric" maxlength="6" autocomplete="new-password">
      <label for="np2">Again</label>
      <input id="np2" type="password" inputmode="numeric" maxlength="6" autocomplete="new-password">
      <button class="btn" id="npGo">Set my PIN</button>
      <p class="sub" id="npMsg" style="min-height:22px;margin-top:12px"></p>
    </div>`;
  $('#npGo').addEventListener('click', async () => {
    const a = $('#np1').value.trim(), b = $('#np2').value.trim();
    if (!/^[0-9]{6}$/.test(a)) return ($('#npMsg').textContent = 'Six digits.');
    if (a !== b)               return ($('#npMsg').textContent = 'Those do not match.');
    const { error } = await app.sb.rpc('set_pin', {
      p_staff_id: app.me.id, p_pin: a, p_forced: false,
    });
    if (error) return ($('#npMsg').textContent = error.message || 'Could not set that PIN.');
    location.reload();
  });
}

function signOut() {
  sessionStorage.removeItem('shoot_tok');
  location.reload();
}

// ── biometric enrollment prompt (like BCW) ──────────────────────────
async function offerBiometricEnrol() {
  if (!window.PublicKeyCredential) return;
  const avail = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().catch(() => false);
  if (!avail) return;

  // Already has a passkey? Skip.
  const { data: access } = await app.sb
    .from('my_access').select('has_passkey').eq('staff_id', app.me.id).maybeSingle();
  if (access?.has_passkey) return;

  // Show prompt after a beat
  setTimeout(() => {
    sheet.open(`
      <div style="text-align:center;padding:8px 0 4px">
        <div style="font-size:48px;margin-bottom:14px">\ud83d\udd12</div>
        <div class="h1" style="font-size:22px;margin:0 0 8px">Enable Face ID?</div>
        <p class="sub" style="margin:0 0 22px">Use Face ID or fingerprint to sign in faster next time. Your PIN still works.</p>
        <button class="btn" id="bio-yes">Enable</button>
        <button class="btn btn--ghost" id="bio-no" style="margin-top:8px">Not now</button>
      </div>`);
    $('#bio-no').onclick = sheet.close;
    $('#bio-yes').onclick = async () => {
      sheet.close();
      const msg = $('#gateMsg');
      try {
        // JWT path — no enrolment code needed
        const opts = await (await fetch('/api/admin/auth-register-begin', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({})
        })).json();
        if (opts.error) throw new Error(opts.error);
        opts.challenge = b64url.dec(opts.challenge);
        opts.user.id   = b64url.dec(opts.user.id);
        (opts.excludeCredentials || []).forEach(c => c.id = b64url.dec(c.id));

        const cred = await navigator.credentials.create({ publicKey: opts });
        const r = await fetch('/api/admin/auth-register-finish', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: cred.id, rawId: b64url.enc(cred.rawId), type: cred.type,
            response: {
              clientDataJSON:    b64url.enc(cred.response.clientDataJSON),
              attestationObject: b64url.enc(cred.response.attestationObject)
            }
          })
        });
        const out = await r.json();
        if (!r.ok || out.error) throw new Error(out.error || 'Registration failed');
        toast('Face ID enabled — use it next time you sign in');
      } catch (e) {
        if (e.name !== 'NotAllowedError') toast(e.message || 'Could not set up Face ID', true);
      }
    };
  }, 1200);
}

// ══ BOOT ═══════════════════════════════════════════════════════════════
function bootError(msg) {
  const booting = document.getElementById('booting');
  const bootMsg = document.getElementById('bootMsg');
  const gate = $('#gate');
  if (booting) booting.style.display = 'none';
  if (gate) gate.style.display = '';
  $('#gateMsg').textContent = msg;
}

async function boot(token) {
  const cfg = await (await fetch('/api/admin/auth-config')).json();
  if (cfg.error) { bootError('Server not configured.'); return; }

  app.token = token;
  app.sb = createClient(cfg.url, cfg.anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth:   { persistSession: false, autoRefreshToken: false },
    db:     { schema: 'ops' }
  });

  let claims;
  try { claims = JSON.parse(atob(token.split('.')[1])); }
  catch { bootError('That session is not valid.'); return; }

  if (claims.exp && claims.exp * 1000 < Date.now()) {
    sessionStorage.removeItem('shoot_tok');
    bootError('Session expired. Sign in again.');
    return;
  }

  const { data: staff, error } = await app.sb
    .from('staff').select('*').eq('id', claims.staff_id).single();
  if (error || !staff) { bootError('Could not load your profile.'); return; }
  app.me = staff;
  app.authMethod = claims.amr || 'passkey';

  // Which screens this person may open
  const { data: access } = await app.sb
    .from('my_access').select('modules, pin_must_change').eq('staff_id', staff.id).maybeSingle();
  app.modules = access?.modules ?? null;

  // A PIN the owner issued or reset is a shared secret until it's changed
  if (access?.pin_must_change) { await forcePinChange(); return; }

  $('#meAv').textContent = initials(staff.full_name);
  $('#gate').style.display = 'none';
  const booting = document.getElementById('booting');
  if (booting) booting.style.display = 'none';
  $('#shell').classList.add('on');

  buildNav();
  await route(location.hash.slice(1) || defaultModule());

  // After PIN login, offer to set up Face ID (like BCW)
  if (app.authMethod === 'pin') offerBiometricEnrol();
}

// ══ NAV & ROUTING ══════════════════════════════════════════════════════
const visible = () => MODULES.filter(m =>
  can(m.minRole) && (!app.modules || app.modules.includes(m.id)));

const defaultModule = () => {
  const ids = visible().map(m => m.id);
  for (const pick of [can('manager') ? 'dashboard' : 'team', 'team', 'directory']) {
    if (ids.includes(pick)) return pick;
  }
  return ids[0] ?? 'team';
};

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

// ── inject JWT into admin API calls ────────────────────────────────────
// Existing modules call /api/admin/* endpoints that check for the admin
// session cookie. With the new PIN/passkey auth we don't set that cookie,
// so we inject the JWT as a Bearer token. requireSession in _admin-auth.js
// accepts either.
const _origFetch = window.fetch;
window.fetch = function(input, init) {
  const url = typeof input === 'string' ? input : input?.url || '';
  if (url.startsWith('/api/admin/') && app.token) {
    init = { ...(init || {}) };
    const h = init.headers;
    if (h instanceof Headers) {
      if (!h.has('Authorization')) h.set('Authorization', `Bearer ${app.token}`);
    } else {
      init.headers = { ...h, Authorization: `Bearer ${app.token}` };
    }
  }
  return _origFetch.call(this, input, init);
};

// ── wire up ────────────────────────────────────────────────────────────
// PIN login + staff list are handled by inline script in index.html
// (runs instantly, doesn't wait for this ES module to load)
$('#signinBtn')?.addEventListener('click', signIn);
$('#enrolBtn')?.addEventListener('click', enrol);
$('#outBtn')?.addEventListener('click', signOut);
$('#sheet')?.addEventListener('click', e => { if (e.target.id === 'sheet') sheet.close(); });
window.addEventListener('hashchange', () => route(location.hash.slice(1)));

// Boot with saved token, or poll for one (inline script may set it after module starts loading)
function tryBoot() {
  const tok = sessionStorage.getItem('shoot_tok');
  if (!tok) return;
  boot(tok).catch(e => {
    console.error('[boot]', e);
    sessionStorage.removeItem('shoot_tok');
    const gate = $('#gate');
    const booting = document.getElementById('booting');
    if (booting) booting.style.display = 'none';
    if (gate) gate.style.display = '';
    $('#gateMsg').textContent = 'Could not restore your session.';
  });
}
tryBoot();
// If no token yet, check again shortly (user may still be logging in via inline script)
if (!sessionStorage.getItem('shoot_tok')) {
  const poll = setInterval(() => {
    if (sessionStorage.getItem('shoot_tok')) { clearInterval(poll); tryBoot(); }
  }, 500);
  // Stop polling after 5 minutes
  setTimeout(() => clearInterval(poll), 300000);
}


if ('serviceWorker' in navigator) {
  // Unregister any old service workers from /admin/manage/
  navigator.serviceWorker.getRegistrations().then(regs => {
    for (const r of regs) {
      if (r.scope.includes('/admin/manage')) r.unregister();
    }
  });
  navigator.serviceWorker.register('/manage/sw.js').catch(() => {});
}
