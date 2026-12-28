// Re-fetches each project's source pages and extracts candidate price / payment /
// delivery values. Never overwrites projects.json: it writes a review report to
// docs/refresh/ so a human approves every change ("no unverified info").
//
// Usage: node scripts/refresh-content.mjs [--pilot] [--ids BM-001,BM-002]
import fs from 'node:fs';

const args = process.argv.slice(2);
const arg = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const projects = JSON.parse(fs.readFileSync('src/data/projects.json', 'utf8'));
let ids = arg('--ids')?.split(',');
if (args.includes('--pilot')) ids = JSON.parse(fs.readFileSync('docs/pilot/pilot.json', 'utf8')).projects;
const targets = ids ? projects.filter((p) => ids.includes(p.id)) : projects;

const UA = 'Mozilla/5.0 (compatible; DueDiligenceContentBot/1.0; +https://duediligence-re.com)';
async function fetchText(url) {
  try {
    const res = await fetch(url, { headers: { 'user-agent': UA, 'accept-language': 'en,ar' }, redirect: 'follow', signal: AbortSignal.timeout(20000) });
    return { status: res.status, text: res.ok ? await res.text() : '' };
  } catch (e) { return { status: 0, text: '', error: e.message }; }
}

const toText = (html) => html
  .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ')
  .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');

const uniq = (a) => [...new Set(a.map((s) => s.trim()))].slice(0, 5);
function extract(text) {
  const near = (re) => uniq([...text.matchAll(re)].map((m) => m[0]));
  return {
    price: near(/(?:start(?:s|ing)?\s*(?:from|at)?|price[sd]?\s*(?:from)?|from)\s*:?\s*(?:EGP|LE|E£)?\s*[\d.,]+\s*(?:million|m|k)?\s*(?:EGP|LE|جنيه)?(?:\s*(?:per|\/)\s*(?:sqm|m2|meter|square meter))?/gi)
      .concat(near(/يبدأ\s*(?:من)?\s*[\d.,]+\s*(?:مليون|ألف)?\s*جنيه/g)),
    downPayment: near(/\d{1,2}\s*%\s*(?:down\s*payment|deposit|مقدم)|(?:down\s*payment|مقدم)\s*(?:of)?\s*\d{1,2}\s*%/gi),
    installmentYears: near(/(?:over|up to|installments?\s*(?:over|up to)?|تقسيط\s*(?:حتى|على)?)\s*\d{1,2}\s*(?:years|yrs|سنوات|سنة)/gi),
    delivery: near(/(?:deliver(?:y|ed)|handover|completion|استلام|التسليم)[^.]{0,40}?20[2-3]\d/gi),
  };
}

const today = new Date().toISOString().slice(0, 10);
const results = [];
for (const p of targets) {
  const urls = [p.source.primary, p.source.secondary].filter((u) => /^https?:\/\//.test(u));
  const pages = [];
  for (const url of urls) {
    const r = await fetchText(url);
    pages.push({ url, status: r.status, error: r.error, found: r.text ? extract(toText(r.text)) : null });
  }
  results.push({
    id: p.id, name: p.name.en,
    current: { price: p.price.display, paymentPlan: p.paymentPlan, delivery: p.delivery, sourceDate: p.source.date },
    pages,
  });
  process.stdout.write(`${p.id} ${pages.map((x) => x.status).join('/')}\n`);
}

fs.mkdirSync('docs/refresh', { recursive: true });
fs.writeFileSync(`docs/refresh/${today}.json`, JSON.stringify(results, null, 2));
const cell = (a) => (a?.length ? a.join('<br>') : '—');
const md = [`# Content refresh — ${today}`, '', 'Candidates only. Approve a value by editing `src/data/projects.json` and updating `source.date`.', ''];
for (const r of results) {
  md.push(`## ${r.id} — ${r.name}`, '', `Current: price **${r.current.price || '—'}** · payment **${r.current.paymentPlan || '—'}** · delivery **${r.current.delivery || '—'}** · source date ${r.current.sourceDate || '—'}`, '');
  md.push('| Source | HTTP | Price | Down payment | Years | Delivery |', '|---|---|---|---|---|---|');
  for (const pg of r.pages) {
    const f = pg.found;
    md.push(`| ${pg.url} | ${pg.status || pg.error} | ${cell(f?.price)} | ${cell(f?.downPayment)} | ${cell(f?.installmentYears)} | ${cell(f?.delivery)} |`);
  }
  md.push('');
}
fs.writeFileSync(`docs/refresh/${today}.md`, md.join('\n'));
const dead = results.flatMap((r) => r.pages).filter((p) => p.status !== 200).length;
console.log(`refreshed ${results.length} projects; ${dead} source URLs not reachable`);
