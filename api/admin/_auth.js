/**
 * WebAuthn (passkey) + PIN authentication for the SHOOT. team app.
 *
 * Lives inside the admin catch-all to stay within Vercel Hobby's 12-function
 * limit. Called as /api/admin/auth-{action}:
 *   POST /api/admin/auth-challenge
 *   POST /api/admin/auth-verify
 *   POST /api/admin/auth-register-begin
 *   POST /api/admin/auth-register-finish
 *   POST /api/admin/auth-pin-login
 *   GET  /api/admin/auth-config
 */

import {
  generateAuthenticationOptions, verifyAuthenticationResponse,
  generateRegistrationOptions,   verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { createClient } from '@supabase/supabase-js';
import jwt from 'jsonwebtoken';

const RP_ID     = process.env.RP_ID;
const RP_ORIGIN = process.env.RP_ORIGIN;
// Accept both www and non-www origins for WebAuthn verification
const RP_ORIGINS = RP_ORIGIN ? [RP_ORIGIN,
  RP_ORIGIN.includes('://www.') ? RP_ORIGIN.replace('://www.', '://') : RP_ORIGIN.replace('://', '://www.')
] : [];
const RP_NAME   = 'SHOOT. Team';
const CHALLENGE_COOKIE = '__shoot_chal';
const TOKEN_TTL     = 60 * 60 * 12;
const PIN_TOKEN_TTL = 60 * 60 * 9;

const db = () => createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY, {
  auth: { persistSession: false },
  db:   { schema: 'ops' },
});

const b64url = {
  enc: buf => Buffer.from(buf).toString('base64url'),
  dec: str => Buffer.from(str, 'base64url'),
};

function setChallenge(res, value) {
  res.setHeader('Set-Cookie',
    `${CHALLENGE_COOKIE}=${value}; Path=/api/admin; HttpOnly; Secure; SameSite=Strict; Max-Age=300`);
}
function clearChallenge(res) {
  res.setHeader('Set-Cookie',
    `${CHALLENGE_COOKIE}=; Path=/api/admin; HttpOnly; Secure; SameSite=Strict; Max-Age=0`);
}
function getChallenge(req) {
  const raw = req.headers.cookie || '';
  const hit = raw.split(';').map(s => s.trim()).find(s => s.startsWith(CHALLENGE_COOKIE + '='));
  return hit ? decodeURIComponent(hit.slice(CHALLENGE_COOKIE.length + 1)) : null;
}

function mintToken(staff, amr) {
  return jwt.sign({
    sub:        staff.id,
    role:       'authenticated',
    staff_id:   staff.id,
    role_level: staff.role_level,
    amr,
    name:       staff.full_name,
  }, process.env.SUPABASE_JWT_SECRET, {
    expiresIn: amr === 'pin' ? PIN_TOKEN_TTL : TOKEN_TTL,
  });
}

function requiredEnv(res, keys) {
  const missing = keys.filter(k => !process.env[k]);
  if (missing.length) {
    res.status(500).json({ error: `Server not configured: ${missing.join(', ')}` });
    return false;
  }
  return true;
}

// ── auth-staff-list: names for the sign-in dropdown ────────────────────
export async function authStaffList(req, res) {
  res.setHeader('Cache-Control', 'public, max-age=60');
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  if (!requiredEnv(res, ['SUPABASE_URL','SUPABASE_SERVICE_KEY'])) return;
  const sb = db();
  const { data } = await sb.from('staff')
    .select('login_code, preferred_name')
    .eq('active', true)
    .order('preferred_name');
  return res.status(200).json({ staff: (data || []).map(s => ({ code: s.login_code, name: s.preferred_name })) });
}

// ── auth-config: public Supabase client config ─────────────────────────
export async function authConfig(req, res) {
  res.setHeader('Cache-Control', 'public, max-age=300');
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  const url     = process.env.SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY;
  if (!url || !anonKey) return res.status(500).json({ error: 'Not configured' });
  return res.status(200).json({ url, anonKey });
}

