// Node 24, shared guard in src/guard.ts, no npm dependencies. Non-spending wallet commands. Never signs or broadcasts.
import { addressPattern, guardObject, isHash, looksPrivate, safeCode } from '../src/guard.ts';
import { comparePayload, NU8_HEIGHT, NU8_BRANCH, parseObservation } from '../src/reconcile.ts';
import { execFile, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile, stat, rename, unlink, writeFile } from 'node:fs/promises';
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

  node scripts/local-watcher.mjs (--sqlite data.sqlite | --sqlite-json rows.json)
    --txid <display-hex> --account-uuid <recipient-uuid> --wallet-build <label>
    [--amount-zatoshi 100000 --memo MRL-EXAMPLE-01] [--chain-proof proof.json]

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

// Wallet DB identifiers are BLOBs. Only validated hexadecimal literals enter SQL.
function accountHex(uuid) {
  if (
    typeof uuid !== 'string' ||
    !/^(?:[0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.test(uuid)
  )
    fail('INVALID_ACCOUNT');
  return uuid.replaceAll('-', '');
}

function reverseHash(hex) {
  if (typeof hex !== 'string' || !/^[0-9a-f]{64}$/i.test(hex)) fail('INVALID_HASH');
  return Buffer.from(hex, 'hex').reverse().toString('hex');
}

export function receiptQuery(txid, accountUuid) {
  if (!isHash(txid)) fail('INVALID_TXID');
  const account = accountHex(accountUuid);
  // Match the transaction's account too. v_transactions has one row per participating account.
  // hex(NULL) is the empty string in SQLite, so preserve NULL explicitly.
  return `SELECT hex(o.txid) AS txid_hex, hex(o.to_account_uuid) AS to_account_uuid,
    o.from_account_uuid, o.is_change, o.output_pool, o.output_index, o.value,
    CASE WHEN o.memo IS NOT NULL THEN hex(o.memo) END AS memo_hex,
    t.mined_height, CASE WHEN b.hash IS NOT NULL THEN hex(b.hash) END AS block_hash_hex,
    tip.height AS tip_height, CASE WHEN tip.hash IS NOT NULL THEN hex(tip.hash) END AS tip_hash_hex
  FROM v_tx_outputs AS o
  JOIN v_transactions AS t ON t.txid = o.txid AND t.account_uuid = o.to_account_uuid
  LEFT JOIN blocks AS b ON b.height = t.mined_height
  LEFT JOIN blocks AS tip ON tip.height = (SELECT max(height) FROM blocks)
  WHERE o.txid = X'${reverseHash(txid)}'
    AND o.to_account_uuid = X'${account}'
    AND o.from_account_uuid IS NULL AND o.is_change = 0
    AND o.output_pool IN (3, 4)`;
}

function memoField(hex) {
  if (hex === null) return null;
  if (typeof hex !== 'string' || hex.length > 1024 || !/^(?:[0-9a-f]{2})*$/i.test(hex)) fail('INVALID_MEMO');
  // Padding also expands the compact F6 marker without converting it to empty text.
  const bytes = Buffer.alloc(512);
  bytes.write(hex, 'hex');
  return { encoding: 'ZIP302_FIELD', base64url: bytes.toString('base64url') };
}

function readHeight(value) {
  if (value !== null && (!Number.isSafeInteger(value) || value < 0 || value > 0xffffffff))
    fail('INVALID_HEIGHT');
  return value;
}

function receiptChain(row, txid, proof) {
  const height = readHeight(row.mined_height);
  const tip = readHeight(row.tip_height);
  const blockHash = row.block_hash_hex === null ? null : reverseHash(row.block_hash_hex);
  const tipHash = row.tip_hash_hex === null ? null : reverseHash(row.tip_hash_hex);
  if (proof !== undefined) {
    const chain = proof?.chain;
    if (
      proof?.network !== 'TESTNET' ||
      proof.txid !== txid ||
      chain?.proof_source !== 'VALIDATING_NODE' ||
      height === null ||
      chain.block_height !== height ||
      !chain.block_hash ||
      (blockHash && chain.block_hash !== blockHash) ||
      (tipHash && chain.tip_height === tip && chain.tip_hash !== tipHash)
    )
      fail('PROOF_CONFLICT');
    return { chain };
  }
  if ((height !== null && height < NU8_HEIGHT) || (tip !== null && tip < NU8_HEIGHT))
    return { chain: null, reason: 'PRE_NU8' };
  if (height === null && blockHash) fail('INVALID_BLOCK');
  if (tip === null || !tipHash) return { chain: null };
  if (height !== null && height > tip) fail('INVALID_TIP');
  return {
    chain: {
      proof_source: 'LIGHTWALLETD_ONLY',
      // This Testnet-only adapter uses the project's NU8 activation schedule.
      consensus_branch_id: NU8_BRANCH,
      block_height: height,
      block_hash: blockHash,
      tip_height: tip,
      tip_hash: tipHash,
      confirmations: height === null ? 0 : tip - height + 1,
      checked_at_utc: new Date().toISOString(),
    },
  };
}

export function observeSqliteRows(rows, options, proof) {
  const { txid, accountUuid, walletBuild, amountZatoshi, memoText } = options;
  if (!isHash(txid) || !Array.isArray(rows)) fail('INVALID_RECEIPT');
  const account = accountHex(accountUuid);
  const matching = rows.filter((row) => {
    if (
      typeof row?.to_account_uuid !== 'string' ||
      !/^[0-9a-f]{32}$/i.test(row.to_account_uuid) ||
      row.from_account_uuid === undefined ||
      ![0, 1].includes(row.is_change) ||
      !Number.isSafeInteger(row.output_pool)
    )
      fail('INVALID_ROW');
    return (
      reverseHash(row.txid_hex) === txid &&
      row.to_account_uuid.toLowerCase() === account &&
      row.from_account_uuid === null &&
      row.is_change === 0 &&
      [3, 4].includes(row.output_pool)
    );
  });
  const data = { ...base(walletBuild), source: 'LOCAL_WALLET_DB', txid, matchCount: matching.length };
  if (matching.length === 0) {
    data.reason = 'NO_MATCHING_OUTPUT';
    data.status = 'PENDING';
  } else if (matching.length > 1) {
    data.status = 'NEEDS_RECHECK';
  } else {
    const [row] = matching;
    if (!Number.isSafeInteger(row.value)) fail('INVALID_AMOUNT');
    data.amountZatoshi = String(row.value);
    data.memo = memoField(row.memo_hex);
    data.output = {
      pool: row.output_pool === 3 ? 'ORCHARD' : 'IRONWOOD',
      output_index: row.output_index,
      recipient_account_ref: account,
      direction: 'INCOMING',
      is_change: false,
    };
    Object.assign(data, receiptChain(row, txid, proof));
    if (row.mined_height === null) data.status = 'PENDING';
  }
  const observation = parseObservation(data);
  guardObject(observation);
  const request =
    amountZatoshi === undefined
      ? null
      : {
          amountZatoshi: BigInt(amountZatoshi),
          memo: new TextEncoder().encode(memoText),
        };
  const { payload, binding, inclusion, codes } = comparePayload(request, observation);
  if (
    codes.includes('INCONSISTENT_CHAIN') ||
    (proof !== undefined && matching.length === 1 && inclusion !== 'CONFIRMED')
  )
    fail('INVALID_PROOF');
  return { ...observation, payload, binding, inclusion };
}

async function readJson(path) {
  const info = await stat(path);
  if (!info.isFile() || info.size > MAX_OUTPUT) fail('INVALID_FILE');
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await readFile(path)));
}

