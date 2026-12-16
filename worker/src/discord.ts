import { shareText } from '../../generator/src/results';
import { check, json, sign, type Bindings, type Session } from './shared';
import { dayAt, difficulties, type Difficulty } from '../../generator/src/rules';
export const DISCORD = 'https://discord.com/api/v10';
export async function exchange(body: Record<string, unknown>, env: Bindings) {
  check(
    env.DISCORD_CLIENT_ID && env.DISCORD_CLIENT_SECRET && env.DISCORD_BOT_TOKEN,
    503,
    'Discord credentials are not configured.',
  );
  check(
    typeof body.code === 'string' &&
      body.code.length <= 2048 &&
      typeof body.instanceId === 'string' &&
      /^[\w-]{1,200}$/.test(body.instanceId),
    400,
    'Invalid authorization request.',
  );
  const response = await fetch(DISCORD + '/oauth2/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: env.DISCORD_CLIENT_ID,
      client_secret: env.DISCORD_CLIENT_SECRET,
      grant_type: 'authorization_code',
      code: body.code,
    }),
  });
  check(response.ok, 401, 'Discord authorization expired. Relaunch the activity.');
  const { access_token, expires_in } = await response.json<{
    access_token: string;
    expires_in: number;
  }>();
  const [user, instance] = await Promise.all([
    fetch(DISCORD + '/users/@me', { headers: { Authorization: 'Bearer ' + access_token } }),
    fetch(
      DISCORD +
        '/applications/' +
        env.DISCORD_CLIENT_ID +
        '/activity-instances/' +
        encodeURIComponent(body.instanceId),
      { headers: { Authorization: 'Bot ' + env.DISCORD_BOT_TOKEN } },
    ),
  ]);
  check(user.ok && instance.ok, 403, 'Discord could not verify this activity instance.');
  const u = await user.json<{
    id: string;
    username: string;
    global_name: string | null;
    avatar: string | null;
  }>();
  const i = await instance.json<{
    users: string[];
    instance_id: string;
    location: { guild_id?: string; channel_id: string };
  }>();
  check(
    i.instance_id === body.instanceId && i.users.includes(u.id) && i.location.channel_id,
    403,
    'Join the activity before signing in.',
  );
  const context = i.location.guild_id
    ? 'guild/' + i.location.guild_id
    : 'channel/' + i.location.channel_id;
  const session: Session = {
    id: u.id,
    name: u.global_name ?? u.username,
    avatar: u.avatar,
    context,
    channel: i.location.channel_id,
    instance: i.instance_id,
    exp: Date.now() + Math.min(expires_in, 86400) * 1000,
  };
  let guildName: string | null = null;
  if (i.location.guild_id) {
    const guild = await fetch(DISCORD + '/guilds/' + i.location.guild_id, {
      headers: { Authorization: 'Bot ' + env.DISCORD_BOT_TOKEN },
    });
    if (guild.ok) guildName = (await guild.json<{ name: string }>()).name;
  }
  return json({
    access_token,
    session: await sign(session, env.DISCORD_CLIENT_SECRET),
    context,
    guildName,
  });
}
function bytes(hex: string) {
  return Uint8Array.from(hex.match(/../g) ?? [], (v) => parseInt(v, 16));
}
export async function interaction(req: Request, env: Bindings) {
  check(
    env.DISCORD_PUBLIC_KEY && env.DISCORD_CLIENT_ID,
    503,
    'Discord interactions are not configured.',
  );
  const timestamp = req.headers.get('x-signature-timestamp') ?? '',
    sig = req.headers.get('x-signature-ed25519') ?? '';
  check(
    /^\d+$/.test(timestamp) &&
      Math.abs(Date.now() / 1000 - Number(timestamp)) < 300 &&
      /^[0-9a-f]{128}$/i.test(sig),
    401,
    'Invalid signature.',
  );
  const body = await req.text();
  const pk = await crypto.subtle.importKey(
    'raw',
    bytes(env.DISCORD_PUBLIC_KEY),
    { name: 'Ed25519' },
    false,
    ['verify'],
  );
  check(
    await crypto.subtle.verify('Ed25519', pk, bytes(sig), new TextEncoder().encode(timestamp + body)),
    401,
    'Invalid signature.',
  );
  const m = JSON.parse(body);
  if (m.type === 1) return json({ type: 1 });
  if (m.type === 3 && m.data?.custom_id === 'pips-launch') return json({ type: 12 });
  check(m.type === 2 && m.data?.name === 'pipsqueak' && m.channel_id, 400, 'Unknown interaction.');
  const date = dayAt(Date.now(), env.PUZZLE_TIME_ZONE);
  const level: Difficulty =
    m.data.options?.find((o: { name: string }) => o.name === 'difficulty')?.value ?? 'easy';
  check(difficulties.includes(level), 400, 'Unknown difficulty.');
  const context = m.guild_id ? 'guild/' + m.guild_id : 'channel/' + m.channel_id;
  const rows = await env.GUILDS.getByName(context).daily(date, level);
  const lines = rows
    .slice(0, 10)
    .map(
      (r, i) =>
        i +
        1 +
        '. ' +
        r.name.replace(/[\\*_`~|<>\n\r]/g, '') +
        ' · ' +
        Math.floor(r.elapsed / 60000) +
        ':' +
        String(Math.floor(r.elapsed / 1000) % 60).padStart(2, '0') +
        ' · ' +
        r.undos +
        ' undos',
    );
  return json({
    type: 4,
    data: {
      content:
        '**Pipsqueak · ' +
        level +
        ' · ' +
        date +
        '**\n' +
        (lines.join('\n') || 'First place is open. Play today’s board!'),
      allowed_mentions: { parse: [] },
      components: [
        { type: 1, components: [{ type: 2, style: 1, label: 'Launch', custom_id: 'pips-launch' }] },
      ],
    },
  });
}
export async function postResult(
  session: Session,
  date: string,
  level: Difficulty,
  puzzle: string,
  env: Bindings,
) {
  const guild = env.GUILDS.getByName(session.context);
  const row = await guild.prepareShare(session.id, puzzle, session.channel);
  check(row, 409, 'Solve the board before sharing.');
  if (row.posted) return json({ posted: true });
  const stats = await guild.stats(session.id, level, date);
  const response = await fetch(DISCORD + '/channels/' + session.channel + '/messages', {
    method: 'POST',
    headers: { Authorization: 'Bot ' + env.DISCORD_BOT_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      content: shareText(date, level, row.elapsed, stats.streak),
      allowed_mentions: { parse: [] },
      nonce: row.nonce,
      enforce_nonce: true,
    }),
  });
  check(
    response.ok,
    403,
    'Discord could not post here. Check the bot’s channel permissions or copy the result.',
  );
  await guild.confirmShare(row.nonce);
  return json({ posted: true });
}
