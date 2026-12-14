/**
 * Members & Club — SHOOT. Club membership management.
 *
 * Data lives in the `public` schema (members, member_savings).
 * The staff JWT carries `authenticated` which has full grants on both tables.
 */
import { app, can } from '../app.js';
import { $, $$, esc, toast, sheet, rands } from '../ui.js';

const FOUNDING_LIMIT = 25;
const SAVINGS_CAP    = 250000;   // cents — R2,500
const PRICE_CENTS    = 85000;    // R850

const pub = () => app.sb.schema('public');

const fmtExp = d => {
  if (!d) return '\u2014';
  return new Date(d).toLocaleDateString('en-ZA', { day:'numeric', month:'short', year:'numeric' });
};
const pct = (a, b) => b ? Math.min(100, Math.round((a / b) * 100)) : 0;

function genCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let c = '';
  for (let i = 0; i < 6; i++) c += chars[Math.floor(Math.random() * chars.length)];
  return c;
}

// ══ RENDER ════════════════════════════════════════════════════════════
export async function renderMembers(host) {
  host.innerHTML = '<div class="row-sub">Loading members\u2026</div>';

  const { data: members, error } = await pub()
    .from('members').select('*').order('created_at', { ascending: false });

  if (error) {
    host.innerHTML = `<div class="empty">Could not load members.<br><span style="color:var(--dim);font-size:12px">${esc(error.message)}</span></div>`;
    return;
  }

  const all = members || [];
  const now = new Date();

  const founding   = all.filter(m => m.tier === 'founding');
  const totalFees  = all.reduce((s, m) => s + (m.price_paid_cents || 0), 0);
  const totalSaved = all.reduce((s, m) => s + (m.total_saved_cents || 0), 0);

  const isActive = m => m.status === 'active' && m.expires_at && new Date(m.expires_at) > now;
  const isLapsed = m => m.status === 'expired' || (m.status === 'active' && m.expires_at && new Date(m.expires_at) <= now);

  const active      = all.filter(isActive);
  const soon30      = active.filter(m => (new Date(m.expires_at) - now) / 86400000 <= 30);
  const lapsedWorth = all.filter(isLapsed).filter(m => (m.total_saved_cents || 0) >= 150000);
  const capped      = active.filter(m => (m.total_saved_cents || 0) >= (m.savings_cap_cents || SAVINGS_CAP));

  const fPct  = pct(founding.length, FOUNDING_LIMIT);
  const fLeft = Math.max(0, FOUNDING_LIMIT - founding.length);

  host.innerHTML = `
    <div class="card card--lime" style="display:flex;flex-wrap:wrap;align-items:center;gap:24px;margin-bottom:14px">
      <div style="flex:1 1 260px">
        <div style="font-size:10px;font-weight:900;letter-spacing:1.8px;text-transform:uppercase;opacity:.62;margin-bottom:9px">Founding members</div>
        <div style="font-size:46px;font-weight:900;font-style:italic;letter-spacing:-2.4px;line-height:1">${founding.length} <span style="font-size:20px;opacity:.55">of ${FOUNDING_LIMIT}</span></div>
        <div style="height:9px;border-radius:99px;background:rgba(0,0,0,.18);overflow:hidden;margin-top:14px;max-width:420px"><div style="width:${fPct}%;height:100%;background:#000"></div></div>
        <div style="font-size:12.5px;margin-top:10px;opacity:.72">${fLeft ? fLeft + ' lime card' + (fLeft === 1 ? '' : 's') + ' still to go. The price is locked at R850 for them, forever.' : 'All founding slots taken.'}</div>
      </div>
      <div style="display:flex;gap:26px;flex-wrap:wrap">
        <div><div style="font-size:10px;font-weight:900;letter-spacing:1.4px;text-transform:uppercase;opacity:.62">Members total</div><div style="font-size:24px;font-weight:900;font-style:italic;margin-top:5px">${all.length}</div></div>
        <div><div style="font-size:10px;font-weight:900;letter-spacing:1.4px;text-transform:uppercase;opacity:.62">Annual fees</div><div style="font-size:24px;font-weight:900;font-style:italic;margin-top:5px">${rands(totalFees / 100)}</div></div>
        <div><div style="font-size:10px;font-weight:900;letter-spacing:1.4px;text-transform:uppercase;opacity:.62">Saved by members</div><div style="font-size:24px;font-weight:900;font-style:italic;margin-top:5px">${rands(totalSaved / 100)}</div></div>
      </div>
    </div>

    <div class="grid" style="margin-bottom:20px">
      <div class="stat">
        <div class="stat-k">Renewing in 30 days</div>
        <div class="stat-v">${soon30.length}</div>
        <div class="stat-d">${soon30.length ? 'Worth ' + rands(soon30.reduce((s, m) => s + (m.price_paid_cents || PRICE_CENTS), 0) / 100) + ' if they all stay' : 'Nobody renewing soon'}</div>
      </div>
      <div class="stat" style="border-color:rgba(255,176,32,.35)">
        <div class="stat-k" style="color:var(--amber)">Lapsed, worth a message</div>
        <div class="stat-v" style="color:var(--amber)">${lapsedWorth.length}</div>
        <div class="stat-d">${lapsedWorth.length ? 'All used over R1,500 of savings' : 'No high-value lapsed members'}</div>
      </div>
      <div class="stat">
        <div class="stat-k">Hit the R2,500 cap</div>
        <div class="stat-v">${capped.length}</div>
        <div class="stat-d">${capped.length ? 'Your heaviest users \u2014 worth a call' : 'Nobody capped yet'}</div>
      </div>
    </div>

    <div style="font-size:11px;font-weight:900;letter-spacing:2px;text-transform:uppercase;color:var(--mid);display:flex;align-items:center;gap:13px;margin:30px 0 13px">Members<span style="flex:1;height:1px;background:var(--border)"></span>${can('manager') ? '<button class="btn btn--sm" id="issueBtn" style="background:var(--lime);color:#000;border-color:var(--lime)">+ Issue membership</button>' : ''}</div>

    <input id="memberSearch" type="text" placeholder="Search by member number, code, name or email\u2026" style="width:100%;margin-bottom:12px;padding:10px 14px;border-radius:10px;border:1px solid var(--border);background:var(--g850);color:#fff;font-size:13px;outline:none">

    <div class="card" style="padding:2px 18px 10px;overflow-x:auto">
      ${all.length ? `<table style="width:100%;border-collapse:collapse;min-width:800px">
        <thead><tr>${['Member','Code','Tier','Expires','Savings used','Status',''].map(h =>
          `<th style="text-align:left;font-size:10px;font-weight:900;letter-spacing:1.4px;text-transform:uppercase;color:var(--mid);padding:14px 12px 12px 0">${h}</th>`).join('')}
        </tr></thead>
        <tbody id="membersTbody">${all.map(m => memberRow(m, now)).join('')}</tbody>
      </table>` : '<div class="empty">No members yet. Issue the first membership above.</div>'}
    </div>

    ${totalFees > 0 ? `
    <div class="card" style="margin-top:16px">
      <div style="font-size:10px;font-weight:900;letter-spacing:1.6px;text-transform:uppercase;color:var(--mid);margin-bottom:11px">Is the Club worth running?</div>
      <div style="font-size:13px;color:#c4c4c4;line-height:1.65">Members have paid ${rands(totalFees / 100)} in fees and taken ${rands(totalSaved / 100)} in discounts, so the Club is <strong style="color:#fff">${rands(Math.abs(totalFees - totalSaved) / 100)} ${totalFees >= totalSaved ? 'ahead' : 'behind'}</strong> on its own terms. That is the wrong question though: the discount is only a cost when it displaces a booking that would have happened anyway. Most of it falls in Mon\u2013Thu mornings, where the alternative is an empty room. <strong style="color:#fff">Watch the share of member savings taken outside off-peak</strong> \u2014 that is the number that says whether you are discounting work you would have had regardless.</div>
    </div>` : ''}
  `;

  $$('[data-open]').forEach(b => b.addEventListener('click', () => openMember(b.dataset.open, host)));
  $('#issueBtn')?.addEventListener('click', () => issueMembership(host));

  $('#memberSearch')?.addEventListener('input', e => {
    const q = e.target.value.trim().toLowerCase();
    const tbody = $('#membersTbody');
    if (!tbody) return;
    const filtered = q ? all.filter(m => {
      const name = [m.first_name, m.last_name].filter(Boolean).join(' ').toLowerCase();
      return (m.id || '').toLowerCase().includes(q)
        || (m.member_code || '').toLowerCase().includes(q)
        || name.includes(q)
        || (m.email || '').toLowerCase().includes(q);
    }) : all;
    tbody.innerHTML = filtered.map(m => memberRow(m, now)).join('');
    tbody.querySelectorAll('[data-open]').forEach(b =>
      b.addEventListener('click', () => openMember(b.dataset.open, host)));
  });
}

