/**
 * GET /api/admin/my-club?code=XXXXXX&email=xxx@example.com
 *
 * Member-facing portal endpoint. Returns all data the member screen needs.
 * Auth: member code + email (no staff JWT required).
 */
import { createClient } from '@supabase/supabase-js';

const sb = () => createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { db: { schema: 'public' } }
);

const ops = () => createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { db: { schema: 'ops' } }
);

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

export default async function handler(req, res) {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'GET only' });

  const code  = (req.query.code || '').toUpperCase().trim();
  const email = (req.query.email || '').toLowerCase().trim();

  if (!code || !email) {
    return res.status(400).json({ error: 'Member code and email are required.' });
  }

  try {
    // Look up member
    const { data: member, error } = await sb()
      .from('members').select('*')
      .eq('member_code', code).eq('email', email)
      .maybeSingle();

    if (error) throw error;
    if (!member) {
      return res.status(404).json({ error: 'No member found with that code and email.' });
    }

    const now = new Date();
    const isActive = member.status === 'active' &&
      member.expires_at && new Date(member.expires_at) > now;

    // Savings history
    const { data: savings } = await sb()
      .from('member_savings').select('*')
      .eq('member_id', member.id)
      .order('created_at', { ascending: false }).limit(10);

    // Current month's special
    const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
    const { data: specials } = await ops()
      .from('member_specials').select('*')
      .lte('starts_at', now.toISOString())
      .or(`ends_at.is.null,ends_at.gte.${now.toISOString()}`)
      .eq('active', true)
      .order('starts_at', { ascending: false }).limit(1);

    const special = specials?.[0] || null;

    // Redemption count for the special
    let specialRedemptions = 0;
    let memberRedeemed = false;
    if (special) {
      const { count } = await ops()
        .from('special_redemptions').select('id', { count: 'exact', head: true })
        .eq('special_id', special.id);
      specialRedemptions = count || 0;

      const { data: myRedemption } = await ops()
        .from('special_redemptions').select('id')
        .eq('special_id', special.id).eq('member_id', member.id)
        .maybeSingle();
      memberRedeemed = !!myRedemption;
    }

    // Studio news (published, most recent 5)
    const { data: news } = await ops()
      .from('studio_news').select('*')
      .eq('published', true)
      .order('published_at', { ascending: false }).limit(5);

    // Format response
    const isFounding = member.tier === 'founding';
    return res.status(200).json({
      member: {
        id:                   member.id,
        firstName:            member.first_name,
        lastName:             member.last_name,
        email:                member.email,
        phone:                member.phone,
        tier:                 member.tier,
        status:               member.status,
        isActive,
        memberCode:           member.member_code,
        purchaseDate:         member.purchase_date,
        expiresAt:            member.expires_at,
        totalSavedCents:      member.total_saved_cents || 0,
        savingsCapCents:      member.savings_cap_cents || 250000,
        joiningCreditTotal:   member.joining_credit_total ?? 2,
        joiningCreditUsed:    member.joining_credit_used ?? 0,
        joiningCreditExpires: member.joining_credit_expires,
      },
      rates: {
        offPeak:    isFounding ? 30 : 25,  // Mon–Thu 08:00–13:00
        weekday:    isFounding ? 15 : 10,  // other weekday hours
        weekend:    0,
        isFounding,
      },
      savings: (savings || []).map(s => ({
        bookingId:  s.booking_id,
        savedCents: s.saved_cents,
        createdAt:  s.created_at,
      })),
      special: special ? {
        id:          special.id,
        title:       special.title,
        description: special.description,
        endsAt:      special.ends_at,
        maxUses:     special.max_uses,
        used:        specialRedemptions,
        memberUsed:  memberRedeemed,
      } : null,
      news: (news || []).map(n => ({
        id:          n.id,
        title:       n.title,
        body:        n.body,
        publishedAt: n.published_at,
      })),
    });
  } catch (e) {
    console.error('[my-club]', e);
    return res.status(500).json({ error: 'Could not load member data.' });
  }
}
