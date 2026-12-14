/**
 * Pipeline — 110 researched leads and what happens next.
 *
 * Kanban by stage, filters by owner and segment, overdue follow-ups,
 * activity logging, prospect detail sheets, and the Monday report.
 *
 * Data lives in `public` schema (shoot_prospects, shoot_activities),
 * so every query goes through app.sb.schema('public').
 */
import { app, can } from '../app.js';
import { $, $$, esc, toast, sheet, fmtDate, today, cap } from '../ui.js';

const pub = () => app.sb.schema('public');

const STAGES = [
  { id:'lead',      label:'Lead',      color:'#8a8a8a' },
  { id:'contacted', label:'Contacted', color:'#4da3ff' },
  { id:'meeting',   label:'Meeting',   color:'#c77dff' },
  { id:'proposal',  label:'Proposal',  color:'#ffb020' },
  { id:'won',       label:'Won',       color:'#3ddc84' },
];

const SEG_GROUPS = {
  Agencies: ['agency','production_co','video_production'],
  Brands:   ['brand_fashion','brand_beauty','brand_food','brand_homeware','brand_jewellery','brand_ecommerce'],
  Creators: ['photographer','content_creator','collective'],
  Casting:  ['casting_agency','model_agency','talent_agency'],
};

const ACT_KINDS = [
  { id:'call',       label:'Call' },
  { id:'visit',      label:'Visit' },
  { id:'meeting',    label:'Meeting' },
  { id:'email',      label:'Email' },
  { id:'whatsapp',   label:'WhatsApp' },
  { id:'quote_sent', label:'Quote sent' },
  { id:'booking',    label:'Booking' },
  { id:'note',       label:'Note' },
  { id:'follow_up',  label:'Follow-up' },
];

let OWNERS = ['Divine','Jordan-Lee'];  // fallback; replaced from ops.staff on load

function pkgStyle(pkg) {
  if (!pkg) return { bg:'rgba(255,255,255,.1)', fg:'#8a8a8a' };
  const l = pkg.toLowerCase();
  if (l.includes('agency'))  return { bg:'rgba(198,255,0,.16)',  fg:'#c6ff00' };
  if (l.includes('brand') || l.includes('partner')) return { bg:'rgba(77,163,255,.16)', fg:'#4da3ff' };
  if (l.includes('block'))   return { bg:'rgba(199,125,255,.16)',fg:'#c77dff' };
  if (l.includes('early') || l.includes('student')) return { bg:'rgba(255,176,32,.16)', fg:'#ffb020' };
  if (l.includes('retainer'))return { bg:'rgba(61,220,132,.16)', fg:'#3ddc84' };
  return { bg:'rgba(255,255,255,.1)', fg:'#8a8a8a' };
}

function segLabel(s) { return cap((s || '').replace(/_/g, ' ')); }

function daysAgo(dateStr) {
  if (!dateStr) return null;
  return Math.floor((Date.now() - new Date(dateStr + 'T00:00:00').getTime()) / 86400000);
}

