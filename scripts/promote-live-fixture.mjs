import { readFile, stat, writeFile, rename, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { guardJson, safeCode, isHash } from '../src/guard.ts';
import {
  MAX_OBSERVATION_BYTES,
  readAmount,
  parseObservation,
  redactComparison,
  comparePayload,
} from '../src/reconcile.ts';
import { validateRecording } from '../src/recording.ts';

const target = fileURLToPath(new URL('../fixtures/recorded-testnet.json', import.meta.url));

async function readPrivate(path) {
  if ((await stat(path)).size > MAX_OBSERVATION_BYTES) throw new Error('File exceeds 32 KB.');
  return guardJson(new TextDecoder('utf-8', { fatal: true }).decode(await readFile(path)));
}

export async function promote(file, destination = target, expectedFile) {
  const input = await readPrivate(file);
  const observed = parseObservation(input);
  if (
    observed.source !== 'LOCAL_WALLET_DB' ||
    !observed.output ||
    !observed.txid ||
    observed.chain?.proof_source !== 'VALIDATING_NODE' ||
    observed.status ||
    input.reason != null ||
    (observed.matchCount ?? 1) !== 1 ||
    /simulated|fixture/i.test(observed.walletBuild)
  )
    throw new Error('Expected one bound wallet B output with validating-node evidence.');

  const expected = expectedFile ? await readPrivate(expectedFile) : input.expected;
  if (
    !expected ||
    typeof expected.memoText !== 'string' ||
    !safeCode(expected.memoText) ||
    !isHash(expected.txid) ||
    expected.txid !== observed.txid
  )
    throw new Error('Missing original criteria or matching sender txid.');
  const request = {
    amountZatoshi: BigInt(readAmount(expected.amountZatoshi)),
    memo: new TextEncoder().encode(expected.memoText),
  };
  if (request.amountZatoshi === 0n) throw new Error('Missing positive expected amount.');
  const verdict = comparePayload(request, observed);
  if (
    verdict.binding !== 'BOUND' ||
    verdict.inclusion !== 'CONFIRMED' ||
    !['MATCH', 'MISMATCH'].includes(verdict.status)
  )
    throw new Error('Inconsistent wallet evidence. Check the original request and chain proof.');
  const report = await redactComparison(request, observed, verdict);
  const replay = validateRecording(report);
  const temp = destination + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temp, JSON.stringify(report, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    await rename(temp, destination);
  } finally {
    await unlink(temp).catch(() => {});
  }
  return replay;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const args = process.argv.slice(2);
  try {
    if (args.length > 2 || args.some((a) => a.startsWith('-'))) throw new Error();
    await promote(args[0] ?? 'observation.json', target, args[1]);
    console.log('Wrote redacted RECORDED_TESTNET replay. Restart dev or rebuild the app.');
  } catch (e) {
    const known =
      /^(?:Privacy warning|Invalid observation:|File exceeds|Expected one|Missing original|Missing positive|Inconsistent wallet)/;
    console.error(
      known.test(e.message)
        ? e.message
        : 'Promotion failed. Check observation.json and optional expected.json.',
    );
    process.exitCode = 1;
  }
}
