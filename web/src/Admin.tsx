import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { addDays, difficulties, type Difficulty, type Puzzle } from '../../generator/src/rules';
import { Board } from './Board';
import { Dialog } from './Dialog';
import { Mark, IntroHelp } from './Help';
import { fresh, record, titleCase } from './game';

export function Admin() {
  const [date, setDate] = useState(''),
    [minimum, setMinimum] = useState(''),
    [level, setLevel] = useState<Difficulty>('easy');
  const [secret, setSecret] = useState(''),
    [puzzle, setPuzzle] = useState<Puzzle | null>(null),
    [game, setGame] = useState(fresh);
  const [notice, setNotice] = useState(''),
    [loading, setLoading] = useState(false),
    [modal, setModal] = useState<'help' | 'replace' | null>(null);
  useEffect(() => {
    fetch('/api/daily')
      .then((r) => r.json())
      .then((data) => {
        const tomorrow = addDays(data.date, 1);
        setDate(tomorrow);
        setMinimum(tomorrow);
      })
      .catch(() => setNotice('Could not load the puzzle calendar.'));
  }, []);
  async function load(method: 'GET' | 'PUT') {
    setModal(null);
    setLoading(true);
    setNotice('');
    try {
      const response = await fetch('/api/admin/' + date + '/' + level, {
        method,
        headers: { Authorization: 'Bearer ' + secret },
        cache: 'no-store',
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'Request failed.');
      setPuzzle(data);
      setGame(fresh());
      if (method === 'PUT') setNotice('Replacement saved.');
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  const preview = (e: FormEvent) => {
    e.preventDefault();
    void load('GET');
  };
  return (
    <>
      <header className="site-header">
        <div className="header-inner">
          <a className="brand" href="/">
            <Mark />
            Pipsqueak<span className="brand-period">.</span>
          </a>
          <a className="back" href="/">
            <ArrowLeft size={16} />
            Daily board
          </a>
        </div>
      </header>
      <main>
        <div className="mast">
          <div>
            <h1>
              Puzzle <em>editor</em>
            </h1>
            <p>Preview and replace upcoming daily boards.</p>
          </div>
        </div>
        <form className="admin-form panel" onSubmit={preview}>
          <label>
            Admin secret
            <input
              disabled={loading}
              type="password"
              required
              value={secret}
              autoComplete="off"
              onChange={(e) => {
                setSecret(e.target.value);
                setPuzzle(null);
              }}
            />
          </label>
          <label>
            Date
            <input
              disabled={loading}
              type="date"
              required
              min={minimum}
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                setPuzzle(null);
              }}
            />
          </label>
          <label>
            Difficulty
            <select
              disabled={loading}
              value={level}
              onChange={(e) => {
                setLevel(e.target.value as Difficulty);
                setPuzzle(null);
              }}
            >
              {difficulties.map((d) => (
                <option key={d} value={d}>
                  {titleCase(d)}
                </option>
              ))}
            </select>
          </label>
          <button className="primary" disabled={loading}>
            Preview board
          </button>
        </form>
        <p className="admin-status" role="status">
          {notice}
        </p>
        {puzzle && (
          <>
            <div className="admin-edition">
              <strong>Edition {puzzle.id.split('/').pop()}</strong>
              <button disabled={loading} onClick={() => setModal('replace')}>
                <RefreshCw />
                Replace puzzle
              </button>
            </div>
            <Board
              key={puzzle.id}
              puzzle={puzzle}
              game={game}
              locked={loading}
              feedback
              onMoves={(m) => setGame((g) => record(g, m))}
              history={(step) => setGame((g) => ({ ...g, index: g.index + step }))}
              reset={() => setGame(fresh())}
              help={() => setModal('help')}
              notify={setNotice}
            />
          </>
        )}
        {modal && (
          <Dialog
            title={modal === 'help' ? 'How to play' : 'Replace this edition?'}
            close={() => setModal(null)}
          >
            {modal === 'help' ? (
              <IntroHelp />
            ) : (
              <>
                <p>
                  Generate a new {level} puzzle for {date} and save it to the calendar.
                </p>
                <button className="primary" onClick={() => void load('PUT')}>
                  Replace puzzle
                </button>
              </>
            )}
          </Dialog>
        )}
      </main>
    </>
  );
}
