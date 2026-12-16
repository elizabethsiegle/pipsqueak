import { DurableObject } from 'cloudflare:workers';
import { addDays, summarize, type Difficulty } from '../../generator/src/rules';
import type { DailyResult, DailyStanding } from '../../generator/src/standings';
import { plausible, type Bindings, type Person } from './shared';
const lease = 35000;
type Attempt = { start: number; active: number; total: number; race: string };
export class GuildLeaderboard extends DurableObject<Bindings> {
  private sql = this.ctx.storage.sql;
  constructor(ctx: DurableObjectState, env: Bindings) {
    super(ctx, env);
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS attempts(user TEXT,puzzle TEXT,start INTEGER,active INTEGER,total INTEGER,race TEXT,PRIMARY KEY(user,puzzle))',
    );
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS results(user TEXT,date TEXT,difficulty TEXT,name TEXT,elapsed INTEGER,undos INTEGER,PRIMARY KEY(user,date,difficulty))',
    );
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS finishes(user TEXT,puzzle TEXT,race TEXT,elapsed INTEGER,PRIMARY KEY(user,puzzle))',
    );
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS shares(user TEXT,puzzle TEXT,channel TEXT,elapsed INTEGER,nonce TEXT UNIQUE,posted INTEGER DEFAULT 0,PRIMARY KEY(user,puzzle,channel,elapsed))',
    );
    this.sql.exec('CREATE INDEX IF NOT EXISTS standings ON results(date,difficulty,elapsed,undos)');
  }
  private attempt(user: string, id: string) {
    return this.sql
      .exec<Attempt>('SELECT start,active,total,race FROM attempts WHERE user=? AND puzzle=?', user, id)
      .toArray()[0];
  }
  clock(user: string, id: string, active: boolean, race?: { id: string; at: number }) {
    const now = Date.now(),
      old = this.attempt(user, id);
    let a: Attempt = old ?? { start: now, active: 0, total: 0, race: '' };
    if (race && race.id !== a.race) a = { start: race.at, active: race.at, total: 0, race: race.id };
    const finished = this.sql
      .exec<{
        elapsed: number;
      }>('SELECT elapsed FROM finishes WHERE user=? AND puzzle=? AND race=?', user, id, a.race)
      .toArray()[0];
    if (finished) return finished.elapsed;
    const total = a.total + (a.active ? Math.max(0, Math.min(lease, now - a.active)) : 0);
    const resumed = active ? Math.max(now, a.start) : 0;
    this.sql.exec(
      'INSERT OR REPLACE INTO attempts VALUES(?,?,?,?,?,?)',
      user,
      id,
      a.start,
      resumed,
      total,
      a.race,
    );
    return total;
  }
  finish(
    person: Person,
    id: string,
    date: string,
    difficulty: Difficulty,
    elapsed: number,
    undos: number,
    count: number,
  ) {
    const a = this.attempt(person.id, id),
      now = Date.now();
    const finished = this.sql
      .exec<{
        elapsed: number;
      }>(
        'SELECT elapsed FROM finishes WHERE user=? AND puzzle=? AND race=?',
        person.id,
        id,
        a?.race ?? '',
      )
      .toArray()[0];
    if (finished) return { elapsed: finished.elapsed, stats: this.stats(person.id, difficulty, date) };
    if (!a || !a.active || now < a.start || !plausible(elapsed, now - a.start, count)) return null;
    const measured = a.total + Math.min(lease, Math.max(0, now - a.active));
    if (measured < count * 100 || Math.abs(measured - elapsed) > Math.max(4000, measured * 0.08))
      return null;
    this.sql.exec(
      `INSERT INTO results VALUES(?,?,?,?,?,?) ON CONFLICT(user,date,difficulty) DO UPDATE
      SET elapsed=excluded.elapsed,undos=excluded.undos,name=excluded.name
      WHERE excluded.elapsed<results.elapsed OR (excluded.elapsed=results.elapsed AND excluded.undos<results.undos)`,
      person.id,
      date,
      difficulty,
      person.name,
      measured,
      undos,
    );
    this.sql.exec('INSERT OR REPLACE INTO finishes VALUES(?,?,?,?)', person.id, id, a.race, measured);
    this.sql.exec(
      'UPDATE attempts SET total=?,active=0 WHERE user=? AND puzzle=?',
      measured,
      person.id,
      id,
    );
    return { elapsed: measured, stats: this.stats(person.id, difficulty, date) };
  }
  prepareShare(user: string, puzzle: string, channel: string) {
    const finish = this.sql
      .exec<{ elapsed: number }>('SELECT elapsed FROM finishes WHERE user=? AND puzzle=?', user, puzzle)
      .toArray()[0];
    if (!finish) return null;
    // Persist the nonce before contacting Discord so overlapping requests and retries reuse it.
    this.sql.exec(
      'INSERT INTO shares(user,puzzle,channel,elapsed,nonce) VALUES(?,?,?,?,?) ON CONFLICT(user,puzzle,channel,elapsed) DO NOTHING',
      user,
      puzzle,
      channel,
      finish.elapsed,
      crypto.randomUUID().replaceAll('-', '').slice(0, 25),
    );
    return this.sql
      .exec<{ elapsed: number; nonce: string; posted: number }>(
        'SELECT elapsed,nonce,posted FROM shares WHERE user=? AND puzzle=? AND channel=? AND elapsed=?',
        user,
        puzzle,
        channel,
        finish.elapsed,
      )
      .one();
  }
  confirmShare(nonce: string) {
    this.sql.exec('UPDATE shares SET posted=1 WHERE nonce=?', nonce);
  }
  result(user: string, date: string, difficulty: Difficulty) {
    return (
      this.sql
        .exec<DailyResult>(
          'SELECT date,difficulty,name,elapsed,undos FROM results WHERE user=? AND date=? AND difficulty=?',
          user,
          date,
          difficulty,
        )
        .toArray()[0] ?? null
    );
  }
  daily(date: string, difficulty: Difficulty) {
    return this.sql
      .exec<DailyStanding>(
        `SELECT date, difficulty, name, elapsed, undos,
                RANK() OVER (ORDER BY elapsed, undos) AS rank,
                COUNT(*) OVER (PARTITION BY elapsed, undos) AS tieCount
           FROM results
          WHERE date = ? AND difficulty = ?
          ORDER BY elapsed, undos, user
          LIMIT 100`,
        date,
        difficulty,
      )
      .toArray();
  }
  allTime(difficulty: Difficulty, today: string) {
    return this.sql
      .exec<{ name: string; solves: number; average: number; streak: number }>(
        `
      WITH ordered AS (
        SELECT *, julianday(date)-row_number() OVER (PARTITION BY user ORDER BY date) AS run,
          first_value(name) OVER (PARTITION BY user ORDER BY date DESC) AS latest_name
        FROM results WHERE difficulty=?
      ), runs AS (
        SELECT user,latest_name,count(*) AS length,sum(elapsed) AS total,max(date) AS last_day
        FROM ordered GROUP BY user,run
      ) SELECT latest_name AS name,sum(length) AS solves,round(sum(total)*1.0/sum(length)) AS average,
        max(CASE WHEN last_day>=? THEN length ELSE 0 END) AS streak
        FROM runs GROUP BY user ORDER BY solves DESC,average,user LIMIT 100`,
        difficulty,
        addDays(today, -1),
      )
      .toArray();
  }
  stats(user: string, difficulty: Difficulty, today: string) {
    const rows = this.sql
      .exec<{
        date: string;
        elapsed: number;
      }>('SELECT date,elapsed FROM results WHERE user=? AND difficulty=?', user, difficulty)
      .toArray();
    return summarize(rows, today);
  }
}
