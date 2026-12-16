export const difficulties = ['easy', 'medium', 'hard'] as const;
export type Difficulty = (typeof difficulties)[number];
export type Rule =
  | { kind: 'sum' | 'lt' | 'gt'; target: number }
  | { kind: 'equal' | 'different' | 'free' };
export interface Region {
  cells: number[];
  rule: Rule;
}
export interface Puzzle {
  id: string;
  date: string;
  difficulty: Difficulty;
  width: number;
  height: number;
  regions: Region[];
  tiles: [number, number][];
}
export interface Move {
  tile: number;
  a: number;
  b: number;
}
export const neighbors = (cell: number, width: number, height: number) =>
  [
    cell % width > 0 ? cell - 1 : -1,
    cell % width < width - 1 ? cell + 1 : -1,
    cell - width,
    cell + width,
  ].filter((n) => n >= 0 && n < width * height);

export function regionState(
  region: Region,
  values: ReadonlyMap<number, number>,
): 'open' | 'good' | 'bad' {
  const pips = region.cells.flatMap((c) => (values.has(c) ? [values.get(c)!] : []));
  const left = region.cells.length - pips.length;
  const total = pips.reduce((a, b) => a + b, 0);
  const rule = region.rule;
  let impossible = false;
  switch (rule.kind) {
    case 'sum':
      impossible = total > rule.target || total + 6 * left < rule.target;
      break;
    case 'lt':
      impossible = total >= rule.target;
      break;
    case 'gt':
      impossible = total + 6 * left <= rule.target;
      break;
    case 'equal':
      impossible = new Set(pips).size > 1;
      break;
    case 'different':
      impossible = new Set(pips).size < pips.length || region.cells.length > 7;
      break;
  }
  return impossible ? 'bad' : left ? 'open' : 'good';
}

export function pipMap(puzzle: Puzzle, moves: Move[]) {
  const values = new Map<number, number>();
  for (const move of moves) {
    const [a, b] = puzzle.tiles[move.tile];
    values.set(move.a, a);
    values.set(move.b, b);
  }
  return values;
}

// Validate the submitted geometry before interpreting any pip values.
export function fits(puzzle: Puzzle, moves: Move[], move: Move): boolean {
  const cells = puzzle.regions.flatMap((r) => r.cells);
  return (
    Number.isInteger(move.tile) &&
    move.tile >= 0 &&
    move.tile < puzzle.tiles.length &&
    cells.includes(move.a) &&
    cells.includes(move.b) &&
    neighbors(move.a, puzzle.width, puzzle.height).includes(move.b) &&
    moves.every(
      (m) =>
        m.tile === move.tile || (m.a !== move.a && m.a !== move.b && m.b !== move.a && m.b !== move.b),
    )
  );
}
export function validSolution(puzzle: Puzzle, input: unknown): input is Move[] {
  if (!Array.isArray(input) || input.length !== puzzle.tiles.length) return false;
  const moves: Move[] = [];
  const used = new Set<number>();
  for (const move of input) {
    if (!move || used.has(move.tile) || !fits(puzzle, moves, move)) return false;
    moves.push(move);
    used.add(move.tile);
  }
  const values = pipMap(puzzle, moves);
  return puzzle.regions.every((r) => regionState(r, values) === 'good');
}
export function clue(rule: Rule): string {
  switch (rule.kind) {
    case 'sum':
      return String(rule.target);
    case 'lt':
      return '<' + rule.target;
    case 'gt':
      return '>' + rule.target;
    case 'equal':
      return '=';
    case 'different':
      return '≠';
    case 'free':
      return '✦';
  }
}
export function describe(rule: Rule) {
  switch (rule.kind) {
    case 'sum':
      return 'Total of ' + rule.target;
    case 'lt':
      return 'Total below ' + rule.target;
    case 'gt':
      return 'Total above ' + rule.target;
    case 'equal':
      return 'All pips equal';
    case 'different':
      return 'All pips different';
    case 'free':
      return 'Any pips';
  }
}
const calendars = new Map<string, Intl.DateTimeFormat>();
export function dayAt(time: number, zone = 'America/Los_Angeles') {
  let calendar = calendars.get(zone);
  if (!calendar) {
    calendar = new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    calendars.set(zone, calendar);
  }
  return calendar.format(time);
}
// Find the first instant with the next local calendar date, including 23/25-hour days.
export function nextMidnight(time: number, zone: string) {
  const today = dayAt(time, zone);
  let low = Math.floor(time / 1000),
    high = low + 36 * 3600;
  while (high - low > 1) {
    const mid = Math.floor((high + low) / 2);
    if (dayAt(mid * 1000, zone) === today) low = mid;
    else high = mid;
  }
  return high * 1000;
}
export function addDays(day: string, delta: number) {
  return new Date(Date.parse(day + 'T12:00:00Z') + delta * 86_400_000).toISOString().slice(0, 10);
}
export function summarize(days: { date: string; elapsed: number }[], today: string) {
  const dates = new Set(days.map((row) => row.date));
  let day = dates.has(today) ? today : addDays(today, -1);
  let streak = 0;
  while (dates.has(day)) {
    streak++;
    day = addDays(day, -1);
  }
  const times = days.map((row) => row.elapsed);
  return {
    streak,
    solves: times.length,
    average: times.length ? Math.round(times.reduce((a, b) => a + b) / times.length) : 0,
  };
}
