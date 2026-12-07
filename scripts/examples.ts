import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

function runExample() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      frontend: { type: 'string' },
      headless: { type: 'boolean', short: 'h' },
    },
  });
  if (positionals.length !== 1) {
    throw new Error('Usage: pnpm examples <name> [--frontend <name>|-h|--headless]');
  }
  if (values.headless && values.frontend !== undefined && values.frontend !== 'none') {
    throw new Error('--headless requires --frontend none when both are supplied.');
  }

  const [example] = positionals;
  const examplesDir = join(process.cwd(), 'examples');
  const cwd = join(examplesDir, example);
  const manifest = join(cwd, 'package.json');
  if (!readdirSync(examplesDir).includes(example) || !existsSync(manifest)) {
    throw new Error(`Example not found: ${example}`);
  }

  const { scripts } = JSON.parse(readFileSync(manifest, 'utf8')) as {
    scripts: Record<string, string>;
  };
  const frontend = values.headless ? 'none' : values.frontend;
  let script = 'dev';
  if (frontend !== undefined) {
    script = frontend === 'none' ? 'headless' : `dev:${frontend}`;
    if (!Object.hasOwn(scripts, script)) {
      const choices = Object.keys(scripts)
        .filter((name) => name.startsWith('dev:'))
        .map((name) => name.slice(4));
      if (scripts.headless) choices.push('none');
      throw new Error(
        choices.length
          ? `Unknown frontend "${frontend}" for ${example}. Choose ${choices.join(', ')}.`
          : `${example} has no selectable frontends. Run pnpm examples ${example}.`
      );
    }
  }

  const result = spawnSync('pnpm', ['run', script], {
    cwd,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}

try {
  runExample();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
