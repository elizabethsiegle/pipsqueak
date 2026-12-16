import type { DiscordSDK } from '@discord/embedded-app-sdk';
export const embedded =
  new URLSearchParams(location.search).has('frame_id') || location.hostname.endsWith('.discordsays.com');
export const prefix = embedded ? '/.proxy' : '';
export interface Person {
  id: string;
  name: string;
  avatar: string | null;
}
export interface Activity {
  sdk: DiscordSDK;
  person: Person;
  token: string;
  context: string;
  guildName: string | null;
}
let token = '';
export async function api<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(prefix + '/api/' + path, {
    method: body === undefined ? 'GET' : 'POST',
    cache: 'no-store',
    headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Request failed. Please try again.');
  return data as T;
}
export async function connectDiscord(): Promise<Activity | null> {
  if (!embedded) return null;
  const { DiscordSDK } = await import('@discord/embedded-app-sdk');
  const { clientId } = await api<{ clientId: string }>('config');
  const sdk = new DiscordSDK(clientId);
  await sdk.ready();
  const { code } = await sdk.commands.authorize({
    client_id: clientId,
    response_type: 'code',
    scope: ['identify'],
    prompt: 'none',
  });
  const result = await api<{
    access_token: string;
    session: string;
    context: string;
    guildName: string | null;
  }>('token', { code, instanceId: sdk.instanceId });
  const auth = await sdk.commands.authenticate({ access_token: result.access_token });
  if (!auth) throw new Error('Discord could not authenticate this activity.');
  token = result.session;
  return {
    sdk,
    person: {
      id: auth.user.id,
      name: auth.user.global_name ?? auth.user.username,
      avatar: auth.user.avatar ?? null,
    },
    token,
    context: result.context,
    guildName: result.guildName,
  };
}
