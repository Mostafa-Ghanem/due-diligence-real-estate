import { defineMiddleware } from 'astro:middleware';
import { redirectRuleFor } from './lib/redirects';

const goneHtml = (path: string) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="robots" content="noindex"><title>410 — Gone</title><body><main><h1>410 — Gone</h1><p>This legacy URL has been retired.</p><p><a href="/projects/">Browse current projects</a></p><small>${path}</small></main></body></html>`;

export const onRequest = defineMiddleware(async (context, next) => {
  const rule = redirectRuleFor(context.url.pathname);
  if (rule?.action === '301' && rule.to) {
    const destination = new URL(rule.to, context.url.origin);
    if (rule.keepQuery) destination.search = context.url.search;
    return Response.redirect(destination, 301);
  }
  if (rule?.action === '410') {
    return new Response(goneHtml(context.url.pathname), { status: 410, headers: { 'content-type': 'text/html; charset=utf-8', 'x-robots-tag': 'noindex' } });
  }
  const response = await next();
  response.headers.set('x-content-source', 'due-diligence-master-2026');
  return response;
});
