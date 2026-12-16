import { createRoot } from 'react-dom/client';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChartNoAxesColumnIncreasing,
  Trophy,
  CircleHelp,
  Settings2,
  CalendarDays,
  LayoutGrid,
  Check,
  Copy,
  PartyPopper,
  Send,
  TriangleAlert,
  Zap,
  Dices,
  ChevronRight,
} from 'lucide-react';
import '@fontsource/barlow-condensed/latin-700.css';
import '@fontsource/barlow-condensed/latin-800.css';
import '@fontsource/dm-sans/latin-400.css';
import '@fontsource/dm-sans/latin-600.css';
import '@fontsource/dm-sans/latin-700.css';
import './style.css';
import { Board } from './Board';
import { Mark, IntroHelp } from './Help';
import { Dialog } from './Dialog';
import { Room, type Race } from './Room';
import { api, connectDiscord, embedded, prefix, type Activity } from './discord';
import { fresh, read, save, record, formatTime, titleCase, type Game } from './game';
import {
  difficulties,
  summarize,
  validSolution,
  type Difficulty,
  type Move,
  type Puzzle,
} from '../../generator/src/rules';

type Scores = { date: string; difficulty: Difficulty; elapsed: number; undos: number; name: string }[];
type Stats = ReturnType<typeof summarize>;
type Ranking = { daily: Scores; stats: Stats; allTime: (Stats & { name: string })[] };
type Modal = 'help' | 'settings' | 'reset' | 'solve' | null;
const zero: Stats = { streak: 0, average: 0, solves: 0 };
function App() {
  const [activity, setActivity] = useState<Activity | null>(null),
    [ready, setReady] = useState(!embedded);
  const [level, setLevel] = useState<Difficulty>('easy'),
    [calendar, setCalendar] = useState<Puzzle[]>([]),
    [loadError, setLoadError] = useState('');
  const [tab, setTab] = useState('Play'),
    [modal, setModal] = useState<Modal>(null),
    [feedback, setFeedback] = useState(() => read('pips:feedback', true));
  const [toast, setToast] = useState(''),
    toastTimer = useRef(0);
  const notify = useCallback((message: string) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(''), 4300);
  }, []);
  const [clockVisible, setVisible] = useState(!document.hidden),
    [now, setNow] = useState(Date.now());
  const [race, setRace] = useState<(Race & { offset: number }) | null>(null);
  const [game, setGame] = useState<Game>(fresh),
    [loadedKey, setLoadedKey] = useState('');
  const [ranking, setRanking] = useState<Ranking>({ daily: [], stats: zero, allTime: [] }),
    [scope, setScope] = useState<'daily' | 'all'>('daily'),
    [rankError, setRankError] = useState('');
  const [verify, setVerify] = useState(''),
    [verifying, setVerifying] = useState(false),
    [retry, setRetry] = useState(0),
    [serverReady, setServerReady] = useState(false);
  const [clockError, setClockError] = useState('');
  const pendingPosts = useRef(new Set<string>());
  const [posts, setPosts] = useState<
    Record<string, { status: 'posting' | 'posted' | 'error'; error?: string }>
  >({});
  const gameRef = useRef(game);
  gameRef.current = game;
  const p = calendar.find((p) => p.difficulty === level);
  const identity = activity?.person.id ?? 'guest',
    context = activity?.context ?? 'local';
  const scoreKey = 'pips:results:' + context + ':' + identity;
  const key = p ? 'pips:game:' + context + ':' + identity + ':' + p.id : '';
  const postKey = key + ':posted:' + activity?.sdk.channelId + ':' + game.elapsed;
  const post =
    modal === 'solve' && activity
      ? (posts[postKey] ?? (read(postKey, false) ? { status: 'posted' as const } : undefined))
      : undefined;
  async function postToChannel() {
    if (!p || !activity || post?.status === 'posted' || pendingPosts.current.has(postKey)) return;
    pendingPosts.current.add(postKey);
    setPosts((all) => ({ ...all, [postKey]: { status: 'posting' } }));
    try {
      await api('share', { id: p.id });
      save(postKey, true);
      setPosts((all) => ({ ...all, [postKey]: { status: 'posted' } }));
    } catch (e) {
      setPosts((all) => ({ ...all, [postKey]: { status: 'error', error: (e as Error).message } }));
    } finally {
      pendingPosts.current.delete(postKey);
    }
  }
  const raceKey = 'pips:race:' + context + ':' + identity;
  const latestRace = useRef('');
  const countdown = race ? Math.max(0, Math.ceil((race.at - (now + race.offset)) / 1000)) : 0;
  const playable = !!(ready && p && loadedKey === key);
  const active = playable && clockVisible && tab === 'Play' && !game.completed && !countdown;
  useEffect(() => {
    let alive = true;
    connectDiscord()
      .then((a) => {
        if (alive) {
          setActivity(a);
          setReady(true);
        }
      })
      .catch((e) => setLoadError(e.message));
    let midnight = 0;
    async function get() {
      try {
        const data = await api<{ puzzles: Puzzle[]; rolloverAt: number }>('daily');
        if (alive) {
          clearTimeout(midnight);
          midnight = window.setTimeout(get, Math.max(300, data.rolloverAt - Date.now() + 80));
          setCalendar((old) => (old[0]?.id === data.puzzles[0].id ? old : data.puzzles));
        }
      } catch (e) {
        if (alive) {
          setLoadError((e as Error).message);
          clearTimeout(midnight);
          midnight = window.setTimeout(get, 10000);
        }
      }
    }
    void get();
    let inView = true;
    const vis = () => {
      setVisible(!document.hidden && inView);
      if (!document.hidden) void get();
    };
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      setVisible(!document.hidden && inView);
    });
    observer.observe(document.documentElement);
    document.addEventListener('visibilitychange', vis);
    return () => {
      alive = false;
      observer.disconnect();
      clearTimeout(midnight);
      document.removeEventListener('visibilitychange', vis);
    };
  }, []);
  useEffect(() => {
    if (!ready || !key) return;
    const saved = read(key, fresh());
    setGame(saved);
    setLoadedKey(key);
    setVerify('');
    setServerReady(false);
    setClockError('');
    setModal(null);
  }, [key, ready]);
  useEffect(() => {
    if (playable) save(key, game);
  }, [game, key, playable]);
  useEffect(() => {
    if (!playable || !p || game.completed) return;
    let cancelled = false,
      busy = false;
    async function sync() {
      if (busy) return;
      busy = true;
      try {
        const data = await api<{ startToken?: string; elapsed?: number }>('clock', {
          id: p!.id,
          active: active || Boolean(countdown && clockVisible && tab === 'Play'),
          startToken: gameRef.current.startToken,
          race: race?.id,
        });
        if (!cancelled) {
          setGame((old) => ({
            ...old,
            started: old.started || active,
            startToken: data.startToken ?? old.startToken,
            elapsed: data.elapsed ?? old.elapsed,
          }));
          setServerReady(true);
          setClockError('');
        }
      } catch (e) {
        if (!cancelled) {
          setClockError((e as Error).message);
          setServerReady(false);
        }
      } finally {
        busy = false;
      }
    }
    void sync();
    const handle = active && activity ? setInterval(sync, 15000) : undefined;
    return () => {
      cancelled = true;
      clearInterval(handle);
      if (active && activity) {
        void fetch(prefix + '/api/clock', {
          method: 'POST',
          keepalive: true,
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + activity.token },
          body: JSON.stringify({ id: p.id, active: false }),
        }).catch(() => {});
      }
    };
  }, [key, active, playable, activity, game.completed, race?.id, clockVisible, retry]);
  useEffect(() => {
    if (!activity || !active || !p) return;
    const pause = () => {
      void fetch(prefix + '/api/clock', {
        method: 'POST',
        keepalive: true,
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + activity.token },
        body: JSON.stringify({ id: p.id, active: false }),
      }).catch(() => {});
    };
    window.addEventListener('pagehide', pause);
    return () => window.removeEventListener('pagehide', pause);
  }, [activity, active, p]);
  useEffect(() => {
    if (!active || !serverReady || verifying) return;
    let last = performance.now();
    function tick() {
      const time = performance.now(),
        delta = Math.max(0, Math.round(time - last));
      last = time;
      setGame((g) => ({ ...g, elapsed: g.elapsed + delta }));
    }
    const id = setInterval(tick, 250);
    return () => {
      clearInterval(id);
    };
  }, [active, serverReady, verifying]);
  useEffect(() => {
    if (!race) return;
    let timer = 0;
    const tick = () => {
      const t = Date.now();
      setNow(t);
      if (t + race.offset < race.at) timer = window.setTimeout(tick, 100);
    };
    tick();
    return () => clearTimeout(timer);
  }, [race]);
  const refreshScores = useCallback(async () => {
    if (!p) return;
    if (activity) return await api<Ranking>('leaderboard?difficulty=' + level);
    const scores = read<Scores>(scoreKey, []).filter((s) => s.difficulty === level);
    const stats = summarize(scores, p.date);
    return {
      daily: scores.filter((s) => s.date === p.date),
      stats,
      allTime: scores.length ? [{ ...stats, name: 'You' }] : [],
    };
  }, [activity, level, p, scoreKey]);
  useEffect(() => {
    let alive = true;
    const update = () =>
      refreshScores()
        .then((v) => {
          if (alive && v) {
            setRanking(v);
            setRankError('');
          }
        })
        .catch((e) => {
          if (alive) setRankError(e.message);
        });
    void update();
    const id = tab === 'Leaderboard' && activity ? setInterval(update, 10000) : undefined;
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [refreshScores, tab, game.completed]);
  const moves = game.moves[game.index];
  useEffect(() => {
    if (!p || !playable || game.completed || !serverReady || countdown || !validSolution(p, moves))
      return;
    let alive = true;
    setVerifying(true);
    setVerify('');
    const g = gameRef.current;
    api<{ elapsed: number; stats?: Stats }>('solve', {
      id: p.id,
      moves,
      elapsed: g.elapsed,
      undos: g.undos,
      startToken: g.startToken,
    })
      .then((result) => {
        if (!alive) return;
        const entry = {
          date: p.date,
          difficulty: level,
          elapsed: result.elapsed,
          undos: g.undos,
          name: activity?.person.name ?? 'You',
        };
        if (!activity) {
          const rows = read<Scores>(scoreKey, []);
          if (!rows.some((r) => r.date === p.date && r.difficulty === level))
            save(scoreKey, [...rows, entry]);
        }
        if (result.stats) setRanking((r) => ({ ...r, stats: result.stats! }));
        setGame((old) => ({ ...old, completed: true, elapsed: result.elapsed }));
        setModal('solve');
      })
      .catch((e) => {
        if (alive) setVerify(e.message);
      })
      .finally(() => {
        if (alive) setVerifying(false);
      });
    return () => {
      alive = false;
      setVerifying(false);
    };
  }, [moves, p, key, playable, serverReady, retry, game.completed, countdown]);
  function changeMoves(m: Move[]) {
    setVerify('');
    setGame((g) => record(g, m));
  }
  function handleRace(next: Race, offset: number) {
    if (
      !p ||
      next.date !== p.date ||
      next.at + 15000 < Date.now() + offset ||
      latestRace.current === next.id
    )
      return;
    latestRace.current = next.id;
    if (read(raceKey, '') === next.id) {
      if (next.at > Date.now() + offset) {
        setLevel(next.difficulty);
        setNow(Date.now());
        setRace({ ...next, offset });
      }
      return;
    }
    save(raceKey, next.id);
    const target = calendar.find((p) => p.difficulty === next.difficulty)!;
    save('pips:game:' + context + ':' + identity + ':' + target.id, fresh());
    setLevel(next.difficulty);
    setGame(fresh());
    setModal(null);
    setTab('Play');
    setNow(Date.now());
    setRace({ ...next, offset });
  }
  const share = p
    ? [
        'Pipsqueak · ' + p.date,
        { easy: '🟩', medium: '🟨🟨', hard: '🟪🟪🟪' }[level] +
          ' ' +
          titleCase(level) +
          ' · ' +
          formatTime(game.elapsed),
        '🔥 ' + ranking.stats.streak + ' day streak',
      ].join('\n')
    : '';
  return (
    <>
      <header className="site-header">
        <div className="header-inner">
          <a
            className="brand"
            href="#"
            onClick={(e) => {
              e.preventDefault();
              setTab('Play');
            }}
          >
            <Mark />
            Pipsqueak<span className="brand-period">.</span>
          </a>
          <nav aria-label="Main navigation">
            {[
              ['Play', LayoutGrid],
              ['Leaderboard', Trophy],
              ['Stats', ChartNoAxesColumnIncreasing],
            ].map(([label, Icon]) => {
              const I = Icon as typeof Trophy;
              return (
                <button
                  key={String(label)}
                  aria-current={tab === label ? 'page' : undefined}
                  onClick={() => setTab(String(label))}
                >
                  <I />
                  {String(label)}
                </button>
              );
            })}
          </nav>
          <div className="header-tools">
            <button
              className="icon-button"
              aria-label="How to play"
              title="How to play"
              onClick={() => setModal('help')}
            >
              <CircleHelp />
            </button>
            <button
              className="icon-button"
              aria-label="Settings"
              title="Settings"
              onClick={() => setModal('settings')}
            >
              <Settings2 />
            </button>
          </div>
        </div>
      </header>
      <main>
        <div className="mast">
          <div>
            <div className="dateline">
              <CalendarDays size={14} />
              {p
                ? new Intl.DateTimeFormat('en-US', {
                    weekday: 'long',
                    month: 'long',
                    day: 'numeric',
                    year: 'numeric',
                    timeZone: 'UTC',
                  }).format(new Date(p.date + 'T12:00:00Z'))
                : 'Daily domino logic'}
            </div>
            <h1>
              {tab === 'Play' ? (
                <>
                  The Daily <em>Domino</em>
                </>
              ) : tab === 'Stats' ? (
                'Your stats'
              ) : (
                'Leaderboard'
              )}
            </h1>
            <p>
              {tab === 'Play'
                ? embedded
                  ? 'Cover every cell with dominoes and match each region’s clue.'
                  : 'Pipsqueak is a Discord Activity. Solve daily domino puzzles with friends in a channel and compare times on your server’s leaderboard. You can play solo here, too.'
                : tab === 'Stats'
                  ? 'Your solving record for each difficulty.'
                  : activity
                    ? 'Solve times in ' + (activity.guildName ?? 'this channel') + '.'
                    : 'Today’s results on this device.'}
            </p>
            {tab === 'Play' && !embedded && (
              <nav className="build-links" aria-label="Agent session excerpts on Entire">
                <span>Agent sessions on Entire</span>
                <a href="https://entire.com/et/trails-showcase/pipsqueak/session/01a27c33-cdb8-7cc1-a097-98ab3beda951">
                  Building the game
                </a>
                <a href="https://entire.com/et/trails-showcase/pipsqueak/session/01a27c44-a14c-7e53-bc7e-68d4dc6ae6c5">
                  Discord playtesting
                </a>
              </nav>
            )}
          </div>
          <div className="level-switch" aria-label="Difficulty">
            {difficulties.map((d, i) => (
              <button
                key={d}
                aria-pressed={d === level}
                disabled={countdown > 0}
                onClick={() => {
                  setLevel(d);
                  if (race?.difficulty !== d) setRace(null);
                }}
              >
                <span className={'level-icon bars-' + i}>
                  <i />
                  <i />
                  <i />
                </span>
                {titleCase(d)}
              </button>
            ))}
          </div>
        </div>
        {!playable ? (
          <section className="panel waiting">
            {loadError ? (
              <>
                <TriangleAlert />
                <p>{loadError}</p>
                <button onClick={() => location.reload()}>Try again</button>
              </>
            ) : (
              <>Setting up the board…</>
            )}
          </section>
        ) : (
          <>
            {tab === 'Play' ? (
              <>
                {countdown > 0 && (
                  <div className="race-count">
                    <Zap />
                    Race starts in {countdown}
                  </div>
                )}
                {(clockError || verify) && (
                  <div role="alert" className="alert">
                    {clockError || verify}
                    <button onClick={() => setRetry((n) => n + 1)}>Retry</button>
                  </div>
                )}
                {game.completed && (
                  <div className="complete-strip">
                    <Check />
                    Solved in {formatTime(game.elapsed)}
                    <button onClick={() => setModal('solve')}>
                      View result <ChevronRight />
                    </button>
                  </div>
                )}
                <Board
                  key={key}
                  puzzle={p!}
                  game={game}
                  locked={game.completed || countdown > 0 || verifying || !serverReady}
                  feedback={feedback}
                  onMoves={changeMoves}
                  history={(step) =>
                    setGame((g) => ({
                      ...g,
                      index: g.index + step,
                      undos: g.undos + (step < 0 ? 1 : 0),
                    }))
                  }
                  reset={() => setModal('reset')}
                  help={() => setModal('help')}
                  notify={notify}
                />
              </>
            ) : tab === 'Stats' ? (
              <section className="stats-grid">
                {[
                  [
                    'Current streak',
                    ranking.stats.streak + (ranking.stats.streak === 1 ? ' day' : ' days'),
                  ],
                  ['Total solves', ranking.stats.solves],
                  ['Average time', ranking.stats.solves ? formatTime(ranking.stats.average) : '—'],
                ].map(([label, value]) => (
                  <div className="panel stat" key={label}>
                    <span>{label}</span>
                    <b>{value}</b>
                  </div>
                ))}
              </section>
            ) : (
              <section className="panel scores">
                <div className="panel-heading">
                  <h2>
                    <Trophy />
                    {titleCase(level)} standings
                  </h2>
                  <div className="scope">
                    <button aria-pressed={scope === 'daily'} onClick={() => setScope('daily')}>
                      Today
                    </button>
                    <button aria-pressed={scope === 'all'} onClick={() => setScope('all')}>
                      All time
                    </button>
                  </div>
                </div>
                {rankError ? (
                  <p role="alert">{rankError}</p>
                ) : scope === 'all' && ranking.allTime.length ? (
                  <ol>
                    {ranking.allTime.map((s, i) => (
                      <li key={i}>
                        <b>{i + 1}</b>
                        <strong>{s.name}</strong>
                        <span>
                          {s.solves} solves · {s.streak} day streak
                        </span>
                        <code>{formatTime(s.average)} avg</code>
                      </li>
                    ))}
                  </ol>
                ) : ranking.daily.length ? (
                  <ol>
                    {ranking.daily.map((s, i) => (
                      <li key={i}>
                        <b>{i + 1}</b>
                        <strong>{s.name}</strong>
                        <span>{s.undos} undos</span>
                        <code>{formatTime(s.elapsed)}</code>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <div className="empty">
                    <Trophy />
                    <h3>First place is open</h3>
                    <p>Finish today’s {level} puzzle to put a time on the board.</p>
                    <button onClick={() => setTab('Play')}>
                      Play {titleCase(level)} <ChevronRight />
                    </button>
                  </div>
                )}
              </section>
            )}
            <Room
              activity={activity}
              progress={{
                percent: Math.round((moves.length / p!.tiles.length) * 100),
                difficulty: level,
                elapsed: game.elapsed,
                solved: game.completed,
              }}
              onRace={handleRace}
              notify={notify}
            />
          </>
        )}
      </main>
      <footer>
        <span>
          <Dices size={16} />
          Pipsqueak Domino Club
        </span>
        <nav aria-label="Policies" className="policy-links">
          <a href={prefix + '/privacy/'} target="_blank" rel="noopener noreferrer">Privacy Policy</a>
          <a href={prefix + '/terms/'} target="_blank" rel="noopener noreferrer">Terms of Service</a>
        </nav>
        <button onClick={() => setModal('help')}>
          How to play <ChevronRight size={14} />
        </button>
      </footer>
      {modal && (
        <Dialog
          title={
            {
              help: 'How to play',
              settings: 'Settings',
              reset: 'Clear the board?',
              solve: 'Puzzle solved!',
            }[modal]
          }
          close={() => setModal(null)}
        >
          {modal === 'help' && <IntroHelp />}
          {modal === 'settings' && (
            <label className="setting">
              <span>
                <strong>Live region feedback</strong>
                <small>Show a check when a region fits and a cross when its clue is broken.</small>
              </span>
              <input
                type="checkbox"
                checked={feedback}
                onChange={(e) => {
                  save('pips:feedback', e.target.checked);
                  setFeedback(e.target.checked);
                }}
              />
            </label>
          )}
          {modal === 'reset' && (
            <>
              <p>
                Return every domino to the tray. Your timer keeps running, and you can undo this move.
              </p>
              <button
                className="primary"
                onClick={() => {
                  changeMoves([]);
                  setModal(null);
                }}
              >
                Reset board
              </button>
            </>
          )}
          {modal === 'solve' && (
            <div className="solve-content">
              <PartyPopper className="celebrate" />
              <div className="solve-time">{formatTime(game.elapsed)}</div>
              <p>
                {titleCase(level)} · {ranking.stats.streak} day streak
              </p>
              <pre>{share}</pre>
              <button
                className="primary"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(share);
                    notify('Result copied.');
                  } catch {
                    notify('Select the share text above to copy it.');
                  }
                }}
              >
                <Copy />
                Copy result
              </button>
              {activity && (
                <>
                  <button
                    className={post?.status === 'posted' ? 'posted' : ''}
                    disabled={post?.status === 'posting' || post?.status === 'posted'}
                    onClick={postToChannel}
                  >
                    {post?.status === 'posted' ? <Check /> : <Send />}
                    {post?.status === 'posted'
                      ? 'Posted to channel'
                      : post?.status === 'posting'
                        ? 'Posting…'
                        : post?.status === 'error'
                          ? 'Retry post'
                          : 'Post to channel'}
                  </button>
                  <span role="status" className={post?.status === 'error' ? 'post-error' : 'sr-only'}>
                    {post?.status === 'error'
                      ? post.error
                      : post?.status === 'posted'
                        ? 'Result posted to this channel.'
                        : post?.status === 'posting'
                          ? 'Posting your result.'
                          : ''}
                  </span>
                </>
              )}
            </div>
          )}
          {toast && (
            <div className="dialog-notice" role="status">
              {toast}
            </div>
          )}
        </Dialog>
      )}
      {toast && !modal && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </>
  );
}
const root = createRoot(document.getElementById('root')!);
if (location.pathname.replace(/\/$/, '') === '/admin') {
  import('./Admin').then(({ Admin }) => root.render(<Admin />));
} else root.render(<App />);
