export function Mark() {
  return (
    <span className="mark" aria-hidden="true">
      <i />
      <b />
    </span>
  );
}
export function IntroHelp() {
  return (
    <>
      <p>
        Cover every colored cell with the dominoes in your tray. The pips inside each region must match
        its badge.
      </p>
      <div className="rule-list">
        {[
          ['12', 'Pips add up to 12'],
          ['<5', 'Pips add up to less than 5'],
          ['>8', 'Pips add up to more than 8'],
          ['=', 'Every value matches'],
          ['≠', 'Every value is different'],
          ['✦', 'Any values work'],
        ].map(([a, b], i) => (
          <div key={a}>
            <b className={'swatch region-' + i}>{a}</b>
            {b}
          </div>
        ))}
      </div>
      <h3>Moving dominoes</h3>
      <p>
        Drag a domino onto the board, or select it and tap an empty cell. On a placed domino or a
        selected tray domino, tap the left or top half to rotate. Tap the right or bottom half to swap
        its ends. Drag a placed domino back to the tray to remove it.
      </p>
      <p>
        With a keyboard, Tab to a domino and press Enter. Move with the arrow keys, rotate with R, flip
        with F, and place with Enter. Delete removes the domino at the cursor.
      </p>
    </>
  );
}