// ══ TABLE ROW ═════════════════════════════════════════════════════════
function memberRow(m, now) {
  const exp    = m.expires_at ? new Date(m.expires_at) : null;
  const days   = exp ? (exp - now) / 86400000 : Infinity;
  const saved  = m.total_saved_cents || 0;
  const capVal = m.savings_cap_cents || SAVINGS_CAP;
  const p      = pct(saved, capVal);

  let status, sStyle;
  if (m.status === 'cancelled') {
    status = 'Cancelled'; sStyle = 'background:rgba(255,77,77,.16);color:var(--red)';
  } else if (m.status === 'expired' || (exp && exp <= now)) {
    status = 'Lapsed'; sStyle = 'background:rgba(255,77,77,.16);color:#ff6b6b';
  } else if (saved >= capVal) {
    status = 'Capped'; sStyle = 'background:rgba(255,176,32,.16);color:#ffb020';
  } else if (days <= 30) {
    status = 'Renews soon'; sStyle = 'background:rgba(255,176,32,.16);color:#ffb020';
  } else {
    status = 'Active'; sStyle = 'background:rgba(61,220,132,.16);color:#3ddc84';
  }

  const name   = [m.first_name, m.last_name].filter(Boolean).join(' ');
  const barClr = saved >= capVal ? '#ffb020' : status === 'Lapsed' ? 'var(--dim)' : 'var(--lime)';
  const isLap  = status === 'Lapsed';
  const td     = 'padding:14px 12px 14px 0;border-top:1px solid var(--border)';

  return `<tr>
    <td style="${td}"><span style="font-weight:900;font-size:13px">${esc(name)}</span><div style="font-size:11px;color:var(--mid);margin-top:3px">${esc(m.id)}</div></td>
    <td style="${td};font-family:ui-monospace,monospace;font-size:12.5px">${esc(m.member_code)}</td>
    <td style="${td}"><span class="pill" style="${m.tier === 'founding' ? 'background:var(--lime);color:#000' : 'background:var(--g700);color:var(--mid)'}">${m.tier === 'founding' ? 'Founding' : 'Standard'}</span></td>
    <td style="${td};font-size:13px">${fmtExp(m.expires_at)}</td>
    <td style="${td};font-size:13px">${rands(saved / 100)} of ${rands(capVal / 100)}<div style="height:6px;border-radius:99px;background:var(--g700);overflow:hidden;width:110px;margin-top:6px"><div style="width:${p}%;height:100%;background:${barClr}"></div></div></td>
    <td style="${td}"><span class="pill" style="${sStyle}">${status}</span></td>
    <td style="${td};text-align:right"><button class="btn btn--sm btn--ghost" style="${isLap ? 'border-color:var(--lime);color:var(--lime)' : ''}" data-open="${esc(m.id)}">${isLap ? 'Win back' : 'Open'}</button></td>
  </tr>`;
}

