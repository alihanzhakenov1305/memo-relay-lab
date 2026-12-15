// Refreshes screenshots/*.png from the end-to-end suite. Cross-platform; no shell involved.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const cli = createRequire(import.meta.url).resolve('@playwright/test/cli');
const result = spawnSync(process.execPath, [cli, 'test', ...process.argv.slice(2)], {
  stdio: 'inherit',
  env: { ...process.env, MRL_UPDATE_SCREENSHOTS: '1' },
});
process.exitCode = result.status ?? 1;
