export type DiffOp = 'equal' | 'insert' | 'delete';

export type DiffHunk = {
  op: DiffOp;
  text: string;
};

function splitLines(text: string): string[] {
  if (text === '') return [];
  return text.split(/\r\n|\r|\n/);
}

function lcsTable(a: string[], b: string[]): number[][] {
  const m = a.length;
  const n = b.length;
  const table: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      if (a[i - 1] === b[j - 1]) {
        table[i][j] = table[i - 1][j - 1] + 1;
      } else {
        table[i][j] = Math.max(table[i - 1][j], table[i][j - 1]);
      }
    }
  }
  return table;
}

export function diffTexts(before: string, after: string): { hunks: DiffHunk[] } {
  const a = splitLines(before);
  const b = splitLines(after);
  if (a.length + b.length <= 2000) return { hunks: diffLines(a, b) };
  let prefix = 0;
  let suffix = 0;
  const overlap = Math.min(a.length, b.length);
  while (prefix < overlap && a[prefix] === b[prefix]) prefix++;
  while (suffix < overlap - prefix && a[a.length - suffix - 1] === b[b.length - suffix - 1]) suffix++;

  const hunks: DiffHunk[] = [];
  const append = (op: DiffOp, lines: string[]) => {
    if (lines.length) hunks.push({ op, text: lines.join('\n') });
  };
  append('equal', a.slice(0, prefix));
  const left = a.slice(prefix, a.length - suffix);
  const right = b.slice(prefix, b.length - suffix);
  if (left.length + right.length <= 2000) {
    hunks.push(...diffLines(left, right));
  } else {
    append('delete', left);
    append('insert', right);
  }
  append('equal', a.slice(a.length - suffix));
  return { hunks };
}

function diffLines(a: string[], b: string[]): DiffHunk[] {
  const table = lcsTable(a, b);
  let i = a.length;
  let j = b.length;
  const stack: DiffHunk[] = [];
  while (i > 0 && j > 0) {
    if (a[i - 1] === b[j - 1]) {
      stack.push({ op: 'equal', text: a[i - 1] });
      i--;
      j--;
    } else if (table[i - 1][j] >= table[i][j - 1]) {
      stack.push({ op: 'delete', text: a[i - 1] });
      i--;
    } else {
      stack.push({ op: 'insert', text: b[j - 1] });
      j--;
    }
  }
  while (i > 0) {
    stack.push({ op: 'delete', text: a[i - 1] });
    i--;
  }
  while (j > 0) {
    stack.push({ op: 'insert', text: b[j - 1] });
    j--;
  }
  return stack.reverse();
}
