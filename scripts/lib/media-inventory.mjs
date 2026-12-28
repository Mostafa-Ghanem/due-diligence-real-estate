import fs from 'node:fs';

// Inventory rows are keyed by Canonical ID, or only by project name for new projects.
const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');
function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows;
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h.replace(/^\uFEFF/, ''), r[i] ?? ''])));
}
const INVENTORY = 'data/media/media_assets_2026.csv';
const inventory = fs.existsSync(INVENTORY) ? parseCsv(fs.readFileSync(INVENTORY, 'utf8')) : [];
// Best first: official, then legacy fallbacks, then "replace if possible"; larger images first.
const RANK = { ACQUIRE_OFFICIAL_IMAGE: 0, ACQUIRE_OFFICIAL_BROCHURE: 0, REVIEW_OFFICIAL_IMAGE: 1, KEEP_LEGACY_FALLBACK: 2, KEEP_ONLY_IF_NEEDED_REPLACE: 3 };
export function inventoryFor(p) {
  let rows = inventory.filter((r) => r['Canonical ID'] === p.id);
  if (!rows.length) {
    const exact = inventory.filter((r) => !r['Canonical ID'] && norm(r.Project) === norm(p.name.en));
    rows = exact.length ? exact : inventory.filter((r) => !r['Canonical ID'] && r.Project.length > 4 && norm(p.name.en).includes(norm(r.Project)));
  }
  return rows
    .filter((r) => r.Decision in RANK && r.HTTP === '200')
    .sort((a, b) => RANK[a.Decision] - RANK[b.Decision] || (Number(b.Width) || 0) - (Number(a.Width) || 0))
    .map((r) => ({ url: r.URL, hint: `${r['Is Hero'] === 'YES' ? 'hero ' : ''}${r.Title} ${r.URL}`, page: r['Source Seed'],
      width: Number(r.Width) || 0, pdf: r.Decision === 'ACQUIRE_OFFICIAL_BROCHURE', decision: r.Decision, sourceType: r['Source Type'] }));
}