async function collectReceipt(options) {
  let rows;
  if (options.sqliteJson) {
    rows = await readJson(options.sqliteJson);
  } else {
    const sql = receiptQuery(options.txid, options.accountUuid);
    const stdout = execFileSync('sqlite3', ['-readonly', '-json', options.sqlite, sql], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
      maxBuffer: MAX_OUTPUT,
      timeout: 30000,
      windowsHide: true,
    });
    // sqlite3 emits no bytes for an empty result set.
    rows = stdout.trim() ? JSON.parse(stdout) : [];
  }
  const proof = options.chainProof ? await readJson(options.chainProof) : undefined;
  return observeSqliteRows(rows, options, proof);
}

export async function collectObservation(options, run = execute) {
  if (options.sqlite || options.sqliteJson) return collectReceipt(options);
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
  const values = {};
  const opts = new Set([
    '--devtool',
    '--wallet',
    '--wallet-build',
    '--amount-zatoshi',
    '--memo',
    '--out',
    '--server',
    '--sqlite',
    '--sqlite-json',
    '--txid',
    '--account-uuid',
    '--chain-proof',
  ]);
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (Object.hasOwn(values, key)) fail('DUPLICATE_OPTION');
    if (key === '--allow-amount-only' || key === '--help') values[key] = true;
    else {
      if (!opts.has(key) || !argv[i + 1] || argv[i + 1].startsWith('-')) fail('INVALID_OPTIONS');
      const value = argv[++i];
      if (looksPrivate(value, key === '--txid') || addressPattern.test(value)) fail('INVALID_OPTIONS');
      values[key] = value;
    }
  }
  if (values['--help']) return { help: true };
  const devtool = values['--devtool'];
  const wallet = values['--wallet'];
  const walletBuild = values['--wallet-build'];
  const amountZatoshi = values['--amount-zatoshi'];
  const memoText = values['--memo'];
  const out = resolve(values['--out'] ?? 'observation.json');
  const hasCriteria = amountZatoshi !== undefined || memoText !== undefined;
  if (
    !walletBuild ||
    !isBuild(walletBuild) ||
    (hasCriteria &&
      (!amountZatoshi ||
        !isZatoshis(amountZatoshi) ||
        amountZatoshi === '0' ||
        !memoText ||
        !safeCode(memoText)))
  )
    fail('INVALID_OPTIONS');
  const sqlite = values['--sqlite'];
  const sqliteJson = values['--sqlite-json'];
  const txid = values['--txid'];
  const chainProof = values['--chain-proof'];
  if (sqlite || sqliteJson) {
    if (
      (sqlite && sqliteJson) ||
      devtool ||
      wallet ||
      values['--server'] ||
      values['--allow-amount-only'] ||
      !isHash(txid)
    )
      fail('INVALID_OPTIONS');
    const accountUuid = accountHex(values['--account-uuid']);
    for (const input of [sqlite, sqliteJson, chainProof]) {
      if (input && resolve(input).toLowerCase() === out.toLowerCase()) fail('INVALID_OPTIONS');
    }
    return {
      sqlite: sqlite && resolve(sqlite),
      sqliteJson: sqliteJson && resolve(sqliteJson),
      chainProof: chainProof && resolve(chainProof),
      txid,
      accountUuid,
      walletBuild,
      amountZatoshi,
      memoText,
      out,
    };
  }
  if (!devtool || !wallet || !hasCriteria || txid || chainProof || values['--account-uuid'])
    fail('INVALID_OPTIONS');
  return {
    devtool,
    wallet: resolve(wallet),
    walletBuild,
    amountZatoshi,
    memoText,
    server: values['--server'] ?? 'zecrocks',
    out,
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
  let observation;
  try {
    observation = await collectObservation(options);
    if (options.memoText) {
      observation.expected = { amountZatoshi: options.amountZatoshi, memoText: options.memoText };
      if (options.txid) observation.expected.txid = options.txid;
    }
    guardObject(observation);
  } catch {
    console.error('Observation failed. Check the wallet data, receipt format and chain proof.');
    return 2;
  }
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
  console.log('Observation written (' + (observation.status ?? observation.inclusion) + ').');
  return observation.status === 'NEEDS_RECHECK' && observation.payload === 'NOT_COMPARED' ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await main(process.argv.slice(2));
}
