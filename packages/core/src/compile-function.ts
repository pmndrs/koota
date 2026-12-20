/** The Function constructor does not inherit strict mode from the module. */
export function compileFunction(...args: [...params: string[], body: string]) {
  const body = args.pop();
  return new Function(...args, `'use strict';\n${body}`);
}