// ── auth-challenge ─────────────────────────────────────────────────────
export async function authChallenge(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!requiredEnv(res, ['SUPABASE_URL','SUPABASE_SERVICE_KEY','SUPABASE_JWT_SECRET','RP_ID','RP_ORIGIN'])) return;
  try {
    const options = await generateAuthenticationOptions({
      rpID: RP_ID,
      userVerification: 'required',
      allowCredentials: [],
    });
    setChallenge(res, options.challenge);
    return res.status(200).json(options);
  } catch (err) {
    console.error('[auth] challenge', err);
    return res.status(500).json({ error: 'Something went wrong.' });
  }
}

// ── auth-verify ────────────────────────────────────────────────────────
export async function authVerify(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!requiredEnv(res, ['SUPABASE_URL','SUPABASE_SERVICE_KEY','SUPABASE_JWT_SECRET','RP_ID','RP_ORIGIN'])) return;
  const sb = db();
  try {
    const expected = getChallenge(req);
    if (!expected) return res.status(400).json({ error: 'Challenge expired. Try again.' });

    const body = req.body || {};
    const { data: cred } = await sb.from('webauthn_creds')
      .select('*').eq('cred_id', body.id).maybeSingle();
    if (!cred) return res.status(401).json({ error: 'This device is not registered.' });

    const verification = await verifyAuthenticationResponse({
      response: body,
      expectedChallenge: expected,
      expectedOrigin: RP_ORIGINS,
      expectedRPID: RP_ID,
      requireUserVerification: true,
      credential: {
        id: cred.cred_id,
        publicKey: b64url.dec(cred.public_key),
        counter: Number(cred.counter),
        transports: cred.transports || undefined,
      },
    });

    if (!verification.verified) {
      clearChallenge(res);
      return res.status(401).json({ error: 'Could not verify that passkey.' });
    }

    const newCounter = verification.authenticationInfo.newCounter;
    if (newCounter !== 0 && newCounter <= Number(cred.counter)) {
      clearChallenge(res);
      return res.status(401).json({ error: 'Credential replay detected. Tell Elad.' });
    }

    await sb.from('webauthn_creds')
      .update({ counter: newCounter, last_used: new Date().toISOString() })
      .eq('id', cred.id);

    const { data: staff } = await sb.from('staff')
      .select('id, full_name, role_level, active').eq('id', cred.staff_id).single();
    if (!staff?.active) {
      clearChallenge(res);
      return res.status(403).json({ error: 'This account is not active.' });
    }

    clearChallenge(res);
    return res.status(200).json({ token: mintToken(staff, 'passkey'), staff_id: staff.id });
  } catch (err) {
    console.error('[auth] verify', err);
    return res.status(500).json({ error: 'Something went wrong signing you in.' });
  }
}

// ── auth-register-begin ────────────────────────────────────────────────
// Accepts EITHER an enrolment code (unauthenticated) OR a valid JWT
// (already signed in via PIN). The JWT path lets the app prompt "Set up
// Face ID?" right after PIN login — no code from the owner needed.
export async function authRegisterBegin(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!requiredEnv(res, ['SUPABASE_URL','SUPABASE_SERVICE_KEY','SUPABASE_JWT_SECRET','RP_ID','RP_ORIGIN'])) return;
  const sb = db();
  try {
    let staff;
    const code = (req.body?.code || '').trim().toUpperCase();

    // Path 1: JWT — already authenticated via PIN
    const auth = req.headers['authorization'] || '';
    if (!code && auth.startsWith('Bearer ')) {
      try {
        const claims = jwt.verify(auth.slice(7), process.env.SUPABASE_JWT_SECRET);
        const { data: s } = await sb.from('staff')
          .select('id, full_name, active').eq('id', claims.staff_id).single();
        if (!s?.active) return res.status(403).json({ error: 'This account is not active.' });
        staff = s;
      } catch {
        return res.status(401).json({ error: 'Session expired. Sign in again.' });
      }
    }

    // Path 2: enrolment code (original flow)
    if (!staff) {
      if (!code) return res.status(400).json({ error: 'Enrolment code required.' });
      const { data: row } = await sb.from('enrolment_codes')
        .select('*').eq('code', code).maybeSingle();
      if (!row)                              return res.status(400).json({ error: 'Unknown code.' });
      if (row.used_at)                       return res.status(400).json({ error: 'That code has already been used.' });
      if (new Date(row.expires_at) < new Date()) return res.status(400).json({ error: 'That code has expired.' });

      const { data: s } = await sb.from('staff')
        .select('id, full_name, active').eq('id', row.staff_id).single();
      if (!s?.active) return res.status(403).json({ error: 'This account is not active.' });
      staff = s;
    }

    const { data: existing } = await sb.from('webauthn_creds')
      .select('cred_id, transports').eq('staff_id', staff.id);

    const options = await generateRegistrationOptions({
      rpName: RP_NAME,
      rpID: RP_ID,
      userID: b64url.dec(Buffer.from(staff.id).toString('base64url')),
      userName: staff.full_name,
      userDisplayName: staff.full_name,
      attestationType: 'none',
      excludeCredentials: (existing || []).map(c => ({
        id: c.cred_id, transports: c.transports || undefined,
      })),
      authenticatorSelection: {
        residentKey: 'required',
        userVerification: 'required',
      },
    });

    setChallenge(res, `${options.challenge}|${staff.id}`);
    return res.status(200).json(options);
  } catch (err) {
    console.error('[auth] register-begin', err);
    return res.status(500).json({ error: err.message || 'Something went wrong.' });
  }
}

