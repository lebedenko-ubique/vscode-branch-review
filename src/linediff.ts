/** Lines [aStart, aEnd) of the old text were replaced by lines [bStart, bEnd) of the new text. */
export interface LineChange {
  aStart: number;
  aEnd: number;
  bStart: number;
  bEnd: number;
}

type Match = [a: number, b: number];

/** A region with no unique lines and more cells than this is reported as changed instead of running the quadratic LCS. */
const MAX_LCS_CELLS = 4_000_000;

/**
 * Line diff in the style of git's patience diff: lines that occur exactly once on both sides
 * anchor the alignment, the gaps between anchors are diffed the same way, and what is left
 * without unique lines is aligned by a plain longest common subsequence.
 */
export function diffLines(a: readonly string[], b: readonly string[]): LineChange[] {
  const matches: Match[] = [];
  matchRange(a, 0, a.length, b, 0, b.length, matches);
  const changes: LineChange[] = [];
  let i = 0;
  let j = 0;
  for (const [x, y] of [...matches, [a.length, b.length]]) {
    if (x > i || y > j) {
      changes.push({ aStart: i, aEnd: x, bStart: j, bEnd: y });
    }
    i = x + 1;
    j = y + 1;
  }
  return changes;
}

/** The line on the other side that corresponds to `line`: shifted past earlier changes, or the same offset into a change. */
export function mapLine(changes: readonly LineChange[], line: number, from: 'old' | 'new'): number {
  let delta = 0;
  for (const c of changes) {
    const [start, end, otherStart, otherEnd] = from === 'new' ? [c.bStart, c.bEnd, c.aStart, c.aEnd] : [c.aStart, c.aEnd, c.bStart, c.bEnd];
    if (line < start) {
      break;
    }
    if (line < end) {
      return Math.min(otherStart + (line - start), Math.max(otherEnd - 1, otherStart));
    }
    delta = otherEnd - end;
  }
  return line + delta;
}

/** Appends the matching line pairs of a[a0, a1) and b[b0, b1) to `out`, in order. */
function matchRange(a: readonly string[], a0: number, a1: number, b: readonly string[], b0: number, b1: number, out: Match[]): void {
  while (a0 < a1 && b0 < b1 && a[a0] === b[b0]) {
    out.push([a0++, b0++]);
  }
  const suffix: Match[] = [];
  while (a0 < a1 && b0 < b1 && a[a1 - 1] === b[b1 - 1]) {
    suffix.push([--a1, --b1]);
  }
  if (a0 < a1 && b0 < b1) {
    const anchors = uniqueAnchors(a, a0, a1, b, b0, b1);
    if (anchors.length > 0) {
      let i = a0;
      let j = b0;
      for (const [x, y] of anchors) {
        matchRange(a, i, x, b, j, y, out);
        out.push([x, y]);
        i = x + 1;
        j = y + 1;
      }
      matchRange(a, i, a1, b, j, b1, out);
    } else {
      lcs(a, a0, a1, b, b0, b1, out);
    }
  }
  for (let k = suffix.length - 1; k >= 0; k--) {
    out.push(suffix[k]);
  }
}

/** Lines that occur exactly once in each range, reduced to the longest set that is in the same order on both sides. */
function uniqueAnchors(a: readonly string[], a0: number, a1: number, b: readonly string[], b0: number, b1: number): Match[] {
  const counts = new Map<string, { inA: number; inB: number; ai: number; bi: number }>();
  for (let i = a0; i < a1; i++) {
    const e = counts.get(a[i]);
    if (e) {
      e.inA++;
    } else {
      counts.set(a[i], { inA: 1, inB: 0, ai: i, bi: -1 });
    }
  }
  for (let j = b0; j < b1; j++) {
    const e = counts.get(b[j]);
    if (e) {
      e.inB++;
      e.bi = j;
    }
  }
  // Map iteration follows insertion order, so the pairs are already sorted by their old-side line.
  const pairs: Match[] = [];
  for (const e of counts.values()) {
    if (e.inA === 1 && e.inB === 1) {
      pairs.push([e.ai, e.bi]);
    }
  }
  return longestIncreasing(pairs);
}

/** Longest subsequence of `pairs` (sorted by old line) whose new lines also increase (patience sorting). */
function longestIncreasing(pairs: Match[]): Match[] {
  const tails: number[] = []; // tails[n]: index of the pair ending the best run of length n + 1
  const prev = new Int32Array(pairs.length);
  pairs.forEach(([, y], k) => {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pairs[tails[mid]][1] < y) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    prev[k] = lo > 0 ? tails[lo - 1] : -1;
    tails[lo] = k;
  });
  const out: Match[] = new Array(tails.length);
  for (let k = tails.length ? tails[tails.length - 1] : -1, n = tails.length - 1; k >= 0; k = prev[k], n--) {
    out[n] = pairs[k];
  }
  return out;
}

function lcs(a: readonly string[], a0: number, a1: number, b: readonly string[], b0: number, b1: number, out: Match[]): void {
  const n = a1 - a0;
  const m = b1 - b0;
  if (n * m > MAX_LCS_CELLS) {
    return;
  }
  // len[i * w + j]: length of the LCS of a[a0 + i, a1) and b[b0 + j, b1).
  const w = m + 1;
  const len = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      len[i * w + j] = a[a0 + i] === b[b0 + j] ? len[(i + 1) * w + j + 1] + 1 : Math.max(len[(i + 1) * w + j], len[i * w + j + 1]);
    }
  }
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[a0 + i] === b[b0 + j]) {
      out.push([a0 + i++, b0 + j++]);
    } else if (len[(i + 1) * w + j] >= len[i * w + j + 1]) {
      i++;
    } else {
      j++;
    }
  }
}
