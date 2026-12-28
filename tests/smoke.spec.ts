import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test('EN and AR home render without critical accessibility issues', async ({page}) => {
  for (const path of ['/', '/ar/']) {
    const r=await page.goto(path); expect(r?.status()).toBe(200); expect(await page.locator('h1').count()).toBe(1);
    const results=await new AxeBuilder({page}).analyze();
    expect(results.violations.filter(v=>['critical','serious'].includes(v.impact ?? '')).map(v=>v.id)).toEqual([]);
  }
});

test('project listing and detail work in both languages', async ({page}) => {
  for (const path of ['/projects/','/ar/projects/','/projects/31-north-tower/','/ar/projects/31-north-tower/']) {
    const r=await page.goto(path); expect(r?.status()).toBe(200); expect(await page.locator('h1').count()).toBe(1);
  }
});

test('no horizontal overflow on mobile', async ({page}) => {
  await page.setViewportSize({width:390,height:844}); await page.goto('/projects/31-north-tower/');
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>document.documentElement.clientWidth+1); expect(overflow).toBe(false);
});
