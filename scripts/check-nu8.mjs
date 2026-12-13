// Read-only GetLightdInfo. No wallet data, addresses, claim requests or transactions.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const rpc = '/cash.z.wallet.sdk.rpc.CompactTxStreamer/GetLightdInfo';
const servers = process.argv.slice(2);
if (!servers.length) servers.push('testnet.zec.rocks:443', 'testnet.lwd.zfnd.org:443');
if (servers.some(s => !/^[a-z\d.-]+:[1-9]\d{0,4}$/.test(s) || Number(s.split(':')[1]) > 65535)) {
  console.error('Pass exact host:port values, not URLs.'); process.exit(2);
}
const exec = promisify(execFile);
const dir = await mkdtemp(join(tmpdir(), 'mrl-nu8-'));
function decode(b) {
  if (b.length < 5 || b[0] !== 0 || b.readUInt32BE(1) !== b.length - 5) throw Error('No uncompressed unary gRPC response');
  let i = 5;
  function varint() {
    let result = 0n;
    for (let j = 0n; j < 10n; j++) {
      if (i >= b.length) throw Error('Truncated varint');
      const octet = b[i++];
      result |= BigInt(octet & 127) << (j * 7n);
      if (octet < 128) return result;
    }
    throw Error('Invalid varint');
  }
  const fields = new Map();
  while (i < b.length) {
    const tag = varint(), field = Number(tag >> 3n), wire = Number(tag & 7n);
    if (wire === 0) fields.set(field, varint());
    else if (wire === 2) {
      const n = varint();
      if (n > BigInt(b.length - i)) throw Error('Truncated field');
      const end = i + Number(n);
      fields.set(field, b.subarray(i, end).toString('utf8')); i = end;
    } else if (wire === 1 || wire === 5) {
      i += wire === 1 ? 8 : 4;
      if (i > b.length) throw Error('Truncated field');
    } else throw Error('Unsupported gRPC wire type');
  }
  const chain = fields.get(4), branch = fields.get(6), height = fields.get(7);
  if (typeof chain !== 'string' || typeof branch !== 'string' || typeof height !== 'bigint') throw Error('Missing chain/branch/height');
  return { chain, branch, height };
}
try {
  const body = join(dir, 'request');
  await writeFile(body, Buffer.alloc(5));
  const results = await Promise.all(servers.map(async (host, idx) => {
    const header = join(dir, 'headers-' + idx), output = join(dir, 'body-' + idx);
    try {
      const { stdout: code } = await exec('curl', ['-sS', '--http2', '--max-time', '12', '--max-filesize', '65536',
        '-H', 'content-type: application/grpc', '-H', 'te: trailers', '--data-binary', '@' + body,
        '-D', header, '-o', output, '-w', '%{http_code}', 'https://' + host + rpc], { timeout: 15_000, maxBuffer: 65536 });
      if (code !== '200') return { ok: false, host, detail: 'HTTP ' + code };
      const h = await readFile(header, 'utf8');
      if (!/^grpc-status:[ \t]*0[ \t]*\r?$/mi.test(h)) return { ok: false, host, detail: 'No gRPC OK trailer' };
      const { chain, branch, height } = decode(await readFile(output));
      const ok = chain === 'test' && branch.toLowerCase() === '42e13092' && height >= 4726000n;
      return { host, ok, detail: 'chain=' + chain + ' branch=' + branch + ' height=' + height };
    } catch {
      return { ok: false, host, detail: 'No valid response (check TLS, DNS and curl HTTP/2 support)' };
    }
  }));
  console.log(new Date().toISOString());
  for (const {host, ok, detail} of results) console.log((ok ? 'OK   ' : 'FAIL ') + host + ' ' + detail);
  process.exitCode = results.some(x => !x.ok) ? 1 : 0;
} finally { await rm(dir, { recursive: true, force: true }); }
