import { neighbors, regionState, type Move, type Puzzle } from './rules';

export interface Search {
  nodes: number;
  forced: number;
  guesses: number;
  exhausted: boolean;
  solutions: Move[][];
}
// Branch on the uncovered cell with the fewest legal tile orientations.
// Interchangeable copies and reversed doubles each have a single representation.
export function solve(puzzle: Puzzle, nodeLimit = 15000, solutionLimit = 2): Search {
  const result: Search = { nodes: 0, forced: 0, guesses: 0, exhausted: false, solutions: [] };
  const owner = new Map(puzzle.regions.flatMap((r) => r.cells.map((c) => [c, r] as const)));
  const cells = [...owner.keys()];
  const adjacent = new Map(
    cells.map((c) => [c, neighbors(c, puzzle.width, puzzle.height).filter((n) => owner.has(n))]),
  );
  const values = new Map<number, number>();
  const used = new Set<number>();
  const path: Move[] = [];
  function options(cell: number) {
    const choices: Move[] = [];
    const seen = new Set<string>();
    for (let tile = 0; tile < puzzle.tiles.length; tile++) {
      if (used.has(tile)) continue;
      const [x, y] = puzzle.tiles[tile];
      const pair = [Math.min(x, y), Math.max(x, y)].join(',');
      if (seen.has(pair)) continue;
      seen.add(pair);
      for (const other of adjacent.get(cell)!) {
        if (values.has(other)) continue;
        for (const reverse of x === y ? [false] : [false, true]) {
          const a = reverse ? other : cell,
            b = reverse ? cell : other;
          values.set(a, x);
          values.set(b, y);
          if (
            regionState(owner.get(a)!, values) !== 'bad' &&
            regionState(owner.get(b)!, values) !== 'bad'
          )
            choices.push({ tile, a, b });
          values.delete(a);
          values.delete(b);
        }
      }
    }
    return choices;
  }
  function visit() {
    if (result.nodes >= nodeLimit) {
      result.exhausted = true;
      return;
    }
    result.nodes++;
    if (path.length === puzzle.tiles.length) {
      result.solutions.push([...path]);
      return;
    }
    let best: Move[] | undefined;
    for (const c of cells) {
      if (values.has(c)) continue;
      const choices = options(c);
      if (!choices.length) return;
      if (!best || choices.length < best.length) best = choices;
    }
    if (!best) return;
    if (best.length === 1) result.forced++;
    else result.guesses++;
    for (const m of best) {
      const [x, y] = puzzle.tiles[m.tile];
      used.add(m.tile);
      values.set(m.a, x);
      values.set(m.b, y);
      path.push(m);
      visit();
      path.pop();
      used.delete(m.tile);
      values.delete(m.a);
      values.delete(m.b);
      if (result.exhausted || result.solutions.length >= solutionLimit) break;
    }
  }
  visit();
  return result;
}