// ── auth-register-finish ───────────────────────────────────────────────
export async function authRegisterFinish(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!requiredEnv(res, ['SUPABASE_URL','SUPABASE_SERVICE_KEY','SUPABASE_JWT_SECRET','RP_ID','RP_ORIGIN'])) return;
  const sb = db();
  try {
    const stored = getChallenge(req);
    if (!stored) return res.status(400).json({ error: 'Challenge expired. Start again.' });
    const [expected, staffId] = stored.split('|');

    const verification = await verifyRegistrationResponse({
      response: req.body,
      expectedChallenge: expected,
      expectedOrigin: RP_ORIGINS,
      expectedRPID: RP_ID,
      requireUserVerification: true,
    });

    if (!verification.verified || !verification.registrationInfo) {
      clearChallenge(res);
      return res.status(400).json({ error: 'Could not register that device.' });
    }

    const { credential } = verification.registrationInfo;
    const { error } = await sb.from('webauthn_creds').insert({
      staff_id:   staffId,
      cred_id:    credential.id,
      public_key: b64url.enc(credential.publicKey),
      counter:    credential.counter,
      transports: credential.transports || [],
      label:      (req.headers['user-agent'] || '').slice(0, 80),
    });
    if (error) {
      clearChallenge(res);
      return res.status(400).json({ error: 'That device is already registered.' });
    }

    const usedCode = (req.body?.code || '').trim().toUpperCase();
    if (usedCode) {
      await sb.from('enrolment_codes')
        .update({ used_at: new Date().toISOString() })
        .eq('code', usedCode);
    }

    clearChallenge(res);
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('[auth] register-finish', err);
    return res.status(500).json({ error: err.message || 'Something went wrong.' });
  }
}

// ── auth-pin-login ─────────────────────────────────────────────────────
export async function authPinLogin(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!requiredEnv(res, ['SUPABASE_URL','SUPABASE_SERVICE_KEY','SUPABASE_JWT_SECRET'])) return;
  const sb = db();
  try {
    const login_code = String(req.body?.login_code || '').trim().toUpperCase();
    const pin        = String(req.body?.pin || '').trim();

    if (!login_code || !/^[0-9]{6}$/.test(pin)) {
      return res.status(400).json({ error: 'Sign-in code and a 6-digit PIN.' });
    }

    const { data, error } = await sb.rpc('verify_pin', {
      p_login_code: login_code, p_pin: pin,
    });

    if (error) {
      const locked = /Too many attempts/i.test(error.message || '');
      return res.status(locked ? 429 : 500)
                .json({ error: locked ? error.message : 'Could not sign you in.' });
    }

    const staff = Array.isArray(data) ? data[0] : data;
    if (!staff) {
      return res.status(401).json({ error: 'That code and PIN do not match.' });
    }

    return res.status(200).json({
      token: mintToken({ id: staff.staff_id, role_level: staff.role_level,
                         full_name: staff.full_name }, 'pin'),
      staff_id: staff.staff_id,
      pin_must_change: staff.pin_must_change,
    });
  } catch (err) {
    console.error('[auth] pin-login', err);
    return res.status(500).json({ error: 'Something went wrong signing you in.' });
  }
}
