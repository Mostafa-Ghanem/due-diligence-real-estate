import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';

export default defineConfig({
  site: 'https://due-diligence-real-estate.pages.dev',
  output: 'server',
  trailingSlash: 'always',
  adapter: cloudflare({ imageService: 'passthrough' }),
  vite: { ssr: { noExternal: ['zod'] } },
  devToolbar: { enabled: false },
});
