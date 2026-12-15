import { readFile, stat, writeFile, rename, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { guardJson, safeCode } from '../src/guard.ts';
import { MAX_OBSERVATION_BYTES, parseObservation, redactComparison, comparePayload } from '../src/reconcile.ts';

const target = fileURLToPath(new URL('../fixtures/recorded-testnet.json', import.meta.url));

async function readPrivate(path) {
  if ((await stat(path)).size > MAX_OBSERVATION_BYTES) throw new Error('File exceeds 32 KB.');
  return guardJson(new TextDecoder('utf-8', { fatal: true }).decode(await readFile(path)));
}

export async function promote(file, destination = target, expectedFile) {
  const input = await readPrivate(file);
  const observed = parseObservation(input);
  if (
    observed.source !== 'LOCAL_WATCHER' ||
    observed.status !== 'CONFIRMED' ||
    observed.matchCount !== 1 ||
    !observed.amountZatoshi ||
    !observed.memoText ||
    !['EXACT_CSV_OUTPUT', 'MEMO_CANDIDATE', 'AMOUNT_ONLY_CANDIDATE'].includes(observed.reason) ||
    /simulated|fixture/i.test(observed.walletBuild)
  )
    throw new Error('Expected one confirmed LOCAL_WATCHER output.');
  const expected = expectedFile ? await readPrivate(expectedFile) : input.expected;
  if (!expected || typeof expected.memoText !== 'string' || !safeCode(expected.memoText)) {
    throw new Error('Missing original criteria. Use the v2 watcher or supply expected.json.');
  }
  const criteria = parseObservation({
    ...observed,
    amountZatoshi: expected.amountZatoshi,
    memoText: expected.memoText,
  });
  if (!criteria.amountZatoshi || criteria.amountZatoshi === '0')
    throw new Error('Missing positive expected amount.');
  const request = {
    amountZatoshi: BigInt(criteria.amountZatoshi),
    memo: new TextEncoder().encode(criteria.memoText),
  };
  const verdict = comparePayload(request, observed);
  const reason = verdict.memoDiff
    ? 'AMOUNT_ONLY_CANDIDATE'
    : verdict.amountDiff
      ? 'MEMO_CANDIDATE'
      : 'EXACT_CSV_OUTPUT';
  if (
    !['MATCH', 'MISMATCH'].includes(verdict.status) ||
    observed.reason !== reason ||
    (verdict.memoDiff && verdict.amountDiff)
  ) {
    throw new Error('Inconsistent watcher evidence. Check the original request.');
  }
  const report = await redactComparison(request, { ...observed, source: 'RECORDED_TESTNET' }, verdict);
  const temp = destination + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temp, JSON.stringify(report, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    await rename(temp, destination);
  } finally {
    await unlink(temp).catch(() => {});
  }
  return report;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const args = process.argv.slice(2);
  try {
    if (args.length > 2 || args.some((a) => a.startsWith('-'))) throw new Error();
    await promote(args[0] ?? 'observation.json', target, args[1]);
    console.log('Wrote redacted RECORDED_TESTNET replay. Restart dev or rebuild the app.');
  } catch (e) {
    const known =
      /^(?:Privacy warning|Invalid observation:|File exceeds|Expected one|Missing original|Missing positive|Inconsistent watcher)/;
    console.error(
      known.test(e.message)
        ? e.message
        : 'Promotion failed. Check observation.json and optional expected.json.',
    );
    process.exitCode = 1;
  }
}
