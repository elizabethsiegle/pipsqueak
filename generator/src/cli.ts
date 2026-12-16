import { writeFile } from 'node:fs/promises';
import { generate } from './generate';
import { addDays, difficulties, dayAt, type Puzzle } from './rules';
const start = process.argv[2] ?? dayAt(Date.now(), process.env.PUZZLE_TIME_ZONE);
const count = Number(process.argv[3] ?? 61);
if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !Number.isInteger(count) || count < 1)
  throw new Error('Usage: npm run generate -- YYYY-MM-DD DAYS [output.json]');
const days: Record<string, Puzzle[]> = {};
for (let i = 0; i < count; i++) {
  const date = addDays(start, i);
  days[date] = difficulties.map((d) => generate(date, d));
}
await writeFile(process.argv[4] ?? 'worker/data/calendar.json', JSON.stringify(days, null, 0) + '\n');
console.log('Wrote ' + count * 3 + ' puzzles from ' + start + ' through ' + addDays(start, count - 1));
