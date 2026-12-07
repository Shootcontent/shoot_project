/**
 * Settings — personal device settings for each staff member.
 *
 * Face ID / biometric setup, sign out, device info.
 */
import { app, can } from '../app.js';
import { $, toast, esc } from '../ui.js';

export async function renderSettings(el) {
  const sb = app.sb;
  const me = app.me;

  // Check biometric support
  let bioAvail = false;
  let hasPasskey = false;
  try {
    if (window.PublicKeyCredential) {
      bioAvail = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    }
  } catch {}

  // Check if user already has a passkey
  try {
    const { data } = await sb.from('my_access')
      .select('has_passkey').eq('staff_id', me.id).maybeSingle();
    hasPasskey = !!data?.has_passkey;
  } catch {}

  el.innerHTML = `
    <div class="sect">Sign-in</div>
    <div class="card">
      <div style="display:flex;align-items:center;gap:14px;margin-bottom:14px">
        <div style="font-size:32px">${hasPasskey ? '&#x1F513;' : '&#x1F512;'}</div>
        <div>
          <div style="font-size:15px;font-weight:700">Face ID / Biometrics</div>
          <div style="font-size:12.5px;color:var(--mid);margin-top:3px">
            ${hasPasskey
              ? 'Enabled on this device. You can sign in with Face ID or fingerprint.'
              : bioAvail
                ? 'Not set up yet. Enable it to sign in faster.'
                : 'Not supported on this browser.'}
          </div>
        </div>
      </div>
      ${bioAvail && !hasPasskey ? '<button class="btn" id="bio-setup">Enable Face ID</button>' : ''}
      ${hasPasskey ? '<div class="pill pill--ok" style="display:inline-block">Active</div>' : ''}
      ${!bioAvail ? '<div class="pill pill--soon" style="display:inline-block">Not available</div>' : ''}
    </div>

    <div class="sect">Session</div>
    <div class="card">
      <div style="font-size:13px;color:var(--mid);margin-bottom:14px">
        Signed in as <strong style="color:var(--white)">${esc(me.full_name)}</strong>
        via ${app.authMethod === 'passkey' ? 'Face ID' : 'PIN'}
      </div>
      <button class="btn btn--ghost" id="set-signout">Sign out</button>
    </div>

    <div class="sect">Device</div>
    <div class="card">
      <div style="font-size:12px;color:var(--dim);line-height:1.6">
        Your PIN still works as a fallback even with Face ID enabled.<br>
        Face ID is tied to this device — set it up on each device you use.
      </div>
    </div>
  `;

  // Wire up biometric setup
  const setupBtn = el.querySelector('#bio-setup');
  if (setupBtn) {
    setupBtn.addEventListener('click', async () => {
      setupBtn.disabled = true;
      setupBtn.textContent = 'Setting up\u2026';
      try {
        const b64url = {
          dec: s => Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')), c => c.charCodeAt(0)),
          enc: b => btoa(String.fromCharCode(...new Uint8Array(b)))
                  .replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')
        };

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
        // Re-render to show updated state
        await renderSettings(el);
      } catch (e) {
        setupBtn.disabled = false;
        setupBtn.textContent = 'Enable Face ID';
        if (e.name !== 'NotAllowedError') {
          toast(e.message || 'Could not set up Face ID', true);
        }
      }
    });
  }

  // Wire up sign out
  el.querySelector('#set-signout')?.addEventListener('click', () => {
    sessionStorage.removeItem('shoot_tok');
    location.reload();
  });
}
