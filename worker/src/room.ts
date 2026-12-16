import { DurableObject } from 'cloudflare:workers';
import { dayAt, difficulties, type Difficulty } from '../../generator/src/rules';
import type { Bindings, Person, Session } from './shared';
interface Peer extends Person {
  context: string;
  joined: number;
  exp: number;
  percent: number;
  elapsed: number;
  solved: boolean;
  difficulty: Difficulty;
  date: string;
}
interface Race {
  id: string;
  difficulty: Difficulty;
  date: string;
  at: number;
}
export class InstanceRoom extends DurableObject<Bindings> {
  private sql = this.ctx.storage.sql;
  constructor(ctx: DurableObjectState, env: Bindings) {
    super(ctx, env);
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS tickets(token TEXT PRIMARY KEY,person TEXT,expires INTEGER)',
    );
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }
  ticket(person: Session) {
    const now = Date.now(),
      token = crypto.randomUUID();
    this.sql.exec('DELETE FROM tickets WHERE expires<=?', now);
    this.sql.exec('INSERT INTO tickets VALUES(?,?,?)', token, JSON.stringify(person), now + 30000);
    return token;
  }
  private peers(exclude?: WebSocket) {
    return this.ctx.getWebSockets().filter((s) => s !== exclude && s.readyState === WebSocket.OPEN);
  }
  private host() {
    return this.peers()
      .map((s) => s.deserializeAttachment() as Peer)
      .sort((a, b) => a.joined - b.joined || a.id.localeCompare(b.id))[0]?.id;
  }
  getRace() {
    return this.ctx.storage.kv.get<Race>('race') ?? null;
  }
  private broadcast(exclude?: WebSocket) {
    const sockets = this.peers(exclude),
      people = sockets
        .map((s) => s.deserializeAttachment() as Peer)
        .sort((a, b) => a.joined - b.joined || a.id.localeCompare(b.id));
    const players = [
      ...new Map(
        people.map((p) => [
          p.id,
          {
            id: p.id,
            name: p.name,
            avatar: p.avatar,
            percent: p.percent,
            elapsed: p.elapsed,
            solved: p.solved,
            difficulty: p.difficulty,
          },
        ]),
      ).values(),
    ];
    const msg = JSON.stringify({
      type: 'room',
      players,
      host: people[0]?.id ?? null,
      race: this.getRace(),
      now: Date.now(),
    });
    for (const s of sockets) {
      try {
        s.send(msg);
      } catch {
        /* A closing socket is removed by the runtime. */
      }
    }
  }
  async fetch(req: Request) {
    const token = new URL(req.url).searchParams.get('ticket') ?? '';
    const row = this.sql
      .exec<{
        person: string;
      }>('DELETE FROM tickets WHERE token=? AND expires>? RETURNING person', token, Date.now())
      .toArray()[0];
    if (!row) return new Response('Expired room ticket', { status: 403 });
    const p: Session = JSON.parse(row.person),
      { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server, [p.id]);
    server.serializeAttachment({
      id: p.id,
      name: p.name,
      avatar: p.avatar,
      context: p.context,
      exp: p.exp,
      joined: Date.now(),
      difficulty: 'easy',
      date: '',
      elapsed: 0,
      percent: 0,
      solved: false,
    } satisfies Peer);
    this.broadcast();
    return new Response(null, { status: 101, webSocket: client });
  }
  async webSocketMessage(socket: WebSocket, raw: string | ArrayBuffer) {
    const p = socket.deserializeAttachment() as Peer,
      now = Date.now();
    if (p.exp < now) {
      socket.close(1008, 'Session expired');
      return;
    }
    if (typeof raw !== 'string' || raw.length > 512) {
      socket.close(1008, 'Invalid message');
      return;
    }
    let m;
    try {
      m = JSON.parse(raw);
    } catch {
      socket.close(1008, 'Invalid JSON');
      return;
    }
    if (!m || !difficulties.includes(m.difficulty)) return;
    const date = dayAt(now, this.env.PUZZLE_TIME_ZONE);
    if (m.type === 'progress') {
      if (
        !Number.isInteger(m.percent) ||
        m.percent < 0 ||
        m.percent > 100 ||
        !Number.isSafeInteger(m.elapsed) ||
        m.elapsed < 0
      )
        return;
      const race = this.getRace();
      const racing = race?.date === date && race.difficulty === m.difficulty;
      const key = ['solved', date, m.difficulty, p.id].join('/');
      const saved = this.ctx.storage.kv.get<{ race: string; elapsed: number }>(key);
      let solved = saved?.race === (racing ? race.id : '') ? saved.elapsed : undefined;
      if (!racing && !solved && m.solved === true) {
        solved = (await this.env.GUILDS.getByName(p.context).result(p.id, date, m.difficulty))?.elapsed;
        if (solved) this.ctx.storage.kv.put(key, { race: '', elapsed: solved });
      }
      socket.serializeAttachment({
        ...p,
        date,
        difficulty: m.difficulty,
        percent: solved ? 100 : m.percent,
        elapsed: solved ?? m.elapsed,
        solved: !!solved,
      });
    } else if (m.type === 'race.start') {
      if (p.id !== this.host()) {
        socket.send(JSON.stringify({ type: 'error', message: 'Only the room host can start a race.' }));
        return;
      }
      if ((this.getRace()?.at ?? 0) > now - 10000) return;
      this.ctx.storage.kv.put('race', {
        id: crypto.randomUUID(),
        date,
        difficulty: m.difficulty,
        at: now + 5000,
      } satisfies Race);
      for (const peer of this.peers()) {
        const info = peer.deserializeAttachment() as Peer;
        peer.serializeAttachment({
          ...info,
          percent: 0,
          elapsed: 0,
          solved: false,
          difficulty: m.difficulty,
          date,
        });
      }
      await this.ctx.storage.setAlarm(now + 5000);
    } else return;
    this.broadcast();
  }
  alarm() {
    this.broadcast();
  }
  solved(user: string, date: string, difficulty: Difficulty, elapsed: number) {
    const race = this.getRace();
    this.ctx.storage.kv.put(['solved', date, difficulty, user].join('/'), {
      race: race?.date === date && race.difficulty === difficulty ? race.id : '',
      elapsed,
    });
    for (const s of this.ctx.getWebSockets(user)) {
      const p = s.deserializeAttachment() as Peer;
      if (p.difficulty === difficulty)
        s.serializeAttachment({ ...p, date, percent: 100, solved: true, elapsed });
    }
    this.broadcast();
  }
  webSocketClose(socket: WebSocket) {
    try {
      socket.close();
    } catch {}
    this.broadcast(socket);
  }
  webSocketError(socket: WebSocket) {
    try {
      socket.close(1011, 'Connection interrupted');
    } catch {}
    this.broadcast(socket);
  }
}
