/** Puts text in place of the code from start to end. An insertion starts and ends at one offset. */
export type Edit = { start: number; end: number; text: string };

/**
 * Applies edits and builds the source map from the result back to the code. Edits must not overlap.
 * Insertions at one offset keep their order and come before a replacement that starts there.
 *
 * Every kept character is mapped, so a later transform or a debugger can find its exact column.
 * Replacement text maps to the start of the code it replaced. Inserted text has no mapping.
 */
export function applyEdits(code: string, edits: Edit[]) {
  let output = '';
  let offset = 0;
  let line = 0;
  let column = 0;
  let outputColumn = 0;
  let segments: string[] = [];
  const lines = [segments];
  // A segment holds its distance from the previous one. The output column starts over on each line.
  let mappedLine = 0;
  let mappedColumn = 0;
  let mappedOutputColumn = 0;

  function addSegment() {
    segments.push(
      encode(outputColumn - mappedOutputColumn) +
        encode(0) +
        encode(line - mappedLine) +
        encode(column - mappedColumn)
    );
    mappedLine = line;
    mappedColumn = column;
    mappedOutputColumn = outputColumn;
  }

  function breakLine() {
    lines.push((segments = []));
    outputColumn = mappedOutputColumn = 0;
  }

  function advance(end: number, keep: boolean) {
    if (keep) output += code.slice(offset, end);
    for (; offset < end; offset++) {
      if (code[offset] === '\n') {
        if (keep) breakLine();
        line++;
        column = 0;
      } else {
        if (keep) {
          addSegment();
          outputColumn++;
        }
        column++;
      }
    }
  }

  for (const { start, end, text } of edits.toSorted((a, b) => a.start - b.start || a.end - b.end)) {
    advance(start, true);
    output += text;
    for (const [i, part] of text.split('\n').entries()) {
      if (i > 0) breakLine();
      if (part && end > start) addSegment();
      outputColumn += part.length;
    }
    advance(end, false);
  }
  advance(code.length, true);

  return {
    code: output,
    map: {
      version: 3,
      names: [],
      sources: [''],
      mappings: lines.map((segments) => segments.join(',')).join(';'),
    },
  };
}

/** Encodes a number as the base64 VLQ that source maps use, with the sign in the lowest bit. */
function encode(value: number) {
  let rest = value < 0 ? (-value << 1) | 1 : value << 1;
  let text = '';
  do {
    const digit = rest & 31;
    rest >>>= 5;
    text += 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'[
      rest ? digit | 32 : digit
    ];
  } while (rest);
  return text;
}
