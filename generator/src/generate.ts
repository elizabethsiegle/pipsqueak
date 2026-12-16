import {
  neighbors,
  pipMap,
  type Move,
  type Difficulty,
  type Puzzle,
  type Rule,
  type Region,
} from './rules';
import { solve, type Search } from './solver';

function random(seed: string) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h |= 0;
    h = (h + 0x6d2b79f5) | 0;
    let n = Math.imul(h ^ (h >>> 15), 1 | h);
    n = (n + Math.imul(n ^ (n >>> 7), 61 | n)) ^ n;
    return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffled<T>(items: T[], rng: () => number) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
function makeTiling(w: number, h: number, rng: () => number) {
  const free = new Set(Array.from({ length: w * h }, (_, i) => i));
  const tiles: [number, number][] = [];
  function visit(): boolean {
    if (!free.size) return true;
    const a = Math.min(...free);
    free.delete(a);
    for (const b of shuffled(neighbors(a, w, h), rng)) {
      if (!free.delete(b)) continue;
      tiles.push([a, b]);
      if (visit()) return true;
      tiles.pop();
      free.add(b);
    }
    free.add(a);
    return false;
  }
  visit();
  return shuffled(tiles, rng);
}

function derive(pips: number[], rng: () => number, level: Difficulty): Rule {
  const sum = pips.reduce((a, b) => a + b, 0);
  if (pips.length === 1) return { kind: 'sum', target: sum };
  const count = new Set(pips).size;
  const r = rng();
  if (count === 1 && r < 0.9) return { kind: 'equal' };
  if (r < 0.16 && count === pips.length) return { kind: 'different' };
  if (r > 0.97 && level !== 'easy') return { kind: 'free' };
  if (r > 0.78)
    return rng() < 0.5 ? { kind: 'gt', target: Math.max(0, sum - 1) } : { kind: 'lt', target: sum + 1 };
  return { kind: 'sum', target: sum };
}
function candidate(date: string, difficulty: Difficulty, edition: number, rng: () => number) {
  const width = difficulty === 'hard' ? 5 : 4,
    height = difficulty === 'easy' ? 3 : 4;
  const tiling = makeTiling(width, height, rng);
  if (difficulty !== 'easy' && rng() < 0.55) tiling.pop();
  const values = new Map<number, number>();
  const partner = new Map<number, number>();
  const tiles = tiling.map(([a, b]): [number, number] => {
    const x = Math.floor(rng() * 7),
      y = Math.floor(rng() * 7);
    if (x !== y) {
      partner.set(a, b);
      partner.set(b, a);
    }
    values.set(a, x);
    values.set(b, y);
    return [x, y];
  });
  const free = new Set(shuffled([...values.keys()], rng));
  const regions: Region[] = [];
  while (free.size) {
    const cells = [free.values().next().value!];
    free.delete(cells[0]);
    const goal = rng() < 0.18 ? 1 : 2 + Math.floor(rng() * (difficulty === 'hard' ? 4 : 3));
    while (cells.length < goal) {
      const choices = cells
        .flatMap((c) => neighbors(c, width, height))
        .filter((c) => free.has(c) && !cells.includes(partner.get(c) ?? -1));
      if (!choices.length) break;
      const c = choices[Math.floor(rng() * choices.length)];
      cells.push(c);
      free.delete(c);
    }
    const pips = cells.map((c) => values.get(c)!);
    let rule = derive(pips, rng, difficulty);
    if (rule.kind === 'gt' && pips.every((n) => n === 0)) rule = { kind: 'equal' };
    regions.push({ cells: cells.sort((a, b) => a - b), rule });
  }
  return {
    puzzle: {
      id: [date, difficulty, edition].join('/'),
      date,
      difficulty,
      width,
      height,
      regions,
      tiles: shuffled(tiles, rng),
    },
    values,
  };
}
// Reveal an edge cell where the competing solutions disagree with the original tiling.
function refine(p: Puzzle, values: Map<number, number>, solutions: Move[][]): Puzzle | undefined {
  if (p.regions.length >= p.tiles.length + 2) return;
  const rivals = solutions.map((s) => pipMap(p, s));
  for (const r of p.regions) {
    if (r.cells.length < 2) continue;
    for (const c of r.cells) {
      if (rivals.every((v) => v.get(c) === values.get(c))) continue;
      const rest = r.cells.filter((n) => n !== c);
      // Only peel a leaf, preserving the connected region after the split.
      if (neighbors(c, p.width, p.height).filter((n) => rest.includes(n)).length !== 1) continue;
      const solo: Region = { cells: [c], rule: { kind: 'sum', target: values.get(c)! } };
      const sum = rest.reduce((a, n) => a + values.get(n)!, 0);
      const keepRule = rest.length > 1 && (r.rule.kind === 'different' || r.rule.kind === 'equal');
      const rule: Rule = keepRule ? r.rule : { kind: 'sum', target: sum };
      return {
        ...p,
        regions: [...p.regions.map((old) => (old === r ? { cells: rest, rule } : old)), solo],
      };
    }
  }
}
export function classify(puzzle: Puzzle, search: Search): Difficulty | undefined {
  if (search.exhausted || !search.solutions.length) return;
  const n = puzzle.tiles.length;
  const constrained = puzzle.regions.filter((r) => r.rule.kind !== 'free');
  const kinds = new Set(constrained.map((r) => r.rule.kind)).size;
  if (constrained.length < 3 || kinds < 2) return;
  const effort = search.nodes + 2 * search.guesses - 0.25 * search.forced;
  if (n === 6 && puzzle.width * puzzle.height === 12 && effort <= 95) return 'easy';
  if (n >= 7 && n <= 8 && puzzle.width * puzzle.height === 16 && effort >= 12 && effort <= 330)
    return 'medium';
  if (n >= 9 && puzzle.width * puzzle.height === 20 && effort >= 30 && effort <= 1100) return 'hard';
}
export function generate(date: string, difficulty: Difficulty, edition = 0) {
  const rng = random(['pips-v1', date, difficulty, edition].join('/'));
  let alternative: Puzzle | undefined;
  for (let attempt = 0; attempt < 240; attempt++) {
    const { puzzle: initial, values } = candidate(date, difficulty, edition, rng);
    let puzzle: Puzzle | undefined = initial;
    for (let pass = 0; puzzle && pass < 5; pass++) {
      const search = solve(puzzle, difficulty === 'hard' ? 1000 : difficulty === 'medium' ? 300 : 95);
      if (classify(puzzle, search) === difficulty) {
        if (search.solutions.length === 1) return puzzle;
        alternative ??= puzzle;
      }
      if (search.solutions.length !== 2) break;
      puzzle = refine(puzzle, values, search.solutions);
    }
    if (attempt >= 11 && alternative) return alternative;
  }
  throw new Error('No puzzle in band for ' + date + ' ' + difficulty);
}
