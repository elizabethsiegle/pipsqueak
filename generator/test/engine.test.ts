import { describe, expect, it } from 'vitest';
import {
  addDays,
  dayAt,
  difficulties,
  regionState,
  summarize,
  validSolution,
  type Puzzle,
  type Rule,
} from '../src/rules';
import { solve } from '../src/solver';
import { classify, generate } from '../src/generate';
import calendar from '../../worker/data/calendar.json';

const line: Puzzle = {
  id: 'test',
  date: '2026-12-15',
  difficulty: 'easy',
  width: 2,
  height: 1,
  tiles: [[1, 2]],
  regions: [{ cells: [0, 1], rule: { kind: 'sum', target: 3 } }],
};
describe('constraint engine', () => {
  it.each<[Rule, number[], string]>([
    [{ kind: 'sum', target: 9 }, [1], 'bad'],
    [{ kind: 'sum', target: 9 }, [3], 'open'],
    [{ kind: 'sum', target: 9 }, [3, 6], 'good'],
    [{ kind: 'lt', target: 3 }, [3], 'bad'],
    [{ kind: 'gt', target: 6 }, [0], 'bad'],
    [{ kind: 'gt', target: 6 }, [1, 6], 'good'],
    [{ kind: 'equal' }, [0, 1], 'bad'],
    [{ kind: 'different' }, [0, 0], 'bad'],
    [{ kind: 'free' }, [0, 0], 'good'],
  ])('evaluates %j with %j', (rule, values, expected) => {
    expect(regionState({ cells: [0, 1], rule }, new Map(values.map((v, i) => [i, v])))).toBe(expected);
  });
  it('accepts both valid answers independently of an answer key', () => {
    const result = solve(line);
    expect(result.solutions).toHaveLength(2);
    for (const answer of result.solutions) expect(validSolution(line, answer)).toBe(true);
  });
  it('rejects malformed, overlapping, wrapping, skipped and out-of-board submissions', () => {
    const p: Puzzle = {
      ...line,
      width: 2,
      height: 2,
      regions: [{ cells: [0, 1, 2, 3], rule: { kind: 'free' } }],
      tiles: [
        [0, 1],
        [2, 3],
      ],
    };
    const first = { tile: 0, a: 0, b: 1 };
    for (const input of [
      null,
      [],
      [null, first],
      [first, { tile: 1, a: 1, b: 3 }],
      [first, { tile: 0, a: 2, b: 3 }],
      [
        { tile: 0, a: 1, b: 2 },
        { tile: 1, a: 0, b: 3 },
      ],
      [first, { tile: 1, a: 2, b: 5 }],
      [first, { tile: '1', a: 2, b: 3 }],
    ])
      expect(validSolution(p, input)).toBe(false);
    expect(
      validSolution({ ...line, width: 3, regions: [{ cells: [0, 2], rule: { kind: 'free' } }] }, [
        { tile: 0, a: 0, b: 1 },
      ]),
    ).toBe(false);
  });
  it('distinguishes impossible, unique, and capped searches; deduplicates doubles', () => {
    expect(
      solve({ ...line, regions: [{ cells: [0, 1], rule: { kind: 'equal' } }] }).solutions,
    ).toHaveLength(0);
    const only = {
      ...line,
      tiles: [[1, 1]] as [number, number][],
      regions: [{ cells: [0, 1], rule: { kind: 'equal' } as Rule }],
    };
    expect(solve(only).solutions).toHaveLength(1);
    expect(solve(line, 1).exhausted).toBe(true);
  });
});
describe('daily generator', () => {
  it.each(difficulties)('reproduces a solvable %s edition inside its search band', (level) => {
    const p = generate('2026-12-20', level);
    expect(p).toEqual(generate('2026-12-20', level));
    const search = solve(p);
    expect(classify(p, search)).toBe(level);
    expect(search.solutions.every((m) => validSolution(p, m))).toBe(true);
    expect(classify(p, { ...search, nodes: 99999 })).toBeUndefined();
    expect(classify(p, { ...search, exhausted: true })).toBeUndefined();
  });
  it('contains 60 or more consecutive, fully playable dates', () => {
    const entries = Object.entries(calendar) as unknown as [string, Puzzle[]][];
    expect(entries.length).toBeGreaterThanOrEqual(60);
    for (const [i, [day, puzzles]] of entries.entries()) {
      expect(day).toBe(addDays(entries[0][0], i));
      expect(puzzles.map((p) => p.difficulty)).toEqual(difficulties);
      for (const p of puzzles) {
        const search = solve(p);
        expect(classify(p, search)).toBe(p.difficulty);
        expect(validSolution(p, search.solutions[0])).toBe(true);
      }
    }
  }, 30000);
  it('uses calendar dates at DST boundaries and preserves a streak until the day ends', () => {
    expect(dayAt(Date.parse('2026-03-08T07:59:59Z'))).toBe('2026-03-07');
    expect(dayAt(Date.parse('2026-03-08T08:00:00Z'))).toBe('2026-03-08');
    expect(dayAt(Date.parse('2026-12-16T01:00:00Z'), 'UTC')).toBe('2026-12-16');
    expect(
      summarize(
        [
          { date: '2026-03-07', elapsed: 4000 },
          { date: '2026-03-08', elapsed: 6000 },
        ],
        '2026-03-09',
      ),
    ).toEqual({ solves: 2, average: 5000, streak: 2 });
  });
});
