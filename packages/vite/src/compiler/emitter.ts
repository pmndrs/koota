import type MagicString from 'magic-string';
import type { Emitter } from './types.ts';

export function createEmitter(output: MagicString, prefix: string): Emitter {
  const lifted = new Map<string, string>();
  const helpers = new Set<string>();
  const edits: (() => void)[] = [];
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
    last(edit) {
      edits.push(edit);
    },
    finish() {
      for (const edit of edits) edit();
      if (helpers.size) {
        const names = [...helpers].map((name) => `${name} as ${prefix}${name}`);
        output.prepend(`import { ${names.join(', ')} } from "koota";\n`);
      }
    },
  };
}
