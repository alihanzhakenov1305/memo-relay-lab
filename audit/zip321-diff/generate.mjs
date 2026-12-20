import fixtures from '../../fixtures/zip321.json' with { type: 'json' };

const { S, T, U } = fixtures.addresses;
const encode = bytes => Buffer.from(bytes).toString('base64url');
export const defaultSeed = 0x3210302;
export const count = 10_000;

// Each family mutates one rule. Vary valid context independently so a rejection
// cannot mask another invalid field. The first round supplies shrink targets.
export function* generate(seed) {
  let state = seed;
  function random(n) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) % n;
  }
  const pick = values => values[random(values.length)];
  const bytes = n => Buffer.from(Array.from({ length: n }, () => random(256)));
  const unique = new Set();
  const minimal = new Map();
  for (let round = 0; unique.size < count; round++) {
    const small = round === 0;
    const shielded = small ? S : pick([U, S]);
    const idx = small ? 1 : pick([1, 9999, 1 + random(9999)]);
    const whole = small ? 1 : random(21_000_000);
    const frac = String(random(100_000_000)).padStart(8, '0');
    const tail = small ? Buffer.alloc(0) : bytes(random(32));
    const ascii = bytes(random(32)).toString('hex');
    const cases = [];
    const add = (rule, query, address = shielded) => cases.push({ rule, query, address });
    const amount = (rule, value, address) => add(rule, 'amount=' + value, address);
    const memo = (rule, value) => add(rule, 'memo=' + value);
    const payload = (rule, prefix) => memo(rule, encode([...prefix, ...tail]));

    for (const value of ['0.1', '0.29', '19.99999999', '0', '21000000', '0.00000001'])
      amount('decimal-' + value, value);
    amount('random-decimal', whole + '.' + frac);
    amount('leading-zeros', '0'.repeat(1 + random(30)) + whole + '.' + frac);
    amount('excess-precision', small ? '0.000000001' : whole + '.' + frac + random(10));
    amount('exponent', small ? '1e-5' : whole + 'e-' + random(10));
    amount('missing-whole', small ? '.5' : '.' + frac);
    amount('missing-fraction', whole + '.');
    amount('positive-sign', '+' + whole);
    amount('negative-sign', '-' + whole);
    amount('over-limit', small ? '21000001' : round % 2 ? '21000000.' + (1 + random(99999999)) : 21000001 + whole);
    amount('zero-transparent', small ? '0' : '0.' + '0'.repeat(1 + random(8)), T);
    amount('escaped-amount', small ? '%31' : '%30' + whole);
    add('parameter-case', 'Amount=' + whole);
    add('duplicate-amount', 'amount=' + whole + '&amount=' + (small ? 99 : random(999)));
    add('address-conflict', 'address=' + S + '&address.0=' + U, '');
    add('zero-index', 'amount.0=' + whole);
    add('padded-index', 'amount.01=' + whole + '&address.1=' + T, '');
    add('missing-address', 'memo.' + idx + '=' + (small ? '' : encode(tail)));
    add('required', 'req-x' + (small ? '' : ascii) + '=');
    add('optional-flag', 'x' + (small ? '' : ascii));
    add('empty-pair', '&');
    add('escaped-text', 'label=%26%3D' + ascii + '&message=' + ascii + '%3D%26');
    add('bad-escape', 'label=%' + (small ? '' : 'z' + ascii));
    add('sparse', 'memo.' + idx + '=' + encode(Buffer.from(ascii)) +
      '&amount.' + idx + '=' + whole + '.' + frac + '&address.' + idx + '=' + U, small ? '' : pick(['', S, T]));
    add('indexed-memo', 'address.' + idx + '=' + U + '&memo.' + idx + '=' + encode(Buffer.from(ascii)), T);

    memo('padding', (small ? 'YQ' : encode(bytes(1 + 3 * random(12)))) + '==');
    memo('standard-plus', (small ? '' : encode(bytes(3 * random(10)))) + '+w');
    memo('standard-slash', (small ? '' : encode(bytes(3 * random(10)))) + '/w');
    memo('escaped-memo', (small ? '' : ascii) + pick(['%26', '%3D']));
    memo('escaped-base64', (small ? '' : encode(bytes(3 * random(10)))) + '%51Q');
    memo('nonzero-pad-bits', (small ? '' : encode(Buffer.alloc(3 * random(20), 65))) + 'QR');
    memo('invalid-length', 'A'.repeat(small ? 1 : 4 * random(15) + 1));
    memo('512-bytes', encode(Buffer.alloc(512, 65 + random(26))));
    memo('oversize', encode(Buffer.alloc(small ? 513 : 513 + random(256), 65)));
    payload('arbitrary', [0xff]);
    payload('private-use', [0xf5]);
    payload('reserved', [0xf6, 1]);
    memo('empty-marker', encode([0xf6, ...Buffer.alloc(small ? 0 : random(24))]));
    payload('invalid-utf8', [0xc0]);
    memo('trailing-nul', encode(Buffer.from((small ? '' : ascii) + '\0')));
    memo('embedded-nul', encode(Buffer.from('A\0B' + ascii)));
    memo('bom', encode(Buffer.from('\uFEFF' + (small ? '' : ascii))));
    memo('empty-memo', '');

    for (const [type, address] of [['unified', U], ['sapling', S]]) {
      add(type + '-uppercase', '', address.toUpperCase());
      const split = small ? 1 : 1 + random(address.length - 6);
      add(type + '-mixed', '', address.slice(0, split).toUpperCase() + address.slice(split));
      add(type + '-checksum', '', address.slice(0, -1) + pick(['q', 'p', 'x']));
    }
    if (round < 8) add('long-address', '', 'utest1' + 'q'.repeat(4091 + round * 1024));

    for (const { rule, query, address } of cases) {
      let lead = address;
      const parts = query ? query.split('&') : [];
      if (!small) {
        // Rotate between lead, query and sparse recipients, in arbitrary order.
        if (lead && random(2)) {
          const suffix = rule.startsWith('decimal-') || query.startsWith('memo=') ? '.' + idx : '';
          if (suffix) parts[0] = parts[0].replace('=', suffix + '=');
          parts.push('address' + suffix + '=' + lead);
          lead = '';
          if (suffix && random(2)) lead = T;
        }
        if (random(2)) {
          const extra = 1000 + random(8000);
          if (extra !== idx) parts.push('address.' + extra + '=' + T, 'amount.' + extra + '=' + (whole + 1));
        }
        if (lead && rule !== 'escaped-text' && random(2)) parts.push('message=' + ascii + '%26%3D');
        for (let i = parts.length - 1; i > 0; i--) {
          const j = random(i + 1);
          [parts[i], parts[j]] = [parts[j], parts[i]];
        }
      }
      const uri = 'zcash:' + lead + (parts.length ? '?' + parts.join('&') : '');
      if (unique.has(uri)) continue;
      unique.add(uri);
      if (small) minimal.set(rule, uri);
      yield { uri, rule, minimal: minimal.get(rule) };
      if (unique.size === count) return;
    }
  }
}
