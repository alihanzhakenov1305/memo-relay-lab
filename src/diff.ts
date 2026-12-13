export type Edit = { kind: 'equal' | 'insert' | 'delete'; value: string };

// Bounded to the two 512-byte memos. Code points keep surrogate pairs intact.
export function memoDiff(expected: string, actual: string) {
  const a = Array.from(expected),
    b = Array.from(actual);
  if (a.length > 512 || b.length > 512) throw new Error('MEMO_TOO_LONG');
  const lengths = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lengths[i][j] =
        a[i] === b[j] ? 1 + lengths[i + 1][j + 1] : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
    }
  }
  const edits: Edit[] = [];
  function add(kind: Edit['kind'], value: string) {
    const last = edits.at(-1);
    if (last?.kind === kind) last.value += value;
    else edits.push({ kind, value });
  }
  let i = 0,
    j = 0;
  while (i < a.length || j < b.length) {
    if (a[i] === b[j]) {
      add('equal', a[i++]);
      j++;
    } else if (j === b.length || (i < a.length && lengths[i + 1][j] >= lengths[i][j + 1]))
      add('delete', a[i++]);
    else add('insert', b[j++]);
  }
  return edits;
}

export function visible(text: string) {
  return text.replace(/[\p{C}\p{Z}\p{M}]/gu, (c) =>
    c === ' '
      ? '␠'
      : c === '\n'
        ? '↵'
        : c === '\t'
          ? '⇥'
          : '⟨U+' + c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0') + '⟩',
  );
}
