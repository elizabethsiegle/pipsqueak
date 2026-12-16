import type { Difficulty } from './rules';
import { formatTime } from './time';

export type DailyResult = {
  date: string;
  difficulty: Difficulty;
  name: string;
  elapsed: number;
  undos: number;
};

export type DailyStanding = DailyResult & { rank: number; tieCount: number };

export function formatDailyStanding(row: DailyStanding) {
  const milliseconds = String(row.elapsed % 1000).padStart(3, '0');
  return {
    place: (row.tieCount > 1 ? 'Tied #' : '#') + row.rank,
    time: formatTime(row.elapsed) + '.' + milliseconds,
    undos: row.undos + (row.undos === 1 ? ' undo' : ' undos'),
  };
}
