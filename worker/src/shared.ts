export interface Person {
  id: string;
  name: string;
  avatar: string | null;
}
export interface Session extends Person {
  context: string;
  channel: string;
  instance: string;
  exp: number;
}
export interface Secrets {
  DISCORD_CLIENT_ID?: string;
  DISCORD_CLIENT_SECRET?: string;
  DISCORD_BOT_TOKEN?: string;
  DISCORD_PUBLIC_KEY?: string;
  ADMIN_SECRET?: string;
}
export type Bindings = Env & Secrets;
export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export function check(value: unknown, status: number, message: string): asserts value {
  if (!value) throw new HttpError(status, message);
}
export const json = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
const enc = new TextEncoder();
function b64(bytes: Uint8Array) {
  return btoa(Array.from(bytes, (c) => String.fromCharCode(c)).join(''))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
}
function decode(s: string) {
  return Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
}
async function key(secret: string) {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify',
  ]);
}
export async function sign(payload: unknown, secret: string) {
  const data = b64(enc.encode(JSON.stringify(payload)));
  return (
    data +
    '.' +
    b64(new Uint8Array(await crypto.subtle.sign('HMAC', await key(secret), enc.encode(data))))
  );
}
export async function unpack<T>(token: string, secret: string): Promise<T | null> {
  try {
    const [data, sig, ...more] = token.split('.');
    if (more.length || !data || !sig) return null;
    if (!(await crypto.subtle.verify('HMAC', await key(secret), decode(sig), enc.encode(data))))
      return null;
    return JSON.parse(new TextDecoder().decode(decode(data))) as T;
  } catch {
    return null;
  }
}
export function plausible(elapsed: unknown, wall: number, pieces: number): elapsed is number {
  return (
    typeof elapsed === 'number' &&
    Number.isSafeInteger(elapsed) &&
    elapsed >= pieces * 100 &&
    elapsed <= wall + 1500 &&
    wall >= pieces * 100
  );
}
export function shareText(day: string, difficulty: string, ms: number, streak: number) {
  const clock =
    Math.floor(ms / 60000)
      .toString()
      .padStart(2, '0') +
    ':' +
    (Math.floor(ms / 1000) % 60).toString().padStart(2, '0');
  const squares = ({ easy: '🟩', medium: '🟨🟨', hard: '🟪🟪🟪' } as Record<string, string>)[difficulty];
  return [
    'Pipsqueak · ' + day,
    squares + ' ' + difficulty[0].toUpperCase() + difficulty.slice(1) + ' · ' + clock,
    '🔥 ' + streak + ' day streak',
  ].join('\n');
}
