import type { Difficulty } from './rules';

export const formatTime = (ms: number) =>
  Math.floor(ms / 60000)
    .toString()
    .padStart(2, '0') +
  ':' +
  (Math.floor(ms / 1000) % 60).toString().padStart(2, '0');
export const titleCase = (s: string) => s[0].toUpperCase() + s.slice(1);

const squares: Record<Difficulty, string> = { easy: '🟩', medium: '🟨🟨', hard: '🟪🟪🟪' };

export function shareText(day: string, difficulty: Difficulty, elapsed: number, streak?: number) {
  const lines = [
    'Pipsqueak · ' + day,
    squares[difficulty] + ' ' + titleCase(difficulty) + ' · ' + formatTime(elapsed),
  ];
  if (streak !== undefined) lines.push('🔥 ' + streak + ' day streak');
  return lines.join('\n');
}