// ═══════════════════════════════════════════════════════════════════════
export async function renderPipeline(host) {
  let prospects = [];
  let actsByProspect = {};   // prospect_id → Set of activity kinds
  let lastActDate = {};      // prospect_id → most recent activity date
  let filter = { owner:'all', segment:null };

  // load pipeline owners from ops.staff (not hardcoded)
  async function loadOwners() {
    const { data } = await app.sb.schema('ops')
      .from('staff')
      .select('preferred_name, full_name, role_level')
      .eq('active', true)
      .in('role_level', ['manager','staff'])
      .order('role_level', { ascending: true })
      .order('preferred_name', { ascending: true });
    if (data && data.length) {
      OWNERS = data.map(s => s.preferred_name || s.full_name.split(' ')[0]);
    }
  }

  async function load() {
    const { data, error } = await pub()
      .from('shoot_prospects')
      .select('*')
      .not('stage', 'in', '("lost","dormant")')
      .order('priority', { ascending: true })
      .order('company_name', { ascending: true });
    if (error) { toast(error.message, true); return; }
    prospects = data || [];

    // load activity kinds per prospect for contact indicators
    actsByProspect = {};
    lastActDate = {};
    if (prospects.length) {
      const ids = prospects.map(p => p.id);
      const { data: acts } = await pub()
        .from('shoot_activities')
        .select('prospect_id,kind,happened_at')
        .in('prospect_id', ids)
        .order('happened_at', { ascending: false });
      if (acts) {
        for (const a of acts) {
          if (!actsByProspect[a.prospect_id]) actsByProspect[a.prospect_id] = new Set();
          actsByProspect[a.prospect_id].add(a.kind);
          if (!lastActDate[a.prospect_id]) lastActDate[a.prospect_id] = a.happened_at;
        }
      }
    }
  }

  function filtered() {
    let list = prospects;
    if (filter.owner !== 'all') list = list.filter(p => p.assigned_to === filter.owner);
    if (filter.segment) {
      const segs = SEG_GROUPS[filter.segment];
      if (segs) list = list.filter(p => segs.includes(p.segment));
    }
    return list;
  }

  function getOverdue() {
    const t = today();
    return prospects.filter(p =>
      p.next_action_date && p.next_action_date < t &&
      !['won','lost','dormant'].includes(p.stage)
    ).sort((a, b) => daysAgo(b.next_action_date) - daysAgo(a.next_action_date));
  }

  // ── render ──────────────────────────────────────────────────────────
  function paint() {
    const list = filtered();
    const od = getOverdue();
    const ownerCounts = {};
    OWNERS.forEach(o => { ownerCounts[o] = prospects.filter(p => p.assigned_to === o).length; });

    // filters
    const filtersHtml = `
      <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:18px">
        <button class="tb ${filter.owner==='all'?'on':''}" data-owner="all">All ${prospects.length}</button>
        ${OWNERS.map(o =>
          `<button class="tb ${filter.owner===o?'on':''}" data-owner="${esc(o)}">${esc(o)} &middot; ${ownerCounts[o]||0}</button>`
        ).join('')}
        <div style="width:12px"></div>
        ${Object.keys(SEG_GROUPS).map(g =>
          `<button class="tb ${filter.segment===g?'on':''}" data-seg="${esc(g)}">${esc(g)}</button>`
        ).join('')}
        <div style="flex:1 1 20px"></div>
        <button class="tb" id="addBtn" style="background:#c6ff00;color:#000;border-color:#c6ff00">+ Add prospect</button>
      </div>`;

    // overdue strip
    let overdueHtml = '';
    if (od.length) {
      const bits = od.slice(0, 3).map(p => `${p.company_name} (day ${daysAgo(p.next_action_date)})`);
      const more = od.length > 3 ? ` and ${od.length - 3} more` : '';
      overdueHtml = `
        <div style="background:rgba(255,176,32,.09);border:1px solid rgba(255,176,32,.35);border-radius:14px;padding:16px 20px;margin-bottom:18px;display:flex;flex-wrap:wrap;align-items:center;gap:16px">
          <div style="flex:1 1 300px">
            <div style="font-size:10px;font-weight:900;letter-spacing:1.6px;text-transform:uppercase;color:#ffb020;margin-bottom:7px">${od.length} follow-up${od.length!==1?'s':''} overdue</div>
            <div style="font-size:12.5px;color:#c4c4c4;line-height:1.5">${esc(bits.join(', '))}${esc(more)} — passed their next-action date.</div>
          </div>
          <button class="tb" id="overdueBtn" style="border-color:#ffb020;color:#ffb020">Work the list</button>
        </div>`;
    }

    // kanban
    const kanbanHtml = STAGES.map(stage => {
      const cards = list.filter(p => p.stage === stage.id);
      const shown = cards.slice(0, 4);
      const rest = cards.length - shown.length;
      const isWon = stage.id === 'won';
      return `
        <div class="col" ${isWon ? 'style="border-color:rgba(61,220,132,.35)"' : ''}>
          <div class="ch">
            <span class="cn" style="color:${stage.color}">${esc(stage.label)}</span>
            <span class="cc">${cards.length}</span>
          </div>
          ${shown.map(p => cardHtml(p, isWon)).join('')}
          ${rest > 0 ? `<div style="font-size:11px;color:#555;text-align:center;padding:8px 0;cursor:pointer" data-expand="${stage.id}">+ ${rest} more</div>` : ''}
        </div>`;
    }).join('');

    // monday report
    const mondayHtml = `
      <div style="background:#101010;border:1px solid rgba(255,255,255,.13);border-radius:14px;padding:20px 22px;margin-top:16px;display:flex;flex-wrap:wrap;align-items:center;gap:18px">
        <div style="flex:1 1 320px">
          <div style="font-size:16px;font-weight:900;font-style:italic;text-transform:uppercase;letter-spacing:-.4px;margin-bottom:7px">Monday report</div>
          <div style="font-size:12.5px;color:#8a8a8a;line-height:1.55">New prospects, touches, meetings, stage changes, overdue actions, and three named actions for the week.</div>
        </div>
        <button class="tb" id="reportBtn">Preview this week's</button>
      </div>`;

    host.innerHTML = filtersHtml + overdueHtml +
      `<div class="kanban" style="display:grid;gap:12px;grid-template-columns:repeat(5,minmax(180px,1fr));overflow-x:auto;padding-bottom:8px">${kanbanHtml}</div>` +
      mondayHtml;

    wire();
  }

  const CONTACT_ICONS = [
    { kind:'email',    label:'Emailed',   icon:'✉', color:'#4da3ff' },
    { kind:'call',     label:'Called',     icon:'✆', color:'#3ddc84' },
    { kind:'whatsapp', label:'WhatsApp',   icon:'W',  color:'#25d366' },
    { kind:'meeting',  label:'Met',        icon:'●',  color:'#c77dff' },
    { kind:'visit',    label:'Visited',    icon:'⌂',  color:'#ffb020' },
    { kind:'quote_sent',label:'Quoted',    icon:'$',  color:'#c6ff00' },
  ];

  function cardHtml(p, isWon) {
    const sub = [p.suburb, segLabel(p.segment)].filter(Boolean).join(' · ');
    const t = today();
    let tagHtml = '';
    if (!isWon && p.next_action_date && p.next_action_date < t) {
      const d = daysAgo(p.next_action_date);
      tagHtml = `<span class="tag" style="background:rgba(255,176,32,.16);color:#ffb020">Day ${d} &middot; overdue</span>`;
    } else if (isWon && p.target_package) {
      const c = pkgStyle(p.target_package);
      tagHtml = `<span class="tag" style="background:rgba(61,220,132,.16);color:#3ddc84">${esc(p.target_package)}</span>`;
    } else if (p.target_package) {
      const c = pkgStyle(p.target_package);
      tagHtml = `<span class="tag" style="background:${c.bg};color:${c.fg}">${esc(p.target_package)}</span>`;
    }

    // contact indicators — show which methods have been used
    const kinds = actsByProspect[p.id];
    let contactHtml = '';
    if (kinds && kinds.size) {
      const dots = CONTACT_ICONS
        .filter(c => kinds.has(c.kind))
        .map(c => `<span title="${c.label}" style="display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border-radius:50%;background:${c.color}22;color:${c.color};font-size:9px;line-height:1">${c.icon}</span>`)
        .join('');
      if (dots) contactHtml = `<div style="display:flex;gap:3px;margin-top:5px">${dots}</div>`;
    } else if (!isWon && p.stage === 'lead') {
      contactHtml = `<div style="font-size:9px;color:#555;margin-top:5px">Not contacted</div>`;
    }

    return `
      <div class="pc" data-pid="${p.id}" style="cursor:pointer${isWon ? ';border-color:rgba(61,220,132,.3)' : ''}">
        <div class="pn">${esc(p.company_name)}</div>
        <div class="pm">${esc(sub)}${p.why_fit ? '<br>' + esc(clip(p.why_fit, 60)) : ''}</div>
        ${tagHtml}
        ${contactHtml}
      </div>`;
  }

  function clip(s, n) { return s.length > n ? s.slice(0, n) + '…' : s; }

  // ── events ──────────────────────────────────────────────────────────
  function wire() {
    $$('[data-owner]').forEach(b => b.addEventListener('click', () => {
      filter.owner = b.dataset.owner; paint();
    }));
    $$('[data-seg]').forEach(b => b.addEventListener('click', () => {
      filter.segment = filter.segment === b.dataset.seg ? null : b.dataset.seg; paint();
    }));
    $$('[data-pid]').forEach(el => el.addEventListener('click', () => openDetail(el.dataset.pid)));
    $$('[data-expand]').forEach(el => el.addEventListener('click', () => openStageList(el.dataset.expand)));
    $('#addBtn')?.addEventListener('click', openAddForm);
    $('#overdueBtn')?.addEventListener('click', openOverdueList);
    $('#reportBtn')?.addEventListener('click', openReport);
  }

  // ── prospect detail sheet ───────────────────────────────────────────
  async function openDetail(id) {
    const p = prospects.find(r => r.id === id);
    if (!p) return;

    // load activities
    const { data: acts } = await pub()
      .from('shoot_activities')
      .select('*')
      .eq('prospect_id', id)
      .order('happened_at', { ascending: false })
      .limit(20);

    const stageOpts = ['lead','contacted','meeting','proposal','negotiating','won','lost','dormant']
      .map(s => `<option value="${s}" ${p.stage===s?'selected':''}>${cap(s)}</option>`).join('');
    const ownerOpts = ['', ...OWNERS]
      .map(o => `<option value="${o}" ${p.assigned_to===o?'selected':''}>${o||'Unassigned'}</option>`).join('');

    const sub = [p.suburb, segLabel(p.segment)].filter(Boolean).join(' · ');
    const contactBits = [
      p.contact_person ? `<b>${esc(p.contact_person)}</b>${p.contact_role ? ' · ' + esc(p.contact_role) : ''}` : '',
      p.email ? `<a href="mailto:${esc(p.email)}" style="color:#4da3ff">${esc(p.email)}</a>` : '',
      p.phone ? `<a href="tel:${esc(p.phone)}" style="color:#4da3ff">${esc(p.phone)}</a>` : '',
      p.website ? `<a href="${esc(p.website)}" target="_blank" style="color:#4da3ff">${esc(p.website)}</a>` : '',
    ].filter(Boolean).join('<br>');

    sheet.open(`
      <div class="pn" style="font-size:20px;margin:0 0 4px">${esc(p.company_name)}</div>
      <div class="pm" style="margin:0 0 16px">${esc(sub)}</div>

      ${contactBits ? `<div style="font-size:12.5px;line-height:1.6;margin-bottom:16px">${contactBits}</div>` : ''}

      ${p.what_they_do ? `<div style="font-size:12px;color:#aaa;margin-bottom:8px">${esc(p.what_they_do)}</div>` : ''}
      ${p.why_fit ? `<div style="font-size:12px;color:#aaa;margin-bottom:8px"><b>Why:</b> ${esc(p.why_fit)}</div>` : ''}
      ${p.target_package ? `<div style="font-size:12px;margin-bottom:8px"><b>Lead with:</b> ${esc(p.target_package)}</div>` : ''}
      ${p.next_action ? `<div style="font-size:12px;margin-bottom:8px"><b>Next:</b> ${esc(p.next_action)}${p.next_action_date ? ' · ' + esc(p.next_action_date) : ''}</div>` : ''}
      ${p.notes ? `<div style="font-size:12px;color:#888;margin-bottom:12px">${esc(p.notes)}</div>` : ''}

      <div style="display:flex;gap:8px;margin-bottom:20px">
        <select id="dStage" class="inp" style="flex:1">${stageOpts}</select>
        <select id="dOwner" class="inp" style="flex:1">${ownerOpts}</select>
        <button class="btn btn--sm" id="dSave">Save</button>
      </div>

      <div style="font-size:10px;font-weight:900;letter-spacing:1.6px;text-transform:uppercase;color:#555;margin-bottom:10px">Log activity</div>
      <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px">
        <select id="aKind" class="inp" style="flex:1 1 120px">
          ${ACT_KINDS.map(k => `<option value="${k.id}">${esc(k.label)}</option>`).join('')}
        </select>
        <input id="aDate" type="date" class="inp" value="${today()}" style="flex:0 0 140px">
      </div>
      <textarea id="aSummary" class="inp" rows="2" placeholder="What happened?" style="width:100%;margin-bottom:8px"></textarea>
      <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px">
        <input id="aNext" class="inp" placeholder="Next step (optional)" style="flex:1 1 160px">
        <input id="aNextDate" type="date" class="inp" style="flex:0 0 140px">
        <button class="btn btn--sm" id="aLog">Log</button>
      </div>

      <div style="font-size:10px;font-weight:900;letter-spacing:1.6px;text-transform:uppercase;color:#555;margin:20px 0 10px">Activity (${(acts||[]).length})</div>
      ${(acts && acts.length) ? acts.map(a => `
        <div style="border-top:1px solid rgba(255,255,255,.08);padding:10px 0">
          <div style="font-size:11px"><b>${esc(cap(a.kind))}</b> · ${esc(a.who || '?')} · ${fmtDate(a.happened_at)}</div>
          <div style="font-size:12px;color:#aaa;margin-top:3px">${esc(a.summary)}</div>
          ${a.next_step ? `<div style="font-size:11px;color:#ffb020;margin-top:3px">Next: ${esc(a.next_step)}${a.next_step_date ? ' · ' + esc(a.next_step_date) : ''}</div>` : ''}
        </div>
      `).join('') : '<div style="font-size:12px;color:#555">No activity yet — be the first to reach out.</div>'}
    `);

    // wire detail actions
    $('#dSave')?.addEventListener('click', async () => {
      const stage = $('#dStage').value;
      const assigned = $('#dOwner').value;
      const { error } = await pub().from('shoot_prospects')
        .update({ stage, assigned_to: assigned })
        .eq('id', p.id);
      if (error) { toast(error.message, true); return; }
      toast('Saved');
      sheet.close();
      await load(); paint();
    });

    $('#aLog')?.addEventListener('click', async () => {
      const summary = $('#aSummary')?.value?.trim();
      if (!summary) { toast('Write what happened', true); return; }
      const who = app.me.preferred_name || app.me.full_name?.split(' ')[0] || '';
      const row = {
        prospect_id: p.id,
        kind: $('#aKind').value,
        happened_at: ($('#aDate').value || today()) + 'T' + new Date().toTimeString().slice(0, 8),
        who,
        summary,
        next_step: $('#aNext')?.value?.trim() || '',
        next_step_date: $('#aNextDate')?.value || null,
      };
      const { error } = await pub().from('shoot_activities').insert(row);
      if (error) { toast(error.message, true); return; }

      // update prospect next_action if provided
      if (row.next_step) {
        await pub().from('shoot_prospects').update({
          next_action: row.next_step,
          next_action_date: row.next_step_date || null,
        }).eq('id', p.id);
      }

      toast('Logged');
      sheet.close();
      await load(); paint();
    });
  }

  // ── stage expansion sheet ───────────────────────────────────────────
  function openStageList(stageId) {
    const stage = STAGES.find(s => s.id === stageId);
    const cards = filtered().filter(p => p.stage === stageId);
    sheet.open(`
      <div style="font-size:10px;font-weight:900;letter-spacing:1.6px;text-transform:uppercase;color:${stage?.color || '#fff'};margin-bottom:14px">${esc(stage?.label || stageId)} · ${cards.length}</div>
      ${cards.map(p => {
        const sub = [p.suburb, segLabel(p.segment)].filter(Boolean).join(' · ');
        const kinds = actsByProspect[p.id];
        const dots = kinds ? CONTACT_ICONS.filter(c => kinds.has(c.kind)).map(c =>
          `<span title="${c.label}" style="display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;border-radius:50%;background:${c.color}22;color:${c.color};font-size:8px;line-height:1">${c.icon}</span>`
        ).join('') : '';
        return `<div class="row" data-jpid="${p.id}" style="cursor:pointer">
          <div class="row-main"><div class="row-title">${esc(p.company_name)}</div>
          <div class="row-sub">${esc(sub)}${p.assigned_to ? ' · ' + esc(p.assigned_to) : ''}${dots ? ' ' : ''}${dots}</div></div>
          ${p.target_package ? `<span class="pill" style="font-size:9px">${esc(p.target_package)}</span>` : ''}
        </div>`;
      }).join('')}
    `);
    $$('[data-jpid]').forEach(el => el.addEventListener('click', () => {
      sheet.close();
      setTimeout(() => openDetail(el.dataset.jpid), 200);
    }));
  }

  // ── overdue list ────────────────────────────────────────────────────
  function openOverdueList() {
    const od = getOverdue();
    sheet.open(`
      <div style="font-size:10px;font-weight:900;letter-spacing:1.6px;text-transform:uppercase;color:#ffb020;margin-bottom:14px">${od.length} overdue follow-ups</div>
      ${od.map(p => {
        const d = daysAgo(p.next_action_date);
        return `<div class="row" data-jpid="${p.id}" style="cursor:pointer">
          <div class="row-main"><div class="row-title">${esc(p.company_name)}</div>
          <div class="row-sub">${esc(p.next_action || 'No action set')} · day ${d}</div></div>
          <span class="pill" style="background:rgba(255,176,32,.16);color:#ffb020;font-size:9px">${esc(cap(p.stage))}</span>
        </div>`;
      }).join('')}
    `);
    $$('[data-jpid]').forEach(el => el.addEventListener('click', () => {
      sheet.close();
      setTimeout(() => openDetail(el.dataset.jpid), 200);
    }));
  }

  // ── add prospect ────────────────────────────────────────────────────
  function openAddForm() {
    const segOpts = 'agency,production_co,video_production,brand_fashion,brand_beauty,brand_food,brand_homeware,brand_jewellery,brand_ecommerce,photographer,content_creator,collective,casting_agency,model_agency,talent_agency,photography_school,film_school,workshop_provider,other'
      .split(',').map(s => `<option value="${s}">${segLabel(s)}</option>`).join('');
    const ownerOpts = ['', ...OWNERS].map(o => `<option value="${o}">${o||'Unassigned'}</option>`).join('');

    sheet.open(`
      <div style="font-size:16px;font-weight:900;margin-bottom:16px">Add prospect</div>
      <input id="nName" class="inp" placeholder="Company name" style="width:100%;margin-bottom:8px">
      <div style="display:flex;gap:8px;margin-bottom:8px">
        <select id="nSeg" class="inp" style="flex:1">${segOpts}</select>
        <select id="nOwner" class="inp" style="flex:1">${ownerOpts}</select>
      </div>
      <input id="nSuburb" class="inp" placeholder="Suburb" style="width:100%;margin-bottom:8px">
      <input id="nContact" class="inp" placeholder="Contact person" style="width:100%;margin-bottom:8px">
      <input id="nEmail" class="inp" placeholder="Email" style="width:100%;margin-bottom:8px">
      <input id="nPhone" class="inp" placeholder="Phone" style="width:100%;margin-bottom:8px">
      <input id="nWebsite" class="inp" placeholder="Website" style="width:100%;margin-bottom:8px">
      <textarea id="nWhy" class="inp" rows="2" placeholder="Why they're a fit" style="width:100%;margin-bottom:8px"></textarea>
      <input id="nPackage" class="inp" placeholder="Target package (e.g. Agency Day, Block — 10)" style="width:100%;margin-bottom:12px">
      <button class="btn" id="nSave" style="width:100%">Add to pipeline</button>
    `);

    $('#nSave')?.addEventListener('click', async () => {
      const name = $('#nName')?.value?.trim();
      if (!name) { toast('Company name required', true); return; }
      const row = {
        company_name: name,
        segment: $('#nSeg').value,
        assigned_to: $('#nOwner').value,
        suburb: $('#nSuburb')?.value?.trim() || '',
        contact_person: $('#nContact')?.value?.trim() || '',
        email: $('#nEmail')?.value?.trim() || '',
        phone: $('#nPhone')?.value?.trim() || '',
        website: $('#nWebsite')?.value?.trim() || '',
        why_fit: $('#nWhy')?.value?.trim() || '',
        target_package: $('#nPackage')?.value?.trim() || '',
      };
      const { error } = await pub().from('shoot_prospects').insert(row);
      if (error) {
        toast(error.message.includes('unique') ? 'That company already exists' : error.message, true);
        return;
      }
      toast('Added');
      sheet.close();
      await load(); paint();
    });
  }

  // ── monday report preview ───────────────────────────────────────────
  async function openReport() {
    const od = getOverdue();
    const wonList = prospects.filter(p => p.stage === 'won');
    const proposalList = prospects.filter(p => p.stage === 'proposal');
    const meetingList = prospects.filter(p => p.stage === 'meeting');

    // recent activities (last 7 days)
    const weekAgo = new Date(); weekAgo.setDate(weekAgo.getDate() - 7);
    const { data: recentActs } = await pub()
      .from('shoot_activities')
      .select('*, shoot_prospects!inner(company_name)')
      .gte('happened_at', weekAgo.toISOString())
      .order('happened_at', { ascending: false })
      .limit(30);

    const touchCount = recentActs?.length || 0;

    sheet.open(`
      <div style="font-size:16px;font-weight:900;font-style:italic;text-transform:uppercase;letter-spacing:-.4px;margin-bottom:16px">Monday report preview</div>

      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(100px,1fr));gap:12px;margin-bottom:20px">
        <div class="col" style="text-align:center;padding:14px 8px">
          <div style="font-size:28px;font-weight:900;color:#c6ff00">${prospects.length}</div>
          <div style="font-size:10px;color:#8a8a8a;text-transform:uppercase;letter-spacing:1px">Active</div>
        </div>
        <div class="col" style="text-align:center;padding:14px 8px">
          <div style="font-size:28px;font-weight:900;color:#3ddc84">${wonList.length}</div>
          <div style="font-size:10px;color:#8a8a8a;text-transform:uppercase;letter-spacing:1px">Won</div>
        </div>
        <div class="col" style="text-align:center;padding:14px 8px">
          <div style="font-size:28px;font-weight:900;color:#4da3ff">${touchCount}</div>
          <div style="font-size:10px;color:#8a8a8a;text-transform:uppercase;letter-spacing:1px">Touches (7d)</div>
        </div>
        <div class="col" style="text-align:center;padding:14px 8px">
          <div style="font-size:28px;font-weight:900;color:#ffb020">${od.length}</div>
          <div style="font-size:10px;color:#8a8a8a;text-transform:uppercase;letter-spacing:1px">Overdue</div>
        </div>
      </div>

      <div style="font-size:10px;font-weight:900;letter-spacing:1.6px;text-transform:uppercase;color:#555;margin-bottom:8px">Pipeline by stage</div>
      ${STAGES.map(s => {
        const c = filtered().filter(p => p.stage === s.id).length;
        return `<div style="display:flex;justify-content:space-between;padding:4px 0;font-size:12.5px">
          <span style="color:${s.color}">${esc(s.label)}</span><span>${c}</span></div>`;
      }).join('')}

      ${meetingList.length ? `
        <div style="font-size:10px;font-weight:900;letter-spacing:1.6px;text-transform:uppercase;color:#c77dff;margin:16px 0 8px">Meetings (${meetingList.length})</div>
        ${meetingList.slice(0, 5).map(p => `<div style="font-size:12.5px;padding:3px 0">${esc(p.company_name)} · ${esc(p.assigned_to || '?')}</div>`).join('')}
      ` : ''}

      ${proposalList.length ? `
        <div style="font-size:10px;font-weight:900;letter-spacing:1.6px;text-transform:uppercase;color:#ffb020;margin:16px 0 8px">Proposals out (${proposalList.length})</div>
        ${proposalList.slice(0, 5).map(p => `<div style="font-size:12.5px;padding:3px 0">${esc(p.company_name)} · ${esc(p.assigned_to || '?')}</div>`).join('')}
      ` : ''}

      ${od.length ? `
        <div style="font-size:10px;font-weight:900;letter-spacing:1.6px;text-transform:uppercase;color:#ffb020;margin:16px 0 8px">Overdue follow-ups (${od.length})</div>
        ${od.slice(0, 5).map(p => `<div style="font-size:12.5px;padding:3px 0">${esc(p.company_name)} · day ${daysAgo(p.next_action_date)} · ${esc(p.next_action || 'no action set')}</div>`).join('')}
        ${od.length > 5 ? `<div style="font-size:11px;color:#555;padding:3px 0">+ ${od.length - 5} more</div>` : ''}
      ` : ''}

      ${recentActs?.length ? `
        <div style="font-size:10px;font-weight:900;letter-spacing:1.6px;text-transform:uppercase;color:#555;margin:16px 0 8px">Recent touches</div>
        ${recentActs.slice(0, 8).map(a => `<div style="font-size:12px;padding:3px 0;color:#aaa">
          <b>${esc(cap(a.kind))}</b> ${esc(a.shoot_prospects?.company_name || '')} · ${esc(a.who || '')} · ${fmtDate(a.happened_at)}
        </div>`).join('')}
      ` : ''}
    `);
  }

  // ── go ──────────────────────────────────────────────────────────────
  await loadOwners();
  await load();
  paint();
}
