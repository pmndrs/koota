import type MagicString from 'magic-string';
import type { Emitter } from './types.ts';

export function createEmitter(output: MagicString, prefix: string): Emitter {
  const lifted = new Map<string, string>();
  const helpers = new Set<string>();
  const runtime = new Set<string>();
  const edits: (() => void)[] = [];
  const slots = new Set<number>();
  let sequence = 0;
  return {
    output,
    prefix,
    text: (node) => output.original.slice(node.start, node.end),
    name: () => prefix + sequence++,
    helper(name) {
      helpers.add(name);
      return prefix + name;
    },
    core(name) {
      runtime.add(name);
      return prefix + name;
    },
    lift(start, value, site, lazy = false) {
      const key = `${lazy ? start : ''} ${site ?? ''} ${value}`;
      let name = lifted.get(key);
      if (!name) {
        name = prefix + sequence++;
        if (lazy) {
          output.appendLeft(start, `\nvar ${name};\n`);
          name = `(${name} ??= ${value})`;
        } else output.appendLeft(start, `\nconst ${name} = ${value};\n`);
        lifted.set(key, name);
      }
      return name;
    },
    declare(start, value) {
      let name = lifted.get(value);
      if (!name) {
        name = prefix + sequence++;
        const make = `${name}Make`;
        const given = `...${prefix}Given`;
        output.appendLeft(
          start,
          `\nfunction ${make}() { return ${value}; }\nfunction ${name}(${given}) { return ${make}()(${given}); }\n${name} = ${make}();\n`
        );
        lifted.set(value, name);
      }
      return name;
    },
    wrap(params, body) {
      const code = `(${params}) { return ${body}; }`;
      let name = lifted.get(code);
      if (!name) {
        name = prefix + sequence++;
        output.append(`\nfunction ${name}${code}\n`);
        lifted.set(code, name);
      }
      return name;
    },
    slot(start) {
      // It goes ahead of what a statement that starts there was given.
      if (!slots.has(start)) output.prependLeft(start, `var ${prefix}Slot;\n`);
      slots.add(start);
      return `${prefix}Slot`;
    },
    last(edit) {
      edits.push(edit);
    },
    finish() {
      for (const edit of edits) edit();
      for (const [names, source] of [
        [runtime, 'koota/compiler'],
        [helpers, 'koota'],
      ] as const) {
        if (!names.size) continue;
        const list = [...names].map((name) => `${name} as ${prefix}${name}`);
        output.prepend(`import { ${list.join(', ')} } from "${source}";\n`);
      }
    },
  };
}
