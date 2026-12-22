/**
 * Source for a loop over a range of rows, which it goes through in blocks.
 *
 * A walk that is still cold when it meets many rows is compiled by V8 in the middle of its loop, and
 * V8 can go on entering that code for hundreds of walks before it compiles the whole function. Code
 * entered in the middle of a loop over rows repeats the checks and loads of the run on each row,
 * which takes twice as long. With blocks V8 enters between two of them, so the loop over the rows
 * of a block always starts from its first.
 *
 * The first row of a block can be stepped before the loop. A callback that reads a const, a let or
 * an import from outside carries a check for an unset variable, and with it in the loop V8 repeats
 * every check and load of the run on each row. A step ahead of the loop lets V8 drop them.
 */
export function compileRowBlocks(
  row: string,
  start: string,
  limit: string,
  body: string,
  stepped = false
) {
  return `for (var at = ${start}; at < ${limit}; at = stop) {
        var stop = ${limit} - at > 1024 ? (at + 1024) | 0 : ${limit};
        ${stepped ? `var ${row} = at;\n        ${body}` : ''}
        for (${stepped ? '' : 'var '}${row} = ${stepped ? '(at + 1) | 0' : 'at'}; ${row} < stop; ${row} = (${row} + 1) | 0) {
          ${body}
        }
      }`;
}
