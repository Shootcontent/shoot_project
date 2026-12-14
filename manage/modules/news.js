/**
 * Studio News — CRUD for ops.studio_news.
 *
 * Simple list of news items (headline, body, link) with publish/unpublish toggle.
 * Manager+ only.
 */
import { app, can } from '../app.js';
import { $, $$, esc, toast, sheet, fmtDate } from '../ui.js';

const ops = () => app.sb.schema('ops');

function ensureStyles() {
  if ($('#news-css')) return;
  const el = document.createElement('style');
  el.id = 'news-css';
  el.textContent = `
  .news-item{background:var(--g850);border:1px solid var(--border);border-radius:13px;
             padding:16px 18px;margin-bottom:10px}
  .news-item h3{font-size:15px;font-weight:900;margin:0 0 4px}
  .news-meta{font-size:11.5px;color:var(--mid);display:flex;align-items:center;gap:10px;margin-top:2px}
  .news-actions{display:flex;gap:8px;margin-top:12px}`;
  document.head.appendChild(el);
}

export async function renderNews(host) {
  ensureStyles();
  host.innerHTML = '<div class="row-sub">Loading news\u2026</div>';

  const { data: items, error } = await ops()
    .from('studio_news').select('*').order('created_at', { ascending: false });

  if (error) {
    host.innerHTML = `<div class="empty">Could not load news.<br><span style="color:var(--dim);font-size:12px">${esc(error.message)}</span></div>`;
    return;
  }

  const all = items || [];

  host.innerHTML = `
    <div style="display:flex;align-items:center;gap:13px;margin-bottom:18px">
      <span style="font-size:11px;font-weight:900;letter-spacing:2px;text-transform:uppercase;color:var(--mid)">Studio News</span>
      <span style="flex:1;height:1px;background:var(--border)"></span>
      ${can('manager') ? '<button class="btn btn--sm" id="addNewsBtn">+ Add news</button>' : ''}
    </div>
    <div id="newsList">
      ${all.length ? all.map(n => newsCard(n)).join('') : '<div class="empty">No news items yet.</div>'}
    </div>`;

  bindActions(host);
  $('#addNewsBtn')?.addEventListener('click', () => openNewsForm(null, host));
}

function newsCard(n) {
  const dateStr = n.created_at ? fmtDate(n.created_at) : '\u2014';
  const pub = n.published;
  return `<div class="news-item" data-nid="${esc(n.id)}">
    <div style="display:flex;align-items:flex-start;gap:10px">
      <div style="flex:1;min-width:0">
        <h3>${esc(n.headline)}</h3>
        <div class="news-meta">
          <span class="pill" style="${pub ? 'background:rgba(61,220,132,.16);color:#3ddc84' : 'background:var(--g700);color:var(--mid)'}">${pub ? 'Published' : 'Draft'}</span>
          <span>${dateStr}</span>
        </div>
      </div>
    </div>
    ${can('manager') ? `<div class="news-actions">
      <button class="btn btn--sm btn--ghost" data-edit="${esc(n.id)}">Edit</button>
      <button class="btn btn--sm btn--ghost" data-toggle="${esc(n.id)}" style="${pub ? 'border-color:var(--red);color:var(--red)' : 'border-color:var(--green);color:var(--green)'}">${pub ? 'Unpublish' : 'Publish'}</button>
    </div>` : ''}
  </div>`;
}

function bindActions(host) {
  $$('[data-edit]').forEach(b => b.addEventListener('click', async () => {
    const { data: n } = await ops().from('studio_news').select('*').eq('id', b.dataset.edit).single();
    if (!n) return toast('Not found', true);
    openNewsForm(n, host);
  }));

  $$('[data-toggle]').forEach(b => b.addEventListener('click', async () => {
    const id = b.dataset.toggle;
    const { data: n } = await ops().from('studio_news').select('published').eq('id', id).single();
    if (!n) return toast('Not found', true);
    const { error } = await ops().from('studio_news').update({ published: !n.published }).eq('id', id);
    if (error) return toast(error.message || 'Failed', true);
    toast(n.published ? 'Unpublished' : 'Published');
    renderNews(host);
  }));
}

function openNewsForm(existing, host) {
  const isEdit = !!existing;
  sheet.open(`
    <div class="h1" style="font-size:25px;margin:0 0 4px">${isEdit ? 'Edit news' : 'Add news'}</div>
    <label>Headline</label>
    <input id="n-headline" value="${isEdit ? esc(existing.headline) : ''}" placeholder="What happened?">
    <label>Body</label>
    <textarea id="n-body" rows="5" placeholder="The full story\u2026">${isEdit ? esc(existing.body || '') : ''}</textarea>
    <label>Link URL (optional)</label>
    <input id="n-url" value="${isEdit ? esc(existing.link_url || '') : ''}" placeholder="https://\u2026">
    <label>Link label (optional)</label>
    <input id="n-label" value="${isEdit ? esc(existing.link_label || '') : ''}" placeholder="Read more">
    <button class="btn" id="n-save">${isEdit ? 'Save changes' : 'Create'}</button>
    <button class="btn btn--ghost" id="n-x">Cancel</button>
  `);

  $('#n-x').onclick = sheet.close;

  $('#n-save').addEventListener('click', async () => {
    const headline = $('#n-headline').value.trim();
    if (!headline) return toast('Headline is required', true);

    const payload = {
      headline,
      body: $('#n-body').value.trim(),
      link_url: $('#n-url').value.trim() || null,
      link_label: $('#n-label').value.trim() || null,
    };

    const btn = $('#n-save');
    btn.disabled = true;
    btn.textContent = 'Saving\u2026';

    let err;
    if (isEdit) {
      ({ error: err } = await ops().from('studio_news').update(payload).eq('id', existing.id));
    } else {
      payload.published = false;
      payload.created_at = new Date().toISOString();
      ({ error: err } = await ops().from('studio_news').insert(payload));
    }

    if (err) {
      toast(err.message || 'Failed', true);
      btn.disabled = false;
      btn.textContent = isEdit ? 'Save changes' : 'Create';
      return;
    }

    sheet.close();
    toast(isEdit ? 'Updated' : 'News created');
    renderNews(host);
  });
}
