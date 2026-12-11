/**
 * POST /api/admin/analytics-sync
 *
 * Populates the analytics.* tables from Redis bookings, Supabase members,
 * and shoot_prospects/shoot_activities. Designed to be called weekly by a
 * cron or manually from the staff app.
 *
 * Query params:
 *   week=YYYY-MM-DD  — Monday of the week to sync (defaults to last Monday)
 */

import { requireSession } from '../_admin-auth.js';
import { kv } from '../_kv.js';
import { supabase } from '../_supabase.js';

function lastMonday(d = new Date()) {
  const dt = new Date(d);
  dt.setHours(0, 0, 0, 0);
  const day = dt.getDay();
  const diff = day === 0 ? 6 : day - 1;
  dt.setDate(dt.getDate() - diff);
  return dt.toISOString().slice(0, 10);
}

function addDays(dateStr, n) {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });

  const session = await requireSession(req, res);
  if (!session) return;

  const t0 = Date.now();

  try {
    const weekStart = req.query.week || lastMonday();
    const weekEnd = addDays(weekStart, 6);
    let rowsWritten = 0;

    // ── Load all bookings from Redis ───────────────────────────────
    const keys = await kv('KEYS', 'booking:record:*');
    let allBookings = [];
    if (keys && keys.length) {
      const records = await Promise.all(
        keys.map(async k => {
          const raw = await kv('GET', k);
          try { return JSON.parse(raw); } catch { return null; }
        })
      );
      allBookings = records.filter(Boolean);
    }

    // Filter to this week
    const weekBookings = allBookings.filter(b => b.date >= weekStart && b.date <= weekEnd);

    // ── Weekly summary ─────────────────────────────────────────────
    const confirmed = weekBookings.filter(b => !b.bookingStatus || b.bookingStatus === 'confirmed');
    const cancelled = weekBookings.filter(b => b.bookingStatus === 'cancelled');
    const revenueCents = confirmed.reduce((s, b) => s + (b.amountPaid ?? b.amountCents ?? 0), 0);
    const avgCents = confirmed.length ? Math.round(revenueCents / confirmed.length) : 0;

    // Per-studio
    const studios = { curve: { b: 0, r: 0 }, studio1: { b: 0, r: 0 }, pool: { b: 0, r: 0 } };
    confirmed.forEach(b => {
      (b.studios || []).forEach(s => {
        if (studios[s]) {
          studios[s].b++;
          studios[s].r += b.amountPaid ?? b.amountCents ?? 0;
        }
      });
    });

    // New vs repeat (by email within all-time bookings)
    const emailsBefore = new Set(
      allBookings.filter(b => b.date < weekStart && b.email).map(b => b.email.toLowerCase())
    );
    const weekEmails = new Set(weekBookings.filter(b => b.email).map(b => b.email.toLowerCase()));
    let newCustomers = 0, repeatCustomers = 0;
    weekEmails.forEach(e => {
      if (emailsBefore.has(e)) repeatCustomers++;
      else newCustomers++;
    });

    // Occupancy: 3 studios × 10 bookable hours × 7 days = 210 slots
    const totalSlots = 210;
    const occupancyPct = totalSlots > 0 ? Math.round((confirmed.length / totalSlots) * 10000) / 100 : 0;

    const { error: wsErr } = await supabase.schema('analytics').from('weekly_summary').upsert({
      week_start: weekStart,
      week_end: weekEnd,
      total_bookings: weekBookings.length,
      confirmed: confirmed.length,
      cancelled: cancelled.length,
      revenue_cents: revenueCents,
      avg_booking_cents: avgCents,
      occupancy_pct: occupancyPct,
      curve_bookings: studios.curve.b,
      curve_revenue: studios.curve.r,
      studio1_bookings: studios.studio1.b,
      studio1_revenue: studios.studio1.r,
      pool_bookings: studios.pool.b,
      pool_revenue: studios.pool.r,
      new_customers: newCustomers,
      repeat_customers: repeatCustomers,
    }, { onConflict: 'week_start' });

    if (wsErr) throw new Error(`weekly_summary: ${wsErr.message}`);
    rowsWritten++;

    // ── Daypart heatmap ────────────────────────────────────────────
    const heatmap = {};
    confirmed.forEach(b => {
      const d = new Date(b.date + 'T00:00:00Z');
      const dow = d.getUTCDay() === 0 ? 7 : d.getUTCDay(); // 1=Mon, 7=Sun
      const hour = parseInt((b.time || '09:00').split(':')[0], 10);
      (b.studios || []).forEach(s => {
        const key = `${dow}-${hour}-${s}`;
        if (!heatmap[key]) heatmap[key] = { day_of_week: dow, hour_slot: hour, studio: s, bookings: 0, revenue_cents: 0 };
        heatmap[key].bookings++;
        heatmap[key].revenue_cents += b.amountPaid ?? b.amountCents ?? 0;
      });
    });

    const heatRows = Object.values(heatmap).map(h => ({ week_start: weekStart, ...h }));
    if (heatRows.length) {
      // Clear old rows for this week then insert
      await supabase.schema('analytics').from('daypart_heatmap').delete().eq('week_start', weekStart);
      const { error: dhErr } = await supabase.schema('analytics').from('daypart_heatmap').insert(heatRows);
      if (dhErr) throw new Error(`daypart_heatmap: ${dhErr.message}`);
      rowsWritten += heatRows.length;
    }

    // ── Members weekly ─────────────────────────────────────────────
    const { data: allMembers } = await supabase.from('members').select('*');
    const members = allMembers || [];
    const active = members.filter(m => m.status === 'active');
    const expired = members.filter(m => m.status === 'expired');
    const newThisWeek = members.filter(m => m.created_at >= weekStart + 'T00:00:00' && m.created_at <= weekEnd + 'T23:59:59');
    const renewals = members.filter(m => m.renewed_at && m.renewed_at >= weekStart + 'T00:00:00' && m.renewed_at <= weekEnd + 'T23:59:59');
    const totalSaved = active.reduce((s, m) => s + (m.total_saved_cents || 0), 0);
    const avgSaved = active.length ? Math.round(totalSaved / active.length) : 0;

    // Member bookings this week (match by email)
    const memberEmails = new Set(active.map(m => m.email.toLowerCase()));
    const memberBookings = confirmed.filter(b => b.email && memberEmails.has(b.email.toLowerCase()));
    const memberRevenue = memberBookings.reduce((s, b) => s + (b.amountPaid ?? b.amountCents ?? 0), 0);

    const { error: mwErr } = await supabase.schema('analytics').from('members_weekly').upsert({
      week_start: weekStart,
      total_active: active.length,
      total_expired: expired.length,
      new_this_week: newThisWeek.length,
      renewals: renewals.length,
      total_saved_cents: totalSaved,
      avg_saved_per_member: avgSaved,
      member_bookings: memberBookings.length,
      member_revenue_cents: memberRevenue,
    }, { onConflict: 'week_start' });

    if (mwErr) throw new Error(`members_weekly: ${mwErr.message}`);
    rowsWritten++;

    // ── Pipeline weekly ────────────────────────────────────────────
    const { data: prospects } = await supabase.from('shoot_prospects').select('stage, assigned_to, created_at');
    const { data: activities } = await supabase.from('shoot_activities').select('id, happened_at')
      .gte('happened_at', weekStart + 'T00:00:00')
      .lte('happened_at', weekEnd + 'T23:59:59');

    const p = prospects || [];
    const stageCounts = {};
    p.forEach(pr => { stageCounts[pr.stage] = (stageCounts[pr.stage] || 0) + 1; });

    const newLeads = p.filter(pr => pr.created_at >= weekStart + 'T00:00:00' && pr.created_at <= weekEnd + 'T23:59:59');
    const divineLeads = p.filter(pr => (pr.assigned_to || '').toLowerCase().includes('divine'));
    const jordanLeads = p.filter(pr => (pr.assigned_to || '').toLowerCase().includes('jordan'));
    const unassigned = p.filter(pr => !pr.assigned_to);

    const { error: pwErr } = await supabase.schema('analytics').from('pipeline_weekly').upsert({
      week_start: weekStart,
      leads_total: p.length,
      leads_new: newLeads.length,
      leads_contacted: stageCounts['contacted'] || 0,
      leads_qualified: stageCounts['qualified'] || 0,
      leads_quoted: stageCounts['quoted'] || 0,
      leads_won: stageCounts['won'] || 0,
      leads_lost: stageCounts['lost'] || 0,
      leads_dormant: stageCounts['dormant'] || 0,
      activities_this_week: (activities || []).length,
      divine_leads: divineLeads.length,
      jordan_leads: jordanLeads.length,
      unassigned_leads: unassigned.length,
    }, { onConflict: 'week_start' });

    if (pwErr) throw new Error(`pipeline_weekly: ${pwErr.message}`);
    rowsWritten++;

    // ── Sync log ───────────────────────────────────────────────────
    const durationMs = Date.now() - t0;
    const { error: slErr } = await supabase.schema('analytics').from('sync_log').insert({
      source: 'api',
      week_start: weekStart,
      rows_written: rowsWritten,
      duration_ms: durationMs,
    });

    if (slErr) console.error('[analytics-sync] sync_log write failed:', slErr.message);

    return res.status(200).json({
      ok: true,
      week_start: weekStart,
      week_end: weekEnd,
      rows_written: rowsWritten,
      duration_ms: durationMs,
    });

  } catch (err) {
    console.error('[analytics-sync]', err);
    return res.status(500).json({ error: err.message });
  }
}
