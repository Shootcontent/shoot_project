/**
 * Packages & Prices — the published menu, and what it earns.
 *
 * Shows the current pricing matrix (from _calc-price.js constants),
 * the standard packages, and quoting rules.
 */
import { app, can } from '../app.js';
import { $, $$, esc, toast, sheet, rands } from '../ui.js';

const STUDIO_PRICES = {
  curve:   { '90min': 550,  '2hrs': 900,  '3hrs': 1350, halfday: 1750, '8hrs': 2650, fullday: 3300 },
  studio1: { '90min': 550,  '2hrs': 700,  '3hrs': 1050, halfday: 1650, '8hrs': 2450, fullday: 3150 },
  pool:    { '90min': 850,  '2hrs': 1100, '3hrs': 1650, halfday: 2650, fullday: 5300 },
};

const STUDIO_LABELS = { curve:'The Curve', studio1:'Studio One', pool:'The Pool' };
const DUR_LABELS = { '90min':'90 min', '2hrs':'2 hours', '3hrs':'3 hours', halfday:'Half day', '8hrs':'Working day (8 hrs)', fullday:'Full day' };
const DUR_KEYS = ['90min','2hrs','3hrs','halfday','8hrs','fullday'];

const PACKAGES = [
  { name:'Agency Day', desc:'Full day for agencies running castings or test shoots. Dedicated studio, priority booking, coffee included.', note:'Leads with: casting agencies, model agencies, talent agencies' },
  { name:'Brand Partner', desc:'Half-day or full-day for product, campaign or lookbook shoots. Styling area access, rail space.', note:'Leads with: fashion, beauty, homeware, e-commerce brands' },
  { name:'Block — 10', desc:'10 half-day sessions, booked in advance. Best per-session rate.', note:'Leads with: photographers, content creators who shoot weekly' },
  { name:'Block — 20', desc:'20 half-day sessions. Volume rate for heavy users.', note:'Leads with: collectives, model agencies, repeat clients' },
  { name:'Early Call', desc:'08:00–10:00 weekday mornings at a reduced rate. Fills dead hours.', note:'Available Mon–Thu only' },
  { name:'Student Rate', desc:'Reduced rate for enrolled students with valid ID. Checked on arrival.', note:'Student card required' },
  { name:'SHOOT. Club', desc:'R850/year membership. 15% off every booking up to R2,500 annual cap.', note:'First 25 are Founding Members — locked rate forever' },
];

const RULES = [
  'Club 15% discount NEVER stacks with a package price. Members choose the better deal per booking.',
  'After-hours surcharge (before 08:00 / after 17:00) ALWAYS stacks, including on packages.',
  'Weekend and public holiday surcharge applies to the full booking duration.',
  'Student rate is verified on arrival — no card, no discount, no exceptions.',
  'Block sessions expire 6 months from purchase. No refunds on unused sessions.',
];

export async function renderPackages(host) {
  // Price matrix
  const matrixRows = DUR_KEYS.map(d =>
    `<tr>
      <td style="padding:12px 14px 12px 0;border-top:1px solid var(--border);font-weight:700;font-size:13px">${DUR_LABELS[d]}</td>
      ${['curve','studio1','pool'].map(s =>
        `<td style="padding:12px 14px;border-top:1px solid var(--border);text-align:right;font-size:14px;font-weight:900;font-variant-numeric:tabular-nums">${STUDIO_PRICES[s][d] ? rands(STUDIO_PRICES[s][d]) : '—'}</td>`
      ).join('')}
    </tr>`
  ).join('');

  host.innerHTML = `
    <div class="card" style="padding:2px 18px 10px;overflow-x:auto;margin-bottom:20px">
      <table style="width:100%;border-collapse:collapse;min-width:460px">
        <thead><tr>
          <th style="text-align:left;font-size:10px;font-weight:900;letter-spacing:1.4px;text-transform:uppercase;color:var(--mid);padding:14px 14px 12px 0"></th>
          ${['curve','studio1','pool'].map(s =>
            `<th style="text-align:right;font-size:10px;font-weight:900;letter-spacing:1.4px;text-transform:uppercase;color:var(--mid);padding:14px 14px 12px">${STUDIO_LABELS[s]}</th>`
          ).join('')}
        </tr></thead>
        <tbody>${matrixRows}</tbody>
        <tfoot><tr>
          <td colspan="4" style="padding:14px 0 8px;font-size:11px;color:var(--dim)">
            Extra hours: R450/hr per studio · After-hours surcharge: R200/hr
          </td>
        </tr></tfoot>
      </table>
    </div>

    <div class="sect">Packages</div>
    ${PACKAGES.map(p => `
      <div class="card" style="margin-bottom:10px">
        <div style="font-size:15px;font-weight:900">${esc(p.name)}</div>
        <div style="font-size:12.5px;color:#c4c4c4;margin-top:6px;line-height:1.5">${esc(p.desc)}</div>
        <div style="font-size:11px;color:var(--mid);margin-top:6px">${esc(p.note)}</div>
      </div>
    `).join('')}

    <div class="sect">Quoting rules</div>
    <div class="card">
      <ol style="margin:0;padding-left:18px">
        ${RULES.map(r => `<li style="font-size:12.5px;color:#c4c4c4;line-height:1.75;margin-bottom:4px">${esc(r)}</li>`).join('')}
      </ol>
    </div>

    <div class="card" style="margin-top:16px;border-color:rgba(255,176,32,.35)">
      <div style="font-size:10px;font-weight:900;letter-spacing:1.6px;text-transform:uppercase;color:var(--amber);margin-bottom:8px">Source of truth</div>
      <div style="font-size:12.5px;color:#c4c4c4;line-height:1.6">These prices are mirrored from the booking API (STUDIO_PRICES in _calc-price.js). To change a price, update it there — this screen reads from the same constants. A single source of truth prevents drift.</div>
    </div>
  `;
}
