/**
 * Directory — clients, suppliers and crew in one place.
 *
 * Sources:
 *  - Pipeline prospects (shoot_prospects in public schema)
 *  - Booking clients (from /api/admin/bookings)
 * Merged and deduplicated by company name / email.
 */
import { app, can } from '../app.js';
import { $, $$, esc, toast, sheet, fmtDate, cap } from '../ui.js';

const pub = () => app.sb.schema('public');

function segLabel(s) { return cap((s || '').replace(/_/g, ' ')); }

export async function renderDirectory(host) {
  host.innerHTML = '<div class="row-sub">Loading directory…</div>';

  let contacts = [];
  let search = '';
  let typeFilter = 'all'; // all, prospect, client

  async function load() {
    // Load prospects
    const { data: prospects } = await pub()
      .from('shoot_prospects')
      .select('id, company_name, segment, suburb, email, phone, contact_person, contact_role, website, stage, assigned_to, what_they_do')
      .order('company_name');

    // Load booking clients
    let clients = [];
    try {
      const r = await fetch('/api/admin/bookings?limit=500');
      if (r.ok) {
        const data = await r.json();
        // Deduplicate by email
        const seen = new Set();
        (data.bookings || []).forEach(b => {
          if (!b.email || seen.has(b.email)) return;
          seen.add(b.email);
          clients.push({
            type: 'client',
            name: b.name,
            email: b.email,
            phone: b.phone || '',
            detail: `Booked ${b.studiosLabel} · ${b.date}`,
          });
        });
      }
    } catch {}

    // Build unified contact list
    contacts = [];

    // Add prospects
    (prospects || []).forEach(p => {
      contacts.push({
        type: 'prospect',
        id: p.id,
        name: p.company_name,
        sub: [p.suburb, segLabel(p.segment)].filter(Boolean).join(' · '),
        email: p.email || '',
        phone: p.phone || '',
        contact: p.contact_person || '',
        contactRole: p.contact_role || '',
        website: p.website || '',
        stage: p.stage,
        assignedTo: p.assigned_to || '',
        detail: p.what_they_do || '',
      });
    });

    // Add clients that don't match any prospect by email
    const prospectEmails = new Set((prospects || []).map(p => (p.email || '').toLowerCase()).filter(Boolean));
    clients.forEach(c => {
      if (c.email && prospectEmails.has(c.email.toLowerCase())) return;
      contacts.push({ ...c, sub: 'Booking client' });
    });

    contacts.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  }

  function filtered() {
    let list = contacts;
    if (typeFilter !== 'all') list = list.filter(c => c.type === typeFilter);
    if (search) {
      const q = search.toLowerCase();
      list = list.filter(c =>
        (c.name || '').toLowerCase().includes(q) ||
        (c.email || '').toLowerCase().includes(q) ||
        (c.contact || '').toLowerCase().includes(q) ||
        (c.phone || '').includes(q)
      );
    }
    return list;
  }

  function paint() {
    const list = filtered();
    const prospectCount = contacts.filter(c => c.type === 'prospect').length;
    const clientCount = contacts.filter(c => c.type === 'client').length;

    host.innerHTML = `
      <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:18px">
        <input class="inp" id="dirSearch" placeholder="Search name, email, phone…" value="${esc(search)}" style="flex:1 1 200px">
        <button class="tb ${typeFilter==='all'?'on':''}" data-type="all">All ${contacts.length}</button>
        <button class="tb ${typeFilter==='prospect'?'on':''}" data-type="prospect">Prospects ${prospectCount}</button>
        <button class="tb ${typeFilter==='client'?'on':''}" data-type="client">Clients ${clientCount}</button>
      </div>

      <div class="card" style="padding:2px 18px 10px">
        ${list.length ? list.map(c => `
          <div class="row" data-cid="${c.id || ''}" data-cemail="${esc(c.email)}" style="cursor:pointer">
            <div class="row-main">
              <div class="row-title">${esc(c.name)}</div>
              <div class="row-sub">${esc(c.sub || '')}${c.contact ? ' · ' + esc(c.contact) : ''}</div>
            </div>
            <div style="display:flex;gap:8px;align-items:center">
              ${c.email ? `<a href="mailto:${esc(c.email)}" class="tb" style="font-size:9px;padding:6px 10px" onclick="event.stopPropagation()">Email</a>` : ''}
              ${c.phone ? `<a href="tel:${esc(c.phone)}" class="tb" style="font-size:9px;padding:6px 10px" onclick="event.stopPropagation()">Call</a>` : ''}
            </div>
          </div>
        `).join('') : '<div class="empty">No contacts found.</div>'}
      </div>
      <div style="font-size:11px;color:var(--dim);text-align:center;margin-top:12px">${list.length} of ${contacts.length} contacts</div>
    `;

    // Wire
    $('#dirSearch')?.addEventListener('input', e => { search = e.target.value.trim(); paint(); });
    $$('[data-type]').forEach(b => b.addEventListener('click', () => {
      typeFilter = b.dataset.type; paint();
    }));
    $$('[data-cid]').forEach(el => el.addEventListener('click', () => {
      const c = contacts.find(x => x.id === el.dataset.cid || (!x.id && x.email === el.dataset.cemail));
      if (c) openContact(c);
    }));
  }

  function openContact(c) {
    sheet.open(`
      <div style="font-size:20px;font-weight:900;margin:0 0 4px">${esc(c.name)}</div>
      <div class="pm" style="margin:0 0 16px">${esc(c.sub || '')}</div>
      <div class="card" style="margin-bottom:12px;padding:12px 16px">
        ${c.contact ? `<div class="row" style="border:none;padding:6px 0"><div class="row-main"><div class="row-sub">Contact</div><div class="row-title" style="font-size:13px">${esc(c.contact)}${c.contactRole ? ' · ' + esc(c.contactRole) : ''}</div></div></div>` : ''}
        ${c.email ? `<div class="row" style="padding:6px 0"><div class="row-main"><div class="row-sub">Email</div><div class="row-title" style="font-size:13px"><a href="mailto:${esc(c.email)}">${esc(c.email)}</a></div></div></div>` : ''}
        ${c.phone ? `<div class="row" style="padding:6px 0"><div class="row-main"><div class="row-sub">Phone</div><div class="row-title" style="font-size:13px"><a href="tel:${esc(c.phone)}">${esc(c.phone)}</a></div></div></div>` : ''}
        ${c.website ? `<div class="row" style="padding:6px 0"><div class="row-main"><div class="row-sub">Website</div><div class="row-title" style="font-size:13px"><a href="${esc(c.website)}" target="_blank">${esc(c.website)}</a></div></div></div>` : ''}
        ${c.detail ? `<div class="row" style="padding:6px 0"><div class="row-main"><div class="row-sub">About</div><div style="font-size:12px;color:#aaa;margin-top:3px">${esc(c.detail)}</div></div></div>` : ''}
        ${c.stage ? `<div class="row" style="padding:6px 0"><div class="row-main"><div class="row-sub">Pipeline stage</div><span class="pill pill--info">${esc(cap(c.stage))}</span></div></div>` : ''}
        ${c.assignedTo ? `<div class="row" style="padding:6px 0"><div class="row-main"><div class="row-sub">Assigned to</div><div class="row-title" style="font-size:13px">${esc(c.assignedTo)}</div></div></div>` : ''}
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        ${c.email ? `<a href="mailto:${esc(c.email)}" class="btn btn--sm">Email</a>` : ''}
        ${c.phone ? `<a href="tel:${esc(c.phone)}" class="btn btn--sm btn--ghost">Call</a>` : ''}
        ${c.phone ? `<a href="https://wa.me/${c.phone.replace(/[^0-9]/g,'')}" target="_blank" class="btn btn--sm btn--ghost">WhatsApp</a>` : ''}
      </div>
      <button class="btn btn--ghost" style="margin-top:8px" onclick="document.getElementById('sheet').classList.remove('on')">Close</button>
    `);
  }

  await load();
  paint();
}
