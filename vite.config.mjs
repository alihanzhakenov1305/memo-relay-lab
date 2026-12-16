import { existsSync, readFileSync } from 'node:fs';
import { validateRecording } from './src/recording.ts';
import { defineConfig } from 'vitest/config';

const documentCsp =
  "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; img-src 'self' data: blob:; font-src 'self'; style-src 'self'; base-uri 'none'; form-action 'none'; object-src 'none'";
const headers = {
  'Content-Security-Policy': documentCsp + "; frame-ancestors 'none'",
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

const recording = new URL('./fixtures/recorded-testnet.json', import.meta.url);
const base = process.env.GITHUB_ACTIONS === 'true' ? '/memo-relay-lab/' : '/';
export default defineConfig({
  base,
  plugins: [
    {
      name: 'redacted-recording',
      resolveId(id) {
        if (id === 'virtual:recording') return '\0virtual:recording';
      },
      load(id) {
        if (id !== '\0virtual:recording') return;
        const value = existsSync(recording)
          ? validateRecording(JSON.parse(readFileSync(recording, 'utf8')))
          : null;
        return 'export default ' + JSON.stringify(value);
      },
    },
    {
      // Vite injects its socket client even with HMR disabled.
      name: 'offline-dev',
      apply: 'serve',
      transformIndexHtml: {
        order: 'post',
        handler(html) {
          return html.replace(`<script type="module" src="${base}@vite/client"></script>`, '');
        },
      },
    },
    {
      name: 'static-security-headers',
      apply: 'build',
      // GitHub Pages ignores _headers. frame-ancestors is only valid in an HTTP header.
      transformIndexHtml() {
        return [
          {
            tag: 'meta',
            attrs: { 'http-equiv': 'Content-Security-Policy', content: documentCsp },
            injectTo: 'head-prepend',
          },
        ];
      },
      generateBundle() {
        const source =
          '/*\n' +
          Object.entries(headers)
            .map(([name, value]) => '  ' + name + ': ' + value + '\n')
            .join('');
        this.emitFile({ type: 'asset', fileName: '_headers', source });
      },
    },
  ],
  optimizeDeps: { exclude: ['@elemental-zcash/zaddr_wasm_parser'] },
  build: { target: 'es2022' },
  server: {
    fs: {
      deny: [
        '.env',
        '.env.*',
        '*.{crt,pem}',
        '**/.git/**',
        '**/observation.json',
        '**/expected.json',
        '**/*.tmp',
      ],
    },
    headers,
    hmr: false,
    ws: false,
    host: '127.0.0.1',
  },
  preview: { headers, host: '127.0.0.1' },
  test: { include: ['src/**/*.unit.test.ts'] },
});
