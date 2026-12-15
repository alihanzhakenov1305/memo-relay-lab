import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

// Regular test runs write into the ignored test-results folder, so `git status` stays clean.
// `npm run screenshots` sets MRL_UPDATE_SCREENSHOTS=1 to refresh the images shown in the README.
const dir = new URL(
  process.env.MRL_UPDATE_SCREENSHOTS === '1' ? '../screenshots/' : '../test-results/screenshots/',
  import.meta.url,
);

export async function shot(page, name) {
  await mkdir(dir, { recursive: true });
  await page.screenshot({ path: fileURLToPath(new URL(name, dir)), fullPage: true, animations: 'disabled' });
}
