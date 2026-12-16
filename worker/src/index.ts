import {
  nextMidnight,
  dayAt,
  addDays,
  difficulties,
  validSolution,
  type Difficulty,
  type Puzzle,
} from '../../generator/src/rules';
import { check, HttpError, json, plausible, unpack, type Bindings, type Session } from './shared';
import { exchange, interaction, postResult } from './discord';
export { InstanceRoom } from './room';
export { GuildLeaderboard } from './leaderboard';
export { PuzzleStore } from './puzzles';

function isLevel(s: unknown): s is Difficulty {
  return difficulties.includes(s as Difficulty);
}
function validDate(s: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && addDays(s, 0) === s;
}
async function route(req: Request, env: Bindings): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/\.proxy(?=\/)/, '');
  if (path === '/admin/') return Response.redirect(new URL('/admin', url).href, 302);
  if (!path.startsWith('/api/')) {
    const activityEntry =
      path === '/' &&
      (url.pathname.startsWith('/.proxy/') ||
        url.searchParams.has('frame_id') ||
        url.hostname.endsWith('.discordsays.com'));
    url.pathname = path;
    const asset = await env.ASSETS.fetch(new Request(url, req));
    if (activityEntry && asset.headers.get('Content-Type')?.includes('text/html')) {
      return new HTMLRewriter()
        .on('head', {
          element(el) {
            el.prepend('<base href="/.proxy/">', { html: true });
          },
        })
        .transform(asset);
    }
    return asset;
  }
  const method = req.method;
  const day = dayAt(Date.now(), env.PUZZLE_TIME_ZONE),
    store = env.PUZZLES.getByName(day);
  if (path === '/api/interactions' && method === 'POST') return interaction(req, env);
  if (path === '/api/config' && method === 'GET')
    return json({ clientId: env.DISCORD_CLIENT_ID ?? null });
  if (path === '/api/daily' && method === 'GET') {
    const puzzles = [];
    for (const level of difficulties) puzzles.push(await store.getPuzzle(day, level));
    return json({ date: day, rolloverAt: nextMidnight(Date.now(), env.PUZZLE_TIME_ZONE), puzzles });
  }
  if (path === '/api/room' && method === 'GET') {
    const room = url.searchParams.get('instance');
    check(
      room && /^[\w-]{1,200}$/.test(room) && req.headers.get('Upgrade')?.toLowerCase() === 'websocket',
      400,
      'WebSocket upgrade required.',
    );
    return env.ROOMS.getByName(room).fetch(req);
  }
  const avatar = path.match(/^\/api\/avatar\/(\d{1,22})\/((?:a_)?[0-9a-f]{32})$/);
  if (avatar && method === 'GET') {
    const image = await fetch(
      'https://cdn.discordapp.com/avatars/' + avatar[1] + '/' + avatar[2] + '.png?size=64',
    );
    return new Response(image.body, {
      status: image.status,
      headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' },
    });
  }
  if (path.startsWith('/api/admin/')) {
    check(
      env.ADMIN_SECRET && req.headers.get('Authorization') === 'Bearer ' + env.ADMIN_SECRET,
      403,
      'Admin authentication required.',
    );
    const [, , , date, level] = path.split('/');
    check(validDate(date) && isLevel(level), 400, 'Use /api/admin/YYYY-MM-DD/difficulty.');
    check(date > day && date <= addDays(day, 365), 400, 'Select an upcoming date within one year.');
    const shard = env.PUZZLES.getByName(date);
    if (method === 'GET') return json(await shard.getPuzzle(date, level));
    if (method === 'PUT') return json(await shard.replace(date, level));
    throw new HttpError(405, 'Use GET or PUT.');
  }
  let body: Record<string, unknown> = {};
  if (method === 'POST') {
    const raw = await req.text();
    check(raw.length <= 16384, 413, 'Request too large.');
    try {
      body = JSON.parse(raw);
    } catch {
      throw new HttpError(400, 'Invalid JSON.');
    }
    check(body && typeof body === 'object' && !Array.isArray(body), 400, 'Expected a JSON object.');
  }
  if (path === '/api/token' && method === 'POST') return exchange(body, env);
  const auth = req.headers.get('Authorization');
  let user: Session | null = null;
  if (auth) {
    user = env.DISCORD_CLIENT_SECRET
      ? await unpack<Session>(auth.replace(/^Bearer /, ''), env.DISCORD_CLIENT_SECRET)
      : null;
    check(user && user.exp > Date.now(), 401, 'Session expired. Relaunch the activity.');
  }
  if (path === '/api/room-ticket' && method === 'POST') {
    check(user, 401, 'Discord sign-in required.');
    return json({
      ticket: await env.ROOMS.getByName(user.instance).ticket(user),
      instance: user.instance,
    });
  }
  if (path === '/api/leaderboard' && method === 'GET') {
    check(user, 401, 'Discord sign-in required.');
    const d = url.searchParams.get('difficulty');
    check(isLevel(d), 400, 'Unknown difficulty.');
    const guild = env.GUILDS.getByName(user.context);
    const [daily, stats, allTime] = await Promise.all([
      guild.daily(day, d),
      guild.stats(user.id, d, day),
      guild.allTime(d, day),
    ]);
    return json({ daily, stats, allTime });
  }
  check(
    method === 'POST' && ['/api/solve', '/api/clock', '/api/share'].includes(path),
    404,
    'Unknown API route.',
  );
  const id = body.id;
  check(typeof id === 'string', 400, 'Missing puzzle ID.');
  const [date, level] = id.split('/');
  check(date === day && isLevel(level), 409, 'The daily board has rolled over. Reload to play today.');
  const p = await store.getPuzzle(day, level);
  check(p.id === id, 409, 'This board has changed. Reload to play.');
  if (path === '/api/share') {
    check(user, 401, 'Discord sign-in required.');
    return postResult(user, day, level, id, env);
  }
  const token = typeof body.startToken === 'string' ? body.startToken : '';
  if (path === '/api/clock') {
    check(typeof body.active === 'boolean', 400, 'Missing clock state.');
    if (!user) return json({ startToken: await store.guestStart(id, token) });
    const race = body.race ? await env.ROOMS.getByName(user.instance).getRace() : null;
    const eligible =
      race && race.id === body.race && race.date === day && race.difficulty === level ? race : undefined;
    return json({
      elapsed: await env.GUILDS.getByName(user.context).clock(user.id, id, body.active, eligible),
    });
  }
  check(validSolution(p as Puzzle, body.moves), 422, 'The board does not satisfy every clue.');
  const elapsed = body.elapsed,
    undos = body.undos;
  check(
    typeof elapsed === 'number' &&
      Number.isSafeInteger(elapsed) &&
      typeof undos === 'number' &&
      Number.isSafeInteger(undos) &&
      undos >= 0 &&
      undos <= 1000000,
    400,
    'Invalid solve counters.',
  );
  if (!user) {
    check(
      plausible(elapsed, await store.guestWall(id, token), p.tiles.length),
      422,
      'The timer could not be verified. Resume the board and try again.',
    );
    return json({ elapsed });
  }
  const result = await env.GUILDS.getByName(user.context).finish(
    user,
    id,
    day,
    level,
    elapsed,
    undos,
    p.tiles.length,
  );
  check(result, 422, 'The timer could not be verified. Resume the board and retry.');
  await env.ROOMS.getByName(user.instance).solved(user.id, day, level, result.elapsed);
  return json(result);
}
export default {
  async fetch(req: Request, env: Bindings) {
    try {
      return await route(req, env);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error('Pipsqueak request failed', e instanceof Error ? e.name : 'unknown');
      return json({ error: 'Could not complete this request. Please try again.' }, 500);
    }
  },
  async scheduled(event: ScheduledController, env: Bindings) {
    await env.PUZZLES.getByName('queue').ensureHorizon(dayAt(event.scheduledTime, env.PUZZLE_TIME_ZONE));
  },
} satisfies ExportedHandler<Bindings>;
