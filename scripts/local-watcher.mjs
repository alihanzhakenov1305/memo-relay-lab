// Node 24, shared guard in src/guard.ts, no npm dependencies. Non-spending wallet commands. Never signs or broadcasts.
import { addressPattern, looksPrivate, safeCode } from '../src/guard.ts';
import { comparePayload, NU8_HEIGHT, NU8_BRANCH } from '../src/reconcile.ts';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { rename, unlink, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const HEADER = 'Date,Action,Symbol,Volume,Currency,Account,Total,Price,Fee,FeeCurrency,Memo';
const MAX_ZAT = 2_100_000_000_000_000n;
const MAX_OUTPUT = 8 * 1024 * 1024;
const MINED_DATE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} [+-]\d{2}:\d{2}(?::\d{2})?$/;
const runFile = promisify(execFile);

const USAGE = `Memo Relay Lab local Testnet watcher (Node 24)
Usage:
  node scripts/local-watcher.mjs --devtool /path/to/zcash-devtool --wallet /path/to/B \\
    --wallet-build zcash-devtool@8e760fe8 --amount-zatoshi 100000 --memo MRL-EXAMPLE-01

Options:
  --out observation.json   Private local artifact (default: observation.json)
  --server zecrocks        Server accepted by zcash-devtool (default: zecrocks)
  --allow-amount-only      Report a unique amount-only hint without comparing its memo.
                           Use only on an isolated B wallet; may be unrelated.
  --help                  Show this text

Pass only a generated test code as --memo (it may be visible in process history).
Never use a seed, identity file, viewing key, or real payment details.
`;

function fail(code) {
  throw new Error(code);
}
function isBuild(build) {
  return /^[A-Za-z0-9][A-Za-z0-9 .+_/@-]{0,95}$/.test(build);
}
function isZatoshis(value) {
  return /^(?:0|[1-9]\d{0,15})$/.test(value) && BigInt(value) <= MAX_ZAT;
}

/**
 * Pinned upstream prints fixed columns with println!, not RFC4180 quoting.
 * The free-text Memo is last; preserve every character after separator ten
 * (including literal quotes, commas, tabs and outer spaces).
 * Raw newlines are ambiguous in this upstream format. Reject unsupported rows
 * as a batch, instead of guessing which memo belongs to a transaction.
 */
export function parseWalletCsv(csv) {
  if (typeof csv !== 'string' || csv.length > MAX_OUTPUT) fail('CSV_SIZE');
  const lines = csv.replace(/^\uFEFF/, '').split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  if (lines.shift() !== HEADER) fail('CSV_HEADER');
  return lines.map((line) => {
    const cells = [];
    let start = 0;
    for (let i = 0; i < 10; i++) {
      const comma = line.indexOf(',', start);
      if (comma < 0) fail('CSV_AMBIGUOUS');
      cells.push(line.slice(start, comma));
      start = comma + 1;
    }
    const [date, action, symbol, volume, currency, account, total, price, fee, feeCurrency] = cells;
    if (date !== '' && !MINED_DATE.test(date)) fail('CSV_DATE');
    if (!['RECEIVE', 'SEND'].includes(action)) fail('CSV_ACTION');
    if (symbol !== 'TAZ') fail('CSV_NOT_TESTNET');
    // Pinned CLI always emits empty Total/Price and a UUID with optional display name.
    // A comma in a name shifts columns; do not accept a row with corrupted alignment.
    if (
      currency !== 'USD' ||
      !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}(?: \([^,]*\))?$/i.test(account) ||
      total !== '' ||
      price !== '' ||
      (fee && !/^ {0,2}\d+(?:\.\d{1,8})? TAZ$/.test(fee))
    ) {
      fail('CSV_AMBIGUOUS');
    }
    if (feeCurrency !== 'TAZ') fail('CSV_NOT_TESTNET');
    const amount = /^ {0,2}(\d{1,8})(?:\.(\d{1,8}))? TAZ$/.exec(volume);
    if (!amount) fail('CSV_AMOUNT');
    const amountZatoshi = (
      BigInt(amount[1]) * 100_000_000n +
      BigInt((amount[2] ?? '').padEnd(8, '0'))
    ).toString();
    if (!isZatoshis(amountZatoshi)) fail('CSV_AMOUNT');
    const memoText = line.slice(start);
    if (memoText.includes('\r') || memoText.includes('\0') || Buffer.byteLength(memoText, 'utf8') > 512)
      fail('CSV_MEMO');
    return { action, mined: date !== '', amountZatoshi, memoText };
  });
}

const base = (walletBuild) => ({
  schemaVersion: 2,
  source: 'CSV_HINT',
  network: 'TESTNET',
  walletBuild,
  txid: null,
  output: null,
  chain: null,
  amountZatoshi: null,
  memo: null,
  payload: 'NOT_COMPARED',
  binding: 'UNBOUND',
  inclusion: 'UNKNOWN',
});

