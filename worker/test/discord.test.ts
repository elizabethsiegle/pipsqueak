import { env } from 'cloudflare:workers';
import { runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { afterEach, expect, it, vi } from 'vitest';
import worker from '../src/index';
import { exchange, interaction, postResult } from '../src/discord';
import { unpack, type Session } from '../src/shared';
import { addDays, dayAt } from '../../generator/src/rules';

afterEach(() => vi.unstubAllGlobals());
it('shares a verified finish once per channel and retries a lost Discord reply safely', async () => {
  const date = dayAt(Date.now()),
    puzzle = date + '/easy/0';
  const user: Session = {
    id: 'user',
    name: 'Rae',
    avatar: null,
    context: 'guild/share-test',
    channel: 'first',
    instance: 'room',
    exp: Date.now() + 60000,
  };
  const guild = env.GUILDS.getByName(user.context);
  const post = (channel = user.channel) => postResult({ ...user, channel }, date, 'easy', puzzle, env);
  await expect(post()).rejects.toThrow('Solve the board');
  await guild.clock(user.id, puzzle, true, { id: 'race', at: Date.now() - 2000 });
  expect(await guild.finish(user, puzzle, date, 'easy', 2000, 0, 6)).toBeTruthy();

  const delivered = new Set<string>();
  let loseReply = true;
  const send = vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    expect(body.enforce_nonce).toBe(true);
    expect(body.nonce).toMatch(/^[0-9a-f]{25}$/);
    delivered.add(body.nonce);
    if (loseReply) {
      loseReply = false;
      throw new Error('Reply lost');
    }
    return Response.json({ id: 'message' });
  });
  vi.stubGlobal('fetch', send);
  await expect(post()).rejects.toThrow('Reply lost');
  await Promise.all([post(), post()]);
  expect(delivered.size).toBe(1);
  const attempts = send.mock.calls.length;
  expect(await (await post()).json()).toEqual({ posted: true });
  expect(send).toHaveBeenCalledTimes(attempts);
  await post('second');
  expect(delivered.size).toBe(2);
});
it('exchanges a Discord code and verifies membership and scoreboard context against Discord', async () => {
  const bindings = {
    ...env,
    DISCORD_CLIENT_ID: 'app',
    DISCORD_CLIENT_SECRET: 'secret',
    DISCORD_BOT_TOKEN: 'bot',
  };
  let members = ['user'];
  vi.stubGlobal('fetch', async (input: RequestInfo, options: RequestInit = {}) => {
    const url = String(input),
      headers = new Headers(options.headers);
    if (url.endsWith('/oauth2/token')) {
      expect((options.body as URLSearchParams).get('code')).toBe('sample-code');
      return Response.json({ access_token: 'sample-access', expires_in: 3600 });
    }
    if (url.endsWith('/users/@me')) {
      expect(headers.get('Authorization')).toBe('Bearer sample-access');
      return Response.json({ id: 'user', username: 'Rae', avatar: null });
    }
    expect(headers.get('Authorization')).toBe('Bot bot');
    if (url.endsWith('/guilds/42')) return Response.json({ name: 'Domino Club' });
    return Response.json({
      instance_id: 'room',
      users: members,
      location: { guild_id: '42', channel_id: '24' },
    });
  });
  const input = { code: 'sample-code', instanceId: 'room', guildId: 'untrusted' };
  const result = await (await exchange(input, bindings)).json<{ session: string; guildName: string }>();
  const s = await unpack<Session>(result.session, 'secret');
  expect(s).toMatchObject({
    id: 'user',
    name: 'Rae',
    instance: 'room',
    context: 'guild/42',
    channel: '24',
  });
  expect(result.guildName).toBe('Domino Club');
  members = [];
  await expect(exchange(input, bindings)).rejects.toThrow('Join the activity');
});

