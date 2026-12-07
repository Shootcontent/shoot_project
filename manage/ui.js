/**
 * Shared UI primitives and formatting.
 *
 * This module imports nothing of ours on purpose. app.js and every module
 * depend on it, so if it ever imported back from app.js the registry would
 * read ICON before app.js had finished evaluating and the whole app would
 * fail to start. Keep it a leaf.
 */

export const $  = s => document.querySelector(s);
export const $$ = s => [...document.querySelectorAll(s)];

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

export const fmtTime = d => new Date(d).toLocaleTimeString('en-ZA',{hour:'2-digit',minute:'2-digit',hour12:false});
export const fmtDate = d => new Date(d).toLocaleDateString('en-ZA',{day:'numeric',month:'short'});
export const fmtFull = d => new Date(d).toLocaleDateString('en-ZA',{weekday:'long',day:'numeric',month:'long',year:'numeric'});
export const rands   = v => 'R' + Number(v || 0).toLocaleString('en-ZA',{maximumFractionDigits:0});
export const dur     = m => m == null ? '' : `${Math.floor(m/60)}h ${String(m%60).padStart(2,'0')}m`;
export const initials = n => (n||'').trim().split(/\s+/).slice(0,2).map(w => w[0] || '').join('').toUpperCase();
export const today   = () => new Date().toISOString().slice(0,10);
export const cap     = s => s ? s[0].toUpperCase() + s.slice(1) : '';

export function toast(msg, bad) {
  const t = $('#toast');
  if (!t) return;
  t.textContent = msg; t.classList.toggle('bad', !!bad); t.classList.add('on');
  clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove('on'), 2800);
}

export const sheet = {
  open(html){ $('#sheetBody').innerHTML = html; $('#sheet').classList.add('on'); },
  close(){ $('#sheet').classList.remove('on'); }
};

/** The placeholder an unbuilt module renders. Says what it will do and what blocks it. */
export function stub({ title, does, needs, status = 'Not built yet' }) {
  return `
    <div class="stub">
      <div class="stub-h">
        <span class="stub-t">${esc(title)}</span>
        <span class="pill pill--soon">${esc(status)}</span>
      </div>
      <ul>${does.map(d => `<li>${esc(d)}</li>`).join('')}</ul>
      ${needs ? `<div class="stub-need"><b>Blocked on:</b> ${esc(needs)}</div>` : ''}
    </div>`;
}

export const ICON = {
  home:  '<svg viewBox="0 0 24 24"><path d="M3 10.5 12 3l9 7.5V21a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/></svg>',
  cal:   '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 11h18"/></svg>',
  chart: '<svg viewBox="0 0 24 24"><path d="M3 21h18M7 17v-6M12 17V7M17 17v-9"/></svg>',
  funnel:'<svg viewBox="0 0 24 24"><path d="M3 4h18l-7 8v7l-4 2v-9z"/></svg>',
  tag:   '<svg viewBox="0 0 24 24"><path d="M20.6 13.4 12 22l-9-9V3h10zM7.5 7.5h.01"/></svg>',
  book:  '<svg viewBox="0 0 24 24"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>',
  file:  '<svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M9 15h6M9 11h3"/></svg>',
  card:  '<svg viewBox="0 0 24 24"><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/></svg>',
  people:'<svg viewBox="0 0 24 24"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/></svg>',
  clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  more:  '<svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/></svg>',
  gear:  '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
};
