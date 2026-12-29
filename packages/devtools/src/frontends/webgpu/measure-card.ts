/** A line of a card. What it shares with the cards that lead to it only shows once it is unfolded. */
export interface CardRow {
  id: number;
  name: string;
  kind: 'own' | 'added' | 'removed' | 'shared';
}

/** Prefer to keep each word of a name together. */
function wrapName(name: string) {
  const lines: string[] = [];
  while (name.length > 17) {
    let end = 17;
    while (end > 0 && !/[A-Z_]/.test(name[end])) end--;
    if (!end) end = 17;
    lines.push(name.slice(0, end));
    name = name.slice(end);
  }
  return [...lines, name];
}

function measureRows(visible: CardRow[], truncated = false) {
  let width = 90;
  let top = 29;
  const rows = visible.map((row, i) => {
    const lines = wrapName(row.name);
    if (truncated && i === visible.length - 1) lines[lines.length - 1] += '...';
    const x = row.kind === 'own' ? 8 : 17;
    for (const line of lines) width = Math.max(width, x + line.length * 5.45 + 8);
    const y = top + 6.5;
    top += lines.length * 13;
    return { ...row, lines, x, y };
  });
  if (rows.length === 0) {
    width = 98;
    top += 13;
  }
  return { width, height: top + 5, rows };
}

/**
 * A preview and expansion show the same rows. Only expansion makes room in the graph, next to the room
 * of the folded card that it hangs from.
 */
export function measureCard(all: CardRow[], expanded: boolean) {
  const primary = all.filter(({ kind }) => kind !== 'shared');
  const preview = primary.slice(0, 3);
  const folded = measureRows(preview, primary.length > preview.length);
  const hidden = all.length - preview.length;
  if (hidden === 0) return { ...folded, folded, full: null, more: null };

  const full = measureRows(all);
  const more = { expanded, hidden, size: 12, inset: 3 };
  if (!expanded) return { ...folded, folded, full, more };
  return { ...full, width: Math.max(folded.width, full.width), folded, full: null, more };
}
