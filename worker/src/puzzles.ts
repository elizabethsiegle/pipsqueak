import { DurableObject } from 'cloudflare:workers';
import { generate } from '../../generator/src/generate';
import { addDays, difficulties, type Difficulty, type Puzzle } from '../../generator/src/rules';
import calendar from '../data/calendar.json';
import { sign, unpack, type Bindings } from './shared';
const archive = calendar as unknown as Record<string, Puzzle[]>;
export class PuzzleStore extends DurableObject<Bindings> {
  private sql = this.ctx.storage.sql;
  constructor(ctx: DurableObjectState, env: Bindings) {
    super(ctx, env);
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS puzzles(difficulty TEXT PRIMARY KEY, edition INTEGER NOT NULL, body TEXT NOT NULL)',
    );
  }
  getPuzzle(date: string, difficulty: Difficulty): Puzzle {
    const hit = this.sql
      .exec<{ body: string }>('SELECT body FROM puzzles WHERE difficulty=?', difficulty)
      .toArray()[0];
    if (hit) return JSON.parse(hit.body);
    const p = archive[date]?.find((p) => p.difficulty === difficulty) ?? generate(date, difficulty);
    this.sql.exec('INSERT INTO puzzles VALUES(?,?,?)', difficulty, 0, JSON.stringify(p));
    return p;
  }
  replace(date: string, difficulty: Difficulty) {
    const old = this.sql
      .exec<{ edition: number }>('SELECT edition FROM puzzles WHERE difficulty=?', difficulty)
      .toArray()[0];
    const edition = (old?.edition ?? 0) + 1,
      p = generate(date, difficulty, edition);
    this.sql.exec(
      'INSERT OR REPLACE INTO puzzles VALUES(?,?,?)',
      difficulty,
      edition,
      JSON.stringify(p),
    );
    return p;
  }
  private async secret() {
    let secret = this.ctx.storage.kv.get<string>('guest-key');
    if (!secret) {
      secret = crypto.randomUUID() + crypto.randomUUID();
      this.ctx.storage.kv.put('guest-key', secret);
    }
    return secret;
  }
  async guestStart(id: string, existing: string) {
    const secret = await this.secret();
    const old = await unpack<{ id: string; at: number }>(existing, secret);
    return old?.id === id ? existing : sign({ id, at: Date.now() }, secret);
  }
  async guestWall(id: string, token: string) {
    const data = await unpack<{ id: string; at: number }>(token, await this.secret());
    return data?.id === id ? Date.now() - data.at : -1;
  }
  // The queue coordinator advances one puzzle per alarm, including a cold-deploy backfill.
  async ensureHorizon(today: string) {
    const kv = this.ctx.storage.kv;
    const pending = kv.get<{ day: string; slot: number }>('cursor');
    if (!pending) kv.put('cursor', { day: today, slot: 0 });
    else if (pending.day < today) kv.put('cursor', { day: today, slot: 0 });
    kv.put('end', addDays(today, 60));
    if (!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + 1000);
  }
  async alarm() {
    const kv = this.ctx.storage.kv,
      cursor = kv.get<{ day: string; slot: number }>('cursor'),
      end = kv.get<string>('end');
    if (!cursor || !end || cursor.day > end) return;
    await this.env.PUZZLES.getByName(cursor.day).getPuzzle(cursor.day, difficulties[cursor.slot]);
    const next =
      cursor.slot === 2
        ? { day: addDays(cursor.day, 1), slot: 0 }
        : { day: cursor.day, slot: cursor.slot + 1 };
    kv.put('cursor', next);
    if (next.day <= end) await this.ctx.storage.setAlarm(Date.now() + 1000);
  }
}
