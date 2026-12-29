import { test, expect, type APIRequestContext } from '@playwright/test';
import projects from '../src/data/projects.json' with { type: "json" };
import redirects from '../src/data/redirects.json' with { type: "json" };

type Rule = { from: string; to: string; action: 'KEEP_200' | '301' | '410' };
const rules = redirects as Rule[];

// Floor that catches an accidental mass removal; the exact count comes from the data. Raise it as the catalog grows.
const MIN_PROJECTS = 1300;
const CONCURRENCY = 8;

// HTTP-only checks: no browser or viewport is involved, so the "mobile" project would only repeat the same requests.
test.skip(({ isMobile }) => isMobile, 'HTTP-only checks, already run by the chromium project');
// Tracing would store thousands of full responses; failures list the exact paths instead.
test.use({ trace: 'off' });

async function statusOf(request: APIRequestContext, path: string, maxRedirects = 0) {
  const r = await request.get(path, { maxRedirects });
  const result = { status: r.status(), location: r.headers()['location'] };
  await r.dispose();
  return result;
}

test('catalog has the expected size and unique slugs', () => {
  expect(projects.length).toBeGreaterThanOrEqual(MIN_PROJECTS);
  expect(new Set(projects.map((p) => p.slug)).size).toBe(projects.length);
});

for (const [lang, prefix] of [['EN', ''], ['AR', '/ar']]) {
  test(`every project route returns 200 (${lang})`, async ({ request }) => {
    test.setTimeout(10 * 60_000);
    const queue = projects.map((p) => `${prefix}/projects/${p.slug}/`);
    const failures: string[] = [];
    let checked = 0;
    await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
      for (let path = queue.pop(); path; path = queue.pop()) {
        try {
          const { status } = await statusOf(request, path);
          if (status !== 200) failures.push(`${status} ${path}`);
        } catch (e) {
          failures.push(`${(e as Error).message.split('\n')[0]} ${path}`);
        }
        checked++;
      }
    }));
    expect(failures).toEqual([]);
    expect(checked).toBe(projects.length);
    console.log(`crawled ${checked} ${lang} project routes`);
  });
}

test('every rule in the redirect map is honoured', async ({ request }) => {
  const active = rules.filter((r) => r.action !== 'KEEP_200');
  test.skip(active.length === 0, 'src/data/redirects.json has no 301/410 rules');
  for (const rule of active) {
    const { status, location } = await statusOf(request, rule.from);
    expect(status, rule.from).toBe(Number(rule.action));
    if (rule.action === '301') {
      expect(location, `${rule.from} location header`).toBeTruthy();
      expect(new URL(location!, 'http://x').pathname, rule.from).toBe(new URL(rule.to, 'http://x').pathname);
    }
  }
});

// These two came from the previous site's redirect map, which has been empty here since the first commit.
// Without a rule they must end as "not found" and never as a live page; if a 410 rule is added, 410 is required.
test('retired legacy project URLs are not served', async ({ request }) => {
  for (const path of ['/projects/mountain-view-icity-of-new-cairo/', '/projects/stone-street-mall-new-cairo/']) {
    const expected = rules.some((r) => r.from === path && r.action === '410') ? 410 : 404;
    expect((await statusOf(request, path, 5)).status, path).toBe(expected);
  }
});