it('verifies signed interactions for ping, leaderboard, and the Launch button', async () => {
  const keys = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair;
  const hex = (data: ArrayBuffer) =>
    Array.from(new Uint8Array(data), (n) => n.toString(16).padStart(2, '0')).join('');
  const bindings = {
    ...env,
    DISCORD_PUBLIC_KEY: hex((await crypto.subtle.exportKey('raw', keys.publicKey)) as ArrayBuffer),
    DISCORD_CLIENT_ID: 'app',
  };
  const call = async (message: unknown) => {
    const body = JSON.stringify(message),
      timestamp = String(Math.floor(Date.now() / 1000));
    const signature = await crypto.subtle.sign(
      'Ed25519',
      keys.privateKey,
      new TextEncoder().encode(timestamp + body),
    );
    return interaction(
      new Request('https://test/api/interactions', {
        method: 'POST',
        body,
        headers: { 'x-signature-timestamp': timestamp, 'x-signature-ed25519': hex(signature) },
      }),
      bindings,
    );
  };
  expect(await (await call({ type: 1 })).json()).toEqual({ type: 1 });
  const date = dayAt(Date.now(), env.PUZZLE_TIME_ZONE);
  await runInDurableObject(env.GUILDS.getByName('guild/g'), (_guild, state) => {
    for (const [name, elapsed, undos] of [
      ['A', 61001, 0],
      ['B', 61001, 0],
      ['C', 61001, 1],
      ['D', 61002, 0],
    ] as const) {
      state.storage.sql.exec(
        'INSERT INTO results VALUES (?, ?, ?, ?, ?, ?)',
        name, date, 'easy', name, elapsed, undos,
      );
    }
  });
  const res = await (
    await call({ type: 2, guild_id: 'g', channel_id: 'c', data: { name: 'pipsqueak' } })
  ).json<{
    type: number;
    data: { content: string; components: { components: { custom_id: string }[] }[] };
  }>();
  expect(res.data.content.split('\n').slice(1)).toEqual([
    'Tied #1 A · 01:01.001 · 0 undos',
    'Tied #1 B · 01:01.001 · 0 undos',
    '#3 C · 01:01.001 · 1 undo',
    '#4 D · 01:01.002 · 0 undos',
  ]);
  expect(res.data.components[0].components[0].custom_id).toBe('pips-launch');
  expect(await (await call({ type: 3, data: { custom_id: 'pips-launch' } })).json()).toEqual({
    type: 12,
  });
  await expect(
    interaction(new Request('https://test', { method: 'POST', body: '{}' }), bindings),
  ).rejects.toThrow('Invalid signature');
});

it('previews and replaces only future editions with the admin credential', async () => {
  const day = dayAt(Date.now()),
    bindings = { ...env, ADMIN_SECRET: 'admin-fixture' };
  const call = (day: string, method: string) =>
    worker.fetch(
      new Request('https://test/api/admin/' + day + '/hard', {
        method,
        headers: { Authorization: 'Bearer admin-fixture' },
      }),
      bindings,
    );
  expect((await call(day, 'PUT')).status).toBe(400);
  const day2 = addDays(day, 7),
    old = await (await call(day2, 'GET')).json<{ id: string }>();
  const fresh = await (await call(day2, 'PUT')).json<{ id: string }>();
  expect(fresh.id).not.toBe(old.id);
  expect(await (await call(day2, 'GET')).json()).toEqual(fresh);
});

it('resumes calendar top-up one date/difficulty at a time', async () => {
  const day = dayAt(Date.now()),
    queue = env.PUZZLES.getByName('test-queue');
  await queue.ensureHorizon(day);
  expect(await runDurableObjectAlarm(queue)).toBe(true);
  await runInDurableObject(queue, (_q, state) => {
    expect(state.storage.kv.get('cursor')).toEqual({ day, slot: 1 });
    expect(state.storage.kv.get('end')).toBe(addDays(day, 60));
  });
});

it('anchors a race to the room deadline, keeps daily best and counts a race replay once', async () => {
  const day = dayAt(Date.now()),
    guild = env.GUILDS.getByName('race-clock-test'),
    id = day + '/easy/0';
  const user = { id: 'player', name: 'Jae', avatar: null };
  await guild.clock(user.id, id, true, { id: 'race1', at: Date.now() + 5000 });
  expect(await guild.finish(user, id, day, 'easy', 800, 0, 6)).toBeNull();
  await guild.clock(user.id, id, true, { id: 'race2', at: Date.now() - 2500 });
  const first = await guild.finish(user, id, day, 'easy', 2500, 3, 6);
  expect(first?.elapsed).toBeGreaterThanOrEqual(2500);
  await guild.clock(user.id, id, true, { id: 'race3', at: Date.now() - 1000 });
  const second = await guild.finish(user, id, day, 'easy', 1000, 2, 6);
  expect(second!.elapsed).toBeLessThan(first!.elapsed);
  expect(await guild.finish(user, id, day, 'easy', 1000, 2, 6)).toEqual(second);
  expect(await guild.allTime('easy', day)).toEqual([
    { name: 'Jae', solves: 1, average: second!.elapsed, streak: 1 },
  ]);
});
