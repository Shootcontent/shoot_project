/**
 * GET  /api/admin/ops-token  → staff list + Supabase client config
 * POST /api/admin/ops-token  → mint a Supabase JWT for a specific staff member
 *
 * Both require a valid admin session (the existing PIN login).
 * The JWT carries staff_id and role_level so RLS policies work per person.
 */

import { requireSession } from '../_admin-auth.js';
import { createClient } from '@supabase/supabase-js';
import jwt from 'jsonwebtoken';

const TOKEN_TTL = 60 * 60 * 12; // 12 hours

function opsClient() {
  return createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY, {
    auth: { persistSession: false },
    db: { schema: 'ops' },
  });
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  const session = await requireSession(req, res);
  if (!session) return;

  const sb = opsClient();

  // GET — return active staff list + client config
  if (req.method === 'GET') {
    const { data: staff, error } = await sb.from('staff')
      .select('id, full_name, preferred_name, role_level, active')
      .eq('active', true)
      .order('full_name');

    if (error) {
      console.error('[ops-token] staff list error:', error.message);
      return res.status(500).json({ error: 'Could not load staff list.' });
    }

    return res.status(200).json({
      staff: staff || [],
      config: {
        url: process.env.SUPABASE_URL,
        anonKey: process.env.SUPABASE_ANON_KEY,
      }
    });
  }

  // POST — mint a Supabase JWT for the selected staff member
  if (req.method === 'POST') {
    const { staff_id } = req.body || {};
    if (!staff_id) return res.status(400).json({ error: 'staff_id required.' });

    if (!process.env.SUPABASE_JWT_SECRET) {
      console.error('[ops-token] SUPABASE_JWT_SECRET not set');
      return res.status(500).json({ error: 'JWT signing not configured.' });
    }

    const { data: staff, error } = await sb.from('staff')
      .select('id, full_name, role_level, active')
      .eq('id', staff_id)
      .single();

    if (error || !staff) return res.status(404).json({ error: 'Staff member not found.' });
    if (!staff.active) return res.status(403).json({ error: 'That account is not active.' });

    const token = jwt.sign({
      sub:        staff.id,
      role:       'authenticated',
      staff_id:   staff.id,
      role_level: staff.role_level,
      name:       staff.full_name,
    }, process.env.SUPABASE_JWT_SECRET, { expiresIn: TOKEN_TTL });

    return res.status(200).json({ token });
  }

  return res.status(405).json({ error: 'Method not allowed.' });
}
