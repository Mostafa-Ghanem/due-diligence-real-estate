import { test, expect } from '@playwright/test';
import projects from '../src/data/projects.json' with { type: "json" };

test('all 131 publishable project routes resolve EN + AR', async ({request}) => {
  expect(projects).toHaveLength(131);
  for (const p of projects) {
    for (const path of [`/projects/${p.slug}/`,`/ar/projects/${p.slug}/`]) {
      const r=await request.get(path,{maxRedirects:0}); expect(r.status(), path).toBe(200);
    }
  }
});

test('legacy 410 routes return real 410', async ({request}) => {
  for (const path of ['/projects/mountain-view-icity-of-new-cairo/','/projects/stone-street-mall-new-cairo/']) {
    const r=await request.get(path,{maxRedirects:0}); expect(r.status(),path).toBe(410);
  }
});
