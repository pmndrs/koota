import { globSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { transform } from 'lightningcss';
import type { Plugin } from 'rolldown';

const SUFFIX = '?koota-css-module';
const ADD_CSS = '\0koota-add-css';

/**
 * Bundles CSS modules into the JS output so the devtools ship as plain JS with no stylesheet for
 * consumers to wire up. Each is minified, and added to the document when the bundle loads.
 *
 * A class is named by the number of its module among all below the root, as in `k3-row`. Classes
 * come as exports of their own instead of an object, so one ends up in the code as just its name.
 *
 * tsdown and rolldown reserve .css ids for their own stylesheet pipelines, so the resolved id
 * carries a suffix that keeps those from seeing these files.
 */
export function inlineCssModules(root: string): Plugin {
  const files = globSync(join(root, '**/*.module.css')).sort();
  return {
    name: 'koota:inline-css-modules',
    resolveId: {
      order: 'pre',
      filter: { id: [/\.module\.css$/, new RegExp(ADD_CSS)] },
      handler(source, importer) {
        if (source === ADD_CSS) return source;
        if (!importer) return null;
        return { id: resolve(dirname(importer), source) + SUFFIX, moduleSideEffects: true };
      },
    },
    load: {
      order: 'pre',
      filter: { id: [/\?koota-css-module$/, new RegExp(ADD_CSS)] },
      async handler(id) {
        if (id === ADD_CSS) {
          return `export function addCss(css) {
            if (typeof document === 'undefined') return;
            const style = document.createElement('style');
            style.textContent = css;
            document.head.append(style);
          }`;
        }

        const filename = id.slice(0, -SUFFIX.length);
        const { code, exports } = transform({
          filename,
          code: await readFile(filename),
          minify: true,
          // A container is named in one module and asked about in others.
          cssModules: { pattern: `k${files.indexOf(filename)}-[local]`, container: false },
        });
        const names = Object.entries(exports!).map(([local, { name }]) => ({ local, name }));
        return {
          code: [
            `import { addCss } from ${JSON.stringify(ADD_CSS)};`,
            `addCss(${JSON.stringify(code.toString())});`,
            ...names.map(({ name }, i) => `const c${i} = ${JSON.stringify(name)};`),
            `export { ${names.map(({ local }, i) => `c${i} as ${toCamelCase(local)}`).join(', ')} };`,
          ].join('\n'),
          moduleType: 'js',
        };
      },
    },
    transform: {
      order: 'pre',
      filter: { code: /\.module\.css'/ },
      handler: (code) =>
        code.replace(/import (\w+) from ('.+\.module\.css')/g, 'import * as $1 from $2'),
    },
  };
}

function toCamelCase(name: string) {
  return name.replace(/-+(\w)/g, (_, letter: string) => letter.toUpperCase());
}
