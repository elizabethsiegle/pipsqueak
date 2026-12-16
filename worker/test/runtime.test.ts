import { env } from 'cloudflare:workers';
import { runInDurableObject } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import worker from '../src/index';
import { plausible, sign, type Session } from '../src/shared';
import { addDays, dayAt, type Puzzle } from '../../generator/src/rules';
import { solve } from '../../generator/src/solver';

const day = dayAt(Date.now()),
  level = 'easy';
const person: Session = {
  id: 'u1',
  name: 'Rae',
  avatar: null,
  context: 'guild/test',
  instance: 'room1',
  channel: 'c1',
  exp: Date.now() + 60000,
};
describe('Workers runtime', () => {
  it('stores replacement editions in the date’s SQLite object and isolates dates', async () => {
    const date = addDays(day, 2),
      next = addDays(day, 3),
      shard = env.PUZZLES.getByName(date);
    const original = await shard.getPuzzle(date, 'easy');
    const replacement = await shard.replace(date, 'easy');
    expect(original.id).not.toBe(replacement.id);
    expect((await env.PUZZLES.getByName(date).getPuzzle(date, 'easy')).id).toBe(replacement.id);
    expect((await env.PUZZLES.getByName(next).getPuzzle(next, 'easy')).id).toBe(next + '/easy/0');
    await runInDurableObject(shard, (_instance, state) => {
      expect(state.storage.sql.exec('SELECT edition FROM puzzles').one().edition).toBe(1);
    });
  });
  it('serves public boards, protects admin mutation and validates guest moves and timing', async () => {
    const get = (path: string, body?: unknown) =>
      worker.fetch(
        new Request(
          'https://test' + path,
          body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) },
        ),
        env,
      );
    expect((await get('/api/admin/' + addDays(day, 1) + '/easy')).status).toBe(403);
    const { puzzles } = await (await get('/.proxy/api/daily')).json<{ puzzles: Puzzle[] }>();
    const p = puzzles[0],
      moves = solve(p).solutions[0];
    expect(Object.keys(p).sort()).toEqual([
      'date',
      'difficulty',
      'height',
      'id',
      'regions',
      'tiles',
      'width',
    ]);
    const { startToken } = await (
      await get('/api/clock', { id: p.id, active: true })
    ).json<{ startToken: string }>();
    const submit = (data: Record<string, unknown>) =>
      get('/api/solve', { id: p.id, startToken, moves, elapsed: 750, undos: 0, ...data });
    expect((await submit({ moves: [] })).status).toBe(422);
    expect((await submit({ elapsed: 999999 })).status).toBe(422);
    await new Promise((resolve) => setTimeout(resolve, 800));
    expect((await submit({})).status).toBe(200);
    expect((await submit({ startToken: 'unknown' })).status).toBe(422);
  });
  it('ranks verified finishes by time and undo count, handling retries once', async () => {
    const guild = env.GUILDS.getByName('guild/score-test'),
      id = day + '/easy/0';
    expect(await guild.finish(person, id, day, level, 800, 0, 6)).toBeNull();
    for (const [n, ms, undos] of [
      ['a', 8000, 2],
      ['b', 8000, 0],
      ['c', 6000, 4],
      ['d', 8000, 0],
      ['e', 8001, 0],
    ] as const) {
      await runInDurableObject(guild, (_o, state) => {
        state.storage.sql.exec(
          'INSERT INTO attempts VALUES(?,?,?,?,?,?)',
          n,
          id,
          Date.now() - ms,
          Date.now(),
          ms,
          '',
        );
      });
      const result = await guild.finish({ ...person, id: n, name: n }, id, day, level, ms, undos, 6);
      expect(result?.stats.solves).toBe(1);
      expect(await guild.finish({ ...person, id: n }, id, day, level, ms, 0, 6)).toEqual(result);
      // Store exact ties, independent of milliseconds spent in the test RPC.
      await runInDurableObject(guild, (_o, s) => {
        s.storage.sql.exec('UPDATE results SET elapsed=? WHERE user=?', ms, n);
      });
    }
    expect((await guild.daily(day, level)).map((r) => [r.name, r.rank, r.tieCount])).toEqual([
      ['c', 1, 1],
      ['b', 2, 2],
      ['d', 2, 2],
      ['a', 4, 1],
      ['e', 5, 1],
    ]);
    expect(await env.GUILDS.getByName('guild/other').daily(day, level)).toEqual([]);
    expect(plausible(0, 6000, 6)).toBe(false);
  });
  it('sends whitelisted room progress, enforces room host and one-use upgrade tickets', async () => {
    const room = env.ROOMS.getByName('isolated-ws'),
      ticket = await room.ticket(person);
    const open = (t: string) =>
      room.fetch(new Request('https://room/?ticket=' + t, { headers: { Upgrade: 'websocket' } }));
    const res = await open(ticket);
    expect(res.status).toBe(101);
    expect((await open(ticket)).status).toBe(403);
    const socket = res.webSocket!;
    socket.accept();
    const next = () =>
      new Promise<any>((resolve) =>
        socket.addEventListener('message', (e) => resolve(JSON.parse(String(e.data))), { once: true }),
      );
    await next();
    const update = next();
    socket.send(
      JSON.stringify({
        type: 'progress',
        percent: 35,
        elapsed: 3000,
        difficulty: 'easy',
        solved: true,
        moves: [1, 2],
      }),
    );
    const { players } = await update;
    expect(players[0]).toEqual({
      id: 'u1',
      name: 'Rae',
      avatar: null,
      percent: 35,
      elapsed: 3000,
      difficulty: 'easy',
      solved: false,
    });
    const other = await open(await room.ticket({ ...person, id: 'u2' })),
      guest = other.webSocket!;
    guest.accept();
    await new Promise((resolve) => guest.addEventListener('message', resolve, { once: true }));
    const denied = new Promise<any>((resolve) =>
      guest.addEventListener('message', (e) => resolve(JSON.parse(String(e.data))), { once: true }),
    );
    guest.send(JSON.stringify({ type: 'race.start', difficulty: 'easy' }));
    expect((await denied).type).toBe('error');
    const countdown = next();
    socket.send(JSON.stringify({ type: 'race.start', difficulty: 'hard' }));
    expect((await countdown).race.difficulty).toBe('hard');
    socket.close();
    guest.close();
  });
  it('derives the guild from the signed session', async () => {
    const secret = 'test-only',
      token = await sign(person, secret);
    const req = new Request('https://test/api/leaderboard?difficulty=easy&guild=another', {
      headers: { Authorization: 'Bearer ' + token },
    });
    expect((await worker.fetch(req, { ...env, DISCORD_CLIENT_SECRET: secret })).status).toBe(200);
    expect((await worker.fetch(req, { ...env, DISCORD_CLIENT_SECRET: 'different' })).status).toBe(401);
  });
});