// ══ MEMBER DETAIL ═════════════════════════════════════════════════════
async function openMember(id, host) {
  const { data: m } = await pub().from('members').select('*').eq('id', id).single();
  if (!m) return toast('Member not found', true);

  const { data: history } = await pub().from('member_savings').select('*')
    .eq('member_id', id).order('created_at', { ascending: false }).limit(20);

  const name  = [m.first_name, m.last_name].filter(Boolean).join(' ');
  const saved = m.total_saved_cents || 0;
  const capV  = m.savings_cap_cents || SAVINGS_CAP;
  const p     = pct(saved, capV);
  const now   = new Date();
  const exp   = m.expires_at ? new Date(m.expires_at) : null;
  const isExp = m.status === 'expired' || (exp && exp <= now);

  sheet.open(`
    <div class="h1" style="font-size:25px;margin:0 0 2px">${esc(name)}</div>
    <div class="row-sub" style="margin-bottom:20px">${esc(m.id)} \u00b7 ${esc(m.member_code)} \u00b7 <span class="pill" style="${m.tier === 'founding' ? 'background:var(--lime);color:#000' : 'background:var(--g700);color:var(--mid)'}">${m.tier === 'founding' ? 'Founding' : 'Standard'}</span></div>

    <div class="card" style="margin-bottom:12px">
      <div class="row" style="border:none;padding:8px 0">
        <div class="row-main"><div class="row-sub">Email</div><div class="row-title" style="font-size:13.5px">${esc(m.email)}</div></div>
      </div>
      ${m.phone ? `<div class="row" style="padding:8px 0">
        <div class="row-main"><div class="row-sub">Phone</div><div class="row-title" style="font-size:13.5px">${esc(m.phone)}</div></div>
        <a href="tel:${encodeURI(m.phone)}" class="btn btn--sm btn--ghost" style="font-size:9px">Call</a>
      </div>` : ''}
      <div class="row" style="padding:8px 0">
        <div class="row-main"><div class="row-sub">Purchased</div><div class="row-title" style="font-size:13.5px">${fmtExp(m.purchase_date)} \u00b7 ${rands((m.price_paid_cents || 0) / 100)}</div></div>
      </div>
      <div class="row" style="padding:8px 0">
        <div class="row-main"><div class="row-sub">Expires</div><div class="row-title" style="font-size:13.5px;${isExp ? 'color:var(--red)' : ''}">${fmtExp(m.expires_at)}${isExp ? ' \u2014 lapsed' : ''}</div></div>
      </div>
    </div>

    <div class="card" style="margin-bottom:12px">
      <div style="font-size:10px;font-weight:900;letter-spacing:1.6px;text-transform:uppercase;color:var(--mid);margin-bottom:10px">Savings</div>
      <div style="font-size:24px;font-weight:900;font-style:italic;letter-spacing:-1px">${rands(saved / 100)} <span style="font-size:14px;color:var(--mid);font-weight:500">of ${rands(capV / 100)}</span></div>
      <div style="height:8px;border-radius:99px;background:var(--g700);overflow:hidden;margin-top:10px"><div style="width:${p}%;height:100%;background:${saved >= capV ? 'var(--amber)' : 'var(--lime)'}"></div></div>
      ${(history || []).length ? `
      <div style="margin-top:14px;border-top:1px solid var(--border);padding-top:12px">
        ${history.map(h => `<div class="row" style="padding:7px 0">
          <div class="row-main"><div class="row-sub">${fmtExp(h.created_at)}</div></div>
          <div style="font-size:13px;font-weight:700">${rands(h.saved_cents / 100)}</div>
        </div>`).join('')}
      </div>` : '<div class="row-sub" style="margin-top:12px">No savings recorded yet.</div>'}
    </div>

    ${m.note ? `<div class="card" style="margin-bottom:12px"><div class="row-sub">Note</div><div style="font-size:13px;margin-top:5px">${esc(m.note)}</div></div>` : ''}

    ${can('manager') ? `
    <div class="btn-row" style="margin-top:14px">
      <button class="btn btn--sm" id="extendBtn">Extend 1 year</button>
      ${m.status !== 'cancelled' ? '<button class="btn btn--sm btn--ghost" id="cancelBtn" style="border-color:var(--red);color:var(--red)">Cancel membership</button>' : ''}
    </div>` : ''}
    <button class="btn btn--ghost" id="closeSheet" style="margin-top:8px">Close</button>
  `);

  $('#closeSheet').onclick = sheet.close;

  $('#extendBtn')?.addEventListener('click', async () => {
    const base = exp && exp > now ? exp : now;
    const newExp = new Date(base);
    newExp.setFullYear(newExp.getFullYear() + 1);
    const { error } = await pub().from('members').update({
      expires_at: newExp.toISOString(),
      status: 'active',
      renewed_at: now.toISOString(),
    }).eq('id', m.id);
    if (error) return toast(error.message || 'Failed', true);
    sheet.close();
    toast('Extended to ' + fmtExp(newExp));
    renderMembers(host);
  });

  $('#cancelBtn')?.addEventListener('click', async () => {
    if (!confirm('Cancel this membership? This cannot be undone easily.')) return;
    const { error } = await pub().from('members').update({ status: 'cancelled' }).eq('id', m.id);
    if (error) return toast(error.message || 'Failed', true);
    sheet.close();
    toast('Membership cancelled');
    renderMembers(host);
  });
}

