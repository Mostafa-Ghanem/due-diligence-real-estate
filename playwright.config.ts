import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  testDir:'./tests', timeout:60_000, fullyParallel:true, retries:1,
  use:{ baseURL:'http://127.0.0.1:4321', trace:'retain-on-failure' },
  webServer:{ command:'npm run dev -- --host 127.0.0.1 --port 4321', url:'http://127.0.0.1:4321', reuseExistingServer:false, timeout:120_000 },
  projects:[{name:'chromium',use:{...devices['Desktop Chrome']}},{name:'mobile',use:{...devices['Pixel 7']}}]
});
