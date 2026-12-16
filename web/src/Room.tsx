import { useEffect, useRef, useState } from 'react';
import { Users, Flag, Radio } from 'lucide-react';
import { api, prefix, type Activity, type Person } from './discord';
import type { Difficulty } from '../../generator/src/rules';
import { formatTime, titleCase } from './game';

interface Progress extends Person {
  percent: number;
  elapsed: number;
  solved: boolean;
  difficulty: Difficulty;
}
export interface Race {
  date: string;
  difficulty: Difficulty;
  at: number;
  id: string;
}
interface Snapshot {
  type: 'room';
  players: Progress[];
  host: string;
  race: Race | null;
  now: number;
}
export function Room({
  activity,
  progress,
  onRace,
  notify,
}: {
  activity: Activity | null;
  progress: { percent: number; elapsed: number; difficulty: Difficulty; solved: boolean };
  onRace: (race: Race, offset: number) => void;
  notify: (s: string) => void;
}) {
  const ws = useRef<WebSocket | null>(null),
    latest = useRef({ onRace, notify, progress });
  latest.current = { onRace, notify, progress };
  const [room, setRoom] = useState<Snapshot | null>(null),
    [members, setMembers] = useState<Person[]>([]),
    [connected, setConnected] = useState(false);
  useEffect(() => {
    if (!activity) return;
    let disposed = false,
      retry = 0;
    let unsub: (() => void) | undefined;
    const { sdk } = activity;
    const update = (data: {
      participants: {
        id: string;
        username: string;
        global_name?: string | null;
        avatar?: string | null;
      }[];
    }) => {
      if (!disposed)
        setMembers(
          data.participants.map((u) => ({
            id: u.id,
            name: u.global_name ?? u.username,
            avatar: u.avatar ?? null,
          })),
        );
    };
    async function participants() {
      const { Events } = await import('@discord/embedded-app-sdk');
      if (disposed) return;
      await sdk.subscribe(Events.ACTIVITY_INSTANCE_PARTICIPANTS_UPDATE, update);
      const stop = () => {
        void sdk.unsubscribe(Events.ACTIVITY_INSTANCE_PARTICIPANTS_UPDATE, update);
      };
      if (disposed) {
        stop();
        return;
      }
      unsub = stop;
      update(await sdk.commands.getInstanceConnectedParticipants());
    }
    void participants().catch(() => latest.current.notify('Participant list is unavailable.'));
    async function connect() {
      try {
        const { ticket, instance } = await api<{ ticket: string; instance: string }>('room-ticket', {});
        if (disposed) return;
        const url = new URL(prefix + '/api/room', location.href);
        url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
        url.searchParams.set('ticket', ticket);
        url.searchParams.set('instance', instance);
        const socket = new WebSocket(url);
        ws.current = socket;
        socket.onopen = () => {
          setConnected(true);
          socket.send(JSON.stringify({ type: 'progress', ...latest.current.progress }));
        };
        socket.onmessage = (e) => {
          const m = JSON.parse(e.data);
          if (m.type === 'error') latest.current.notify(m.message);
          if (m.type === 'room') {
            setRoom(m);
            if (m.race) latest.current.onRace(m.race, m.now - Date.now());
          }
        };
        socket.onclose = () => {
          setConnected(false);
          if (!disposed) retry = window.setTimeout(connect, 2500);
        };
      } catch (e) {
        if (!disposed) {
          latest.current.notify((e as Error).message);
          retry = window.setTimeout(connect, 8000);
        }
      }
    }
    void connect();
    return () => {
      disposed = true;
      clearTimeout(retry);
      unsub?.();
      ws.current?.close();
      ws.current = null;
    };
  }, [activity]);
  const bucket = Math.floor(progress.elapsed / 5000);
  useEffect(() => {
    if (ws.current?.readyState === WebSocket.OPEN)
      ws.current.send(JSON.stringify({ type: 'progress', ...progress }));
  }, [progress.percent, progress.solved, progress.difficulty, bucket]);
  if (!activity)
    return (
      <div className="solo-note">
        <span className="online-dot" />
        Solo session
        <span className="foot-divider" />
        Progress saved on this device
      </div>
    );
  const all = new Map<string, Person>(members.map((m) => [m.id, m]));
  room?.players.forEach((p) => all.set(p.id, p));
  return (
    <section className="panel room">
      <div className="panel-heading">
        <h2>
          <Users />
          Activity room
        </h2>
        <span className="room-status">
          <Radio size={15} />
          {connected ? 'Live' : 'Connecting'}
        </span>
      </div>
      <div className="players">
        {[...all.values()].map((user) => {
          const p = room?.players.find((p) => p.id === user.id);
          return (
            <div className="player" key={user.id}>
              {user.avatar ? (
                <img alt="" src={prefix + '/api/avatar/' + user.id + '/' + user.avatar} />
              ) : (
                <b className="initial">{user.name.slice(0, 1)}</b>
              )}
              <div>
                <strong>{user.name}</strong>
                <small>
                  {p
                    ? titleCase(p.difficulty) +
                      ' · ' +
                      (p.solved ? 'Solved' : p.percent + '%') +
                      ' · ' +
                      formatTime(p.elapsed)
                    : 'Joining…'}
                </small>
              </div>
              <span className="mini" aria-hidden="true">
                {Array.from({ length: 10 }, (_, i) => (
                  <i key={i} className={p && i < Math.round(p.percent / 10) ? 'filled' : ''} />
                ))}
              </span>
            </div>
          );
        })}
      </div>
      {room?.host === activity.person.id && (
        <button
          className="race-button"
          disabled={!connected}
          onClick={() =>
            ws.current?.send(JSON.stringify({ type: 'race.start', difficulty: progress.difficulty }))
          }
        >
          <Flag />
          Race this board
        </button>
      )}
    </section>
  );
}