// ══ ISSUE MEMBERSHIP ══════════════════════════════════════════════════
function issueMembership(host) {
  sheet.open(`
    <div class="h1" style="font-size:25px;margin:0 0 4px">Issue membership.</div>
    <div class="row-sub" style="margin-bottom:8px">R850 annual fee. Founding tier auto-assigned for the first ${FOUNDING_LIMIT}.</div>
    <div class="two">
      <div><label>First name</label><input id="f-fn" placeholder="Sean"></div>
      <div><label>Last name</label><input id="f-ln" placeholder="Shannon"></div>
    </div>
    <label>Email</label><input id="f-em" type="email" placeholder="sean@example.com">
    <label>Phone (optional)</label><input id="f-ph" type="tel" placeholder="+27 82 ...">
    <label>Note (optional)</label><textarea id="f-note" placeholder="Anything to remember"></textarea>
    <button class="btn" id="f-go">Issue membership</button>
    <button class="btn btn--ghost" id="f-x">Cancel</button>
  `);

  $('#f-x').onclick = sheet.close;

  $('#f-go').addEventListener('click', async () => {
    const fn   = $('#f-fn').value.trim();
    const ln   = $('#f-ln').value.trim();
    const em   = $('#f-em').value.trim().toLowerCase();
    const ph   = $('#f-ph').value.trim();
    const note = $('#f-note').value.trim();

    if (!fn || !ln) return toast('Name is required', true);
    if (!em || !em.includes('@')) return toast('Valid email is required', true);

    const btn = $('#f-go');
    btn.disabled = true;
    btn.textContent = 'Creating\u2026';

    try {
      const { data: dup } = await pub().from('members').select('id').eq('email', em).maybeSingle();
      if (dup) throw new Error('A member with that email already exists.');

      const { data: seqData, error: seqErr } = await pub().rpc('next_member_number');
      let seq;
      if (seqErr || seqData == null) {
        const { count } = await pub().from('members').select('id', { count: 'exact', head: true });
        seq = (count || 0) + 1;
      } else {
        seq = Number(seqData);
      }

      const memberId = `SC-${String(seq).padStart(3, '0')}`;
      const tier = seq <= FOUNDING_LIMIT ? 'founding' : 'standard';

      let code = genCode();
      for (let i = 0; i < 10; i++) {
        const { data: hit } = await pub().from('members').select('id').eq('member_code', code).maybeSingle();
        if (!hit) break;
        code = genCode();
      }

      const nowISO    = new Date().toISOString();
      const expiresAt = new Date(Date.now() + 365 * 86400000).toISOString();

      const { error } = await pub().from('members').insert({
        id: memberId, email: em, first_name: fn, last_name: ln, phone: ph,
        status: 'active', tier, member_code: code,
        purchase_date: nowISO, expires_at: expiresAt,
        total_saved_cents: 0, savings_cap_cents: SAVINGS_CAP,
        price_paid_cents: PRICE_CENTS, note, created_at: nowISO,
      });
      if (error) throw new Error(error.message);

      sheet.close();
      toast(`${esc(fn)} is ${tier === 'founding' ? 'a Founding' : 'a'} member \u2014 ${memberId}`);
      renderMembers(host);
    } catch (e) {
      toast(e.message || 'Could not create member', true);
      btn.disabled = false;
      btn.textContent = 'Issue membership';
    }
  });
}
