import { useRef, useState, type CSSProperties, type PointerEvent, type KeyboardEvent } from 'react';
import {
  Grid2X2,
  Grip,
  Timer,
  Undo2,
  Redo2,
  RotateCcw,
  RotateCw,
  FlipHorizontal2,
  Check,
  X,
  BookOpen,
  Hand,
} from 'lucide-react';
import {
  fits,
  clue,
  describe,
  pipMap,
  regionState,
  type Puzzle,
  type Move,
} from '../../generator/src/rules';
import { formatTime, type Game } from './game';

// Index positions in a three-by-three pip face, from top left to bottom right.
const dots = [[], [4], [0, 8], [0, 4, 8], [0, 2, 6, 8], [0, 2, 4, 6, 8], [0, 2, 3, 5, 6, 8]];
export function Face({ n }: { n: number }) {
  return (
    <span className="face" aria-hidden="true">
      {dots[n].map((i) => (
        <i key={i} style={{ gridArea: Math.floor(i / 3) + 1 + ' / ' + ((i % 3) + 1) }} />
      ))}
    </span>
  );
}
export function Domino({ pair, dir = 0 }: { pair: number[]; dir?: number }) {
  return (
    <span aria-hidden="true" className={'domino dir-' + dir}>
      {pair.map((n, i) => (
        <Face key={i} n={n} />
      ))}
    </span>
  );
}
const vectors = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
];
function directed(p: Puzzle, tile: number, a: number, dir: number): Move {
  const [dx, dy] = vectors[dir],
    x = (a % p.width) + dx;
  return { tile, a, b: x < 0 || x >= p.width ? -1 : a + dx + dy * p.width };
}
function direction(p: Puzzle, m: Move) {
  return m.b === m.a + 1 ? 0 : m.b === m.a + p.width ? 1 : m.b === m.a - 1 ? 2 : 3;
}
type Props = {
  puzzle: Puzzle;
  game: Game;
  feedback: boolean;
  locked: boolean;
  onMoves: (moves: Move[]) => void;
  history: (step: number) => void;
  reset: () => void;
  help: () => void;
  notify: (s: string) => void;
};
export function Board({
  puzzle: p,
  game,
  feedback,
  locked,
  onMoves,
  history,
  reset,
  help,
  notify,
}: Props) {
  const moves = game.moves[game.index],
    values = pipMap(p, moves),
    cellRegion = new Map(p.regions.flatMap((r, i) => r.cells.map((c) => [c, i] as const)));
  const [tile, setTile] = useState<number | null>(null),
    [dir, setDir] = useState(0),
    [cursor, setCursor] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false),
    [hover, setHover] = useState<number | null>(null);
  const board = useRef<HTMLDivElement>(null);
  const emptyPress = useRef<number | null>(null);
  const gesture = useRef<{
    pointerId: number;
    x: number;
    y: number;
    tile: number;
    dir: number;
    moved: boolean;
    placed: boolean;
    offset: number;
    tap: 'select' | 'rotate' | 'flip';
  } | null>(null);
  const occupied = (c: number) => moves.find((m) => m.a === c || m.b === c);
  function place(t: number, c: number, d: number) {
    if (locked) return;
    const m = directed(p, t, c, d);
    if (!fits(p, moves, m)) {
      notify('That domino needs two adjacent empty cells.');
      return;
    }
    onMoves([...moves.filter((item) => item.tile !== t), m]);
    setTile(null);
    setCursor(null);
  }
  function rotatePlaced(m: Move, flipped = false, pivot = m.a) {
    if (locked) return;
    const next = flipped
      ? { ...m, a: m.b, b: m.a }
      : [1, 3]
          .flatMap((step) => {
            const d = (direction(p, m) + step) % 4;
            const aroundA = directed(p, m.tile, m.a, d);
            const aroundB = { ...m, a: directed(p, m.tile, m.b, (d + 2) % 4).b };
            return pivot === m.a ? [aroundA, aroundB] : [aroundB, aroundA];
          })
          .find((v) => fits(p, moves, v));
    if (!next) {
      notify('No room to rotate here. You can still flip this domino.');
      return;
    }
    onMoves(moves.map((v) => (v.tile === m.tile ? next : v)));
    setDir(direction(p, next));
    setTile(m.tile);
  }
  function turn(flip = false) {
    if (tile === null || locked) return;
    const placed = moves.find((m) => m.tile === tile);
    if (placed) rotatePlaced(placed, flip);
    else setDir((dir + (flip ? 2 : 1)) % 4);
  }
  function select(t: number, focus = false) {
    if (locked) return;
    setTile(t);
    setDir(0);
    if (focus) {
      const c =
        p.regions
          .flatMap((r) => r.cells)
          .sort((a, b) => a - b)
          .find((c) => !occupied(c)) ?? 0;
      setCursor(c);
      board.current?.focus();
    }
  }
  function cellAt(x: number, y: number) {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-cell]');
    return el ? Number(el.dataset.cell) : null;
  }
  function down(e: PointerEvent<HTMLElement>, t: number, m?: Move, c?: number) {
    if (locked || e.button !== 0 || !e.isPrimary || gesture.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const d = m ? direction(p, m) : tile === t ? dir : 0;
    const rect = e.currentTarget.getBoundingClientRect();
    const trailing = m
      ? c === Math.max(m.a, m.b)
      : d % 2 === 0
        ? e.clientX >= rect.left + rect.width / 2
        : e.clientY >= rect.top + rect.height / 2;
    gesture.current = {
      pointerId: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      tile: t,
      dir: d,
      moved: false,
      placed: !!m,
      offset: m && c === m.b ? m.b - m.a : 0,
      tap: !m && tile !== t ? 'select' : trailing ? 'flip' : 'rotate',
    };
    setTile(t);
    setDir(d);
  }
  function moving(e: PointerEvent) {
    const g = gesture.current;
    if (!g || g.pointerId !== e.pointerId) return;
    if (Math.hypot(e.clientX - g.x, e.clientY - g.y) > 5) {
      g.moved = true;
      setDragging(true);
      setDragPoint({ x: e.clientX, y: e.clientY });
      const c = cellAt(e.clientX, e.clientY);
      setHover(c === null ? null : c - g.offset);
    }
  }
  function up(e: PointerEvent) {
    const g = gesture.current;
    if (!g || g.pointerId !== e.pointerId) return;
    gesture.current = null;
    setDragging(false);
    setHover(null);
    const c = cellAt(e.clientX, e.clientY);
    if (g.moved && c !== null) place(g.tile, c - g.offset, g.dir);
    else if (
      g.moved &&
      g.placed &&
      document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-tray]')
    ) {
      onMoves(moves.filter((m) => m.tile !== g.tile));
      setTile(null);
    } else if (!g.moved && !locked && g.tap !== 'select') {
      const placed = moves.find((m) => m.tile === g.tile);
      if (placed) rotatePlaced(placed, g.tap === 'flip', placed.a + g.offset);
      else setDir((g.dir + (g.tap === 'flip' ? 2 : 1)) % 4);
    }
  }
  function keys(e: KeyboardEvent) {
    if (locked) return;
    const c = cursor ?? Math.min(...cellRegion.keys());
    const arrows = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'];
    const d = arrows.indexOf(e.key);
    if (d >= 0) {
      e.preventDefault();
      let n = directed(p, 0, c, d).b;
      while (n >= 0 && n < p.width * p.height && !cellRegion.has(n)) n = directed(p, 0, n, d).b;
      if (cellRegion.has(n)) setCursor(n);
      return;
    }
    if (e.key.toLowerCase() === 'r' || e.key.toLowerCase() === 'f') {
      e.preventDefault();
      turn(e.key.toLowerCase() === 'f');
      return;
    }
    const m = occupied(c);
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      if (m) {
        onMoves(moves.filter((v) => v.tile !== m.tile));
        setTile(null);
      }
      return;
    }
    if (e.key === 'Escape') {
      setTile(null);
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (tile !== null) place(tile, c, dir);
      else if (m) {
        setTile(m.tile);
        setDir(direction(p, m));
      }
    }
  }
  const [dragPoint, setDragPoint] = useState({ x: 0, y: 0 });
  const previewAnchor = dragging ? hover : cursor;
  const preview = tile !== null && previewAnchor !== null ? directed(p, tile, previewAnchor, dir) : null;
  const activeRules = p.regions;
  const guideLabel: Record<string, string> = {
    sum: 'Sum equals',
    lt: 'Sum below',
    gt: 'Sum above',
    equal: 'All equal',
    different: 'All different',
    free: 'Any value',
  };
  return (
    <div
      className="workspace"
      onPointerMove={moving}
      onPointerUp={up}
      onPointerDownCapture={(e) => {
        if (e.isPrimary) emptyPress.current = null;
      }}
      onPointerCancel={(e) => {
        if (!e.isPrimary) return;
        emptyPress.current = null;
        gesture.current = null;
        setDragging(false);
        setHover(null);
      }}
    >
      {dragging && tile !== null && (
        <div aria-hidden="true" className="drag-image" style={{ left: dragPoint.x, top: dragPoint.y }}>
          <Domino pair={p.tiles[tile]} dir={dir} />
        </div>
      )}
      <section className="board-panel panel">
        <div className="panel-heading">
          <h2>
            <Grid2X2 />
            Puzzle board
          </h2>
          <span className="clock">
            <Timer size={16} />
            {formatTime(game.elapsed)}
          </span>
        </div>
        <span className="sr-only" aria-live="polite">
          {cursor !== null && cellRegion.has(cursor)
            ? String.fromCharCode(65 + (cursor % p.width)) +
              (Math.floor(cursor / p.width) + 1) +
              ', ' +
              describe(p.regions[cellRegion.get(cursor)!].rule) +
              (values.has(cursor) ? ', ' + values.get(cursor) + ' pips' : ', empty') +
              (tile !== null
                ? ', domino ' +
                  p.tiles[tile].join(' and ') +
                  ', facing ' +
                  ['right', 'down', 'left', 'up'][dir]
                : '')
            : ''}
        </span>
        <div className="stage">
          <div className="stage-corners" />
          <div className="coordinate-board" style={{ '--w': p.width, '--h': p.height } as CSSProperties}>
            <div className="columns">
              {Array.from({ length: p.width }, (_, i) => (
                <span key={i}>{String.fromCharCode(65 + i)}</span>
              ))}
            </div>
            <div className="rows">
              {Array.from({ length: p.height }, (_, i) => (
                <span key={i}>{i + 1}</span>
              ))}
            </div>
            <div
              className="board"
              ref={board}
              tabIndex={0}
              role="group"
              aria-label="Puzzle board. Arrow keys move, R rotates, F flips, Enter places."
              onKeyDown={keys}
              onFocus={() => setCursor((c) => c ?? Math.min(...cellRegion.keys()))}
              onBlur={() => setCursor(null)}
            >
              {Array.from({ length: p.width * p.height }, (_, c) => {
                const i = cellRegion.get(c);
                if (i === undefined) return <span key={c} className="hole" />;
                const r = p.regions[i],
                  m = occupied(c),
                  status = feedback ? regionState(r, values) : 'open';
                const last = r.cells[r.cells.length - 1] === c;
                const linked = (dc: number) => r.cells.includes(c + dc);
                const edges = [
                  !linked(-p.width),
                  c % p.width === p.width - 1 || !linked(1),
                  !linked(p.width),
                  c % p.width === 0 || !linked(-1),
                ]
                  .map((b) => (b ? '2px' : '0px'))
                  .join(' ');
                const active = preview && (preview.a === c || preview.b === c);
                return (
                  <div
                    role="group"
                    data-cell={c}
                    title={m ? (c === Math.min(m.a, m.b) ? 'Tap to rotate' : 'Tap to flip') : undefined}
                    key={c}
                    aria-label={
                      String.fromCharCode(65 + (c % p.width)) +
                      (Math.floor(c / p.width) + 1) +
                      ', ' +
                      describe(r.rule) +
                      (m ? ', ' + values.get(c) + ' pips' : '')
                    }
                    className={
                      'cell region-' +
                      (i % 8) +
                      (cursor === c ? ' cursor' : '') +
                      (active ? ' preview' : '')
                    }
                    style={{ borderWidth: edges }}
                    onPointerDown={(e) => {
                      if (m) down(e, m.tile, m, c);
                      else if (e.isPrimary && e.button === 0) emptyPress.current = c;
                    }}
                    onClick={() => {
                      if (!m && tile !== null && emptyPress.current === c) place(tile, c, dir);
                      emptyPress.current = null;
                    }}
                  >
                    {!m && <i className="cell-cross" />}
                    {m && (
                      <span
                        className={
                          'board-half join-' +
                          direction(p, m) +
                          (m.a === c ? ' first' : ' second') +
                          (m.tile === tile ? ' picked' : '')
                        }
                      >
                        <Face n={values.get(c)!} />
                      </span>
                    )}
                    {last && (
                      <span className={'clue ' + status} title={describe(r.rule)}>
                        {clue(r.rule)}
                        {status === 'good' ? <Check /> : status === 'bad' ? <X /> : null}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
        <p className="tile-hint">
          Tap the left or top half to rotate. Tap the right or bottom half to flip.
        </p>
        <div className="board-tools">
          <button disabled={locked || game.index === 0} onClick={() => history(-1)}>
            <Undo2 />
            Undo
          </button>
          <button disabled={locked || game.index === game.moves.length - 1} onClick={() => history(1)}>
            <Redo2 />
            Redo
          </button>
          <button className="reset" disabled={locked || !moves.length} onClick={reset}>
            <RotateCcw />
            Reset
          </button>
        </div>
      </section>
      <aside className="right-rail">
        <section className="panel tray-panel" data-tray>
          <div className="panel-heading">
            <h2>
              <Grip />
              Domino tray
            </h2>
            <span className="count">{p.tiles.length - moves.length} left</span>
          </div>
          <div className="tray">
            {p.tiles.map((pair, t) => {
              const used = moves.some((m) => m.tile === t);
              return (
                <button
                  key={t}
                  disabled={used || locked}
                  aria-label={'Domino ' + (t + 1) + ', ' + pair.join(' and ')}
                  aria-pressed={tile === t}
                  className={'tile-slot' + (used ? ' used' : '') + (tile === t ? ' selected' : '')}
                  onPointerDown={(e) => down(e, t)}
                  onClick={(e) => {
                    if (!e.detail) select(t, true);
                  }}
                >
                  {used ? <Check size={20} /> : <Domino pair={pair} dir={t === tile ? dir : 0} />}
                </button>
              );
            })}
          </div>
          <div className="tray-tools">
            {tile === null ? (
              <span className="pick-hint">
                <Hand size={15} />
                Drag a domino or tap to select
              </span>
            ) : (
              <>
                <button disabled={locked} onClick={() => turn()}>
                  <RotateCw />
                  Rotate <kbd>R</kbd>
                </button>
                <button disabled={locked} onClick={() => turn(true)}>
                  <FlipHorizontal2 />
                  Flip <kbd>F</kbd>
                </button>
              </>
            )}
          </div>
          <div className="progress-block">
            <div>
              <span>Board coverage</span>
              <strong>
                {values.size} / {p.tiles.length * 2}
              </strong>
            </div>
            <progress value={values.size} max={p.tiles.length * 2} />
          </div>
        </section>
        <section className="panel guide">
          <div className="panel-heading">
            <h2>
              <BookOpen />
              Region guide
            </h2>
            <button className="text-button" onClick={help}>
              All rules <span>↗</span>
            </button>
          </div>
          <div className="guide-items">
            {activeRules.map((r) => {
              const i = p.regions.indexOf(r);
              return (
                <div key={i}>
                  <b className={'swatch region-' + (i % 8)}>{clue(r.rule)}</b>
                  {guideLabel[r.rule.kind]}
                  {r.rule.kind === 'sum' || r.rule.kind === 'lt' || r.rule.kind === 'gt'
                    ? ' ' + r.rule.target
                    : ''}
                </div>
              );
            })}
          </div>
        </section>
      </aside>
    </div>
  );
}