export function observeRows(rows, { amountZatoshi, memoText, walletBuild, allowAmountOnly = false }) {
  const initial = base(walletBuild);
  const received = rows.filter((row) => row.action === 'RECEIVE');
  const memo = received.filter((row) => row.memoText === memoText);
  // Count all memo hits before inspecting amounts or mined dates.
  const candidates =
    memo.length || !allowAmountOnly ? memo : received.filter((row) => row.amountZatoshi === amountZatoshi);
  const matchCount = candidates.length;
  if (!matchCount) {
    return { ...initial, status: 'PENDING', inclusion: 'PENDING', matchCount, reason: 'NO_MATCHING_OUTPUT' };
  }
  if (matchCount > 1) {
    return {
      ...initial,
      status: 'NEEDS_RECHECK',
      binding: 'AMBIGUOUS',
      matchCount,
      reason: 'AMBIGUOUS_CSV_MATCH',
    };
  }
  const [row] = candidates;
  const hint = {
    ...initial,
    matchCount,
    amountZatoshi: row.amountZatoshi,
    status: row.mined ? 'NEEDS_RECHECK' : 'PENDING',
    inclusion: row.mined ? 'UNKNOWN' : 'PENDING',
  };
  // Do not copy an unrelated payment's memo into the private file.
  if (!row.memoText) return { ...hint, reason: 'CSV_MEMO_UNAVAILABLE' };
  if (!memo.length) return { ...hint, reason: 'AMOUNT_ONLY_CANDIDATE' };
  hint.memo = { encoding: 'WALLET_TEXT', text: row.memoText };
  hint.reason = row.amountZatoshi === amountZatoshi ? 'EXACT_CSV_OUTPUT' : 'MEMO_CANDIDATE';
  hint.payload = comparePayload(
    {
      amountZatoshi: BigInt(amountZatoshi),
      memo: new TextEncoder().encode(memoText),
    },
    hint,
  ).payload;
  return hint;
}

export async function collectObservation(options, run = execute) {
  const { devtool, wallet, server, walletBuild } = options;
  const invoke = (command, ...args) => run(devtool, ['wallet', '-w', wallet, command, ...args]);
  const failure = (reason) => ({ ...base(walletBuild), status: 'NEEDS_RECHECK', reason });
  let info;
  try {
    info = JSON.parse(await invoke('get-info', '-s', server));
  } catch {
    return failure('GET_INFO_FAILED');
  }
  if (info?.chain_name !== 'test' || !Number.isSafeInteger(info?.chain_tip_height))
    return failure('TESTNET_NU8_NOT_OBSERVED');
  if (info.chain_tip_height < NU8_HEIGHT) return failure('PRE_NU8');
  if (info.consensus_branch_id != null && String(info.consensus_branch_id).toLowerCase() !== NU8_BRANCH)
    return failure('BRANCH_MISMATCH');
  try {
    await invoke('sync', '-s', server);
  } catch {
    return failure('SYNC_FAILED');
  }
  try {
    await invoke('enhance', '-s', server);
  } catch {
    return failure('ENHANCE_FAILED');
  }
  let csv;
  try {
    csv = await invoke('list-tx', '--mode', 'csv');
  } catch {
    return failure('LIST_TX_FAILED');
  }
  try {
    return observeRows(parseWalletCsv(csv), options);
  } catch {
    return failure('CSV_UNSUPPORTED');
  }
}

async function execute(binary, args) {
  const env = { ...process.env, NO_COLOR: '1', TERM: 'dumb', RUST_LOG: 'off' };
  const { stdout } = await runFile(binary, args, {
    shell: false,
    env,
    encoding: 'utf8',
    maxBuffer: MAX_OUTPUT,
    timeout: 10 * 60_000,
    windowsHide: true,
  });
  return stdout;
}

export function parseOptions(argv) {
  if (argv.some((value) => looksPrivate(value) || addressPattern.test(value))) fail('INVALID_OPTIONS');
  const values = {};
  const opts = new Set([
    '--devtool',
    '--wallet',
    '--wallet-build',
    '--amount-zatoshi',
    '--memo',
    '--out',
    '--server',
  ]);
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (Object.hasOwn(values, key)) fail('DUPLICATE_OPTION');
    if (key === '--allow-amount-only' || key === '--help') values[key] = true;
    else {
      if (!opts.has(key) || !argv[i + 1] || argv[i + 1].startsWith('-')) fail('INVALID_OPTIONS');
      values[key] = argv[++i];
    }
  }
  if (values['--help']) return { help: true };
  const devtool = values['--devtool'];
  const wallet = values['--wallet'];
  const walletBuild = values['--wallet-build'];
  const amountZatoshi = values['--amount-zatoshi'];
  const memoText = values['--memo'];
  if (
    typeof devtool !== 'string' ||
    !devtool ||
    typeof wallet !== 'string' ||
    !wallet ||
    typeof walletBuild !== 'string' ||
    !isBuild(walletBuild) ||
    typeof amountZatoshi !== 'string' ||
    !isZatoshis(amountZatoshi) ||
    amountZatoshi === '0' ||
    typeof memoText !== 'string' ||
    !safeCode(memoText)
  )
    fail('INVALID_OPTIONS');
  return {
    devtool,
    wallet: resolve(wallet),
    walletBuild,
    amountZatoshi,
    memoText,
    server: values['--server'] ?? 'zecrocks',
    out: resolve(values['--out'] ?? 'observation.json'),
    allowAmountOnly: values['--allow-amount-only'] === true,
  };
}

async function main(argv) {
  let options;
  try {
    options = parseOptions(argv);
  } catch {
    console.error('Invalid watcher options. Use --help for usage.');
    return 2;
  }
  if (options.help) {
    console.log(USAGE);
    return 0;
  }
  const observation = await collectObservation(options);
  if (looksPrivate(observation.memo?.text ?? '')) {
    console.error('Privacy guard blocked the observation.');
    return 2;
  }
  // Preserve the independent request criteria only in the private local file.
  observation.expected = { amountZatoshi: options.amountZatoshi, memoText: options.memoText };
  // Write privately and atomically. Never echo parser input, CLI output, keys or
  // wallet file paths on stdout/stderr; users deliberately import the JSON file.
  const temp = options.out + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temp, JSON.stringify(observation, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    await rename(temp, options.out);
  } catch {
    await unlink(temp).catch(() => {});
    console.error('Could not write observation file.');
    return 2;
  }
  console.log('Observation written (' + observation.status + ').');
  return observation.status === 'NEEDS_RECHECK' && observation.payload === 'NOT_COMPARED' ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await main(process.argv.slice(2));
}
