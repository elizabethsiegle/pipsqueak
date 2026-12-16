import type { Move } from '../../generator/src/rules';
export interface Game {
  moves: Move[][];
  index: number;
  undos: number;
  elapsed: number;
  started: boolean;
  completed: boolean;
  startToken?: string;
}
export const fresh = (): Game => ({
  moves: [[]],
  index: 0,
  undos: 0,
  elapsed: 0,
  started: false,
  completed: false,
});
export function read<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback;
  } catch {
    return fallback;
  }
}
export function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* Private browsing permits playing without persistence. */
  }
}
export { formatTime } from '../../generator/src/time';
export const titleCase = (s: string) => s[0].toUpperCase() + s.slice(1);
export function record(game: Game, moves: Move[]): Game {
  const history = game.moves.slice(0, game.index + 1);
  history.push(moves);
  return {
    ...game,
    moves: history.slice(-120),
    index: Math.min(history.length - 1, 119),
    started: true,
  };
}
