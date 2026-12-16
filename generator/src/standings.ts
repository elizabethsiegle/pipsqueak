import type { Difficulty } from './rules';

export type DailyResult = {
  date: string;
  difficulty: Difficulty;
  name: string;
  elapsed: number;
  undos: number;
};

export type DailyStanding = DailyResult & { rank: number; tieCount: number };

export function formatDailyStanding(row: DailyStanding) {
  const minutes = String(Math.floor(row.elapsed / 60000)).padStart(2, '0');
  const seconds = String(Math.floor(row.elapsed / 1000) % 60).padStart(2, '0');
  const milliseconds = String(row.elapsed % 1000).padStart(3, '0');
  return {
    place: (row.tieCount > 1 ? 'Tied #' : '#') + row.rank,
    time: `${minutes}:${seconds}.${milliseconds}`,
    undos: row.undos + (row.undos === 1 ? ' undo' : ' undos'),
  };
}
