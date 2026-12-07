import { isCancel, select } from '@clack/prompts';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

async function choose(message: string, choices: string[]) {
  if (choices.length === 1) return choices[0];
  const choice = await select({
    message,
    options: choices.map((value) => ({ value, label: value })),
  });
  if (isCancel(choice)) process.exit(130);
  return choice;
}

function getFrontends(scripts: Record<string, string>) {
  const frontends = new Map<string, string>();
  for (const name of Object.keys(scripts)) {
    if (name.startsWith('dev:')) frontends.set(name.slice(4), name);
  }
  if (!frontends.size && scripts.dev && scripts.dev !== scripts.headless) {
    frontends.set('browser', 'dev');
  }
  if (scripts.headless) frontends.set('headless', 'headless');
  return frontends;
}

async function runExample() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      frontend: { type: 'string' },
      headless: { type: 'boolean', short: 'h' },
    },
  });
  const usage = 'Usage: pnpm examples [<name>] [--frontend <name> | --headless]';
  if (positionals.length > 1) throw new Error(usage);

  let frontend = values.frontend === 'none' ? 'headless' : values.frontend;
  if (values.headless) {
    if (frontend !== undefined && frontend !== 'headless') {
      throw new Error('--headless cannot be combined with a browser frontend.');
    }
    frontend = 'headless';
  }

  const examplesDir = join(process.cwd(), 'examples');
  const examples = readdirSync(examplesDir)
    .filter((name) => existsSync(join(examplesDir, name, 'package.json')))
    .sort();

  if (!positionals.length && (!process.stdin.isTTY || !process.stdout.isTTY)) {
    console.log(['Available examples', ...examples, '', usage].join('\n'));
    return;
  }
  const example = positionals[0] ?? (await choose('Select an example', examples));
  if (!examples.includes(example)) throw new Error(`Example not found: ${example}`);

  const cwd = join(examplesDir, example);
  const { scripts } = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8')) as {
    scripts: Record<string, string>;
  };
  const frontends = getFrontends(scripts);
  if (!positionals.length && frontend === undefined) {
    frontend = await choose(`Select a frontend for ${example}`, [...frontends.keys()]);
  }
  const script = frontend === undefined ? 'dev' : frontends.get(frontend);
  if (!script) {
    throw new Error(
      `Unknown frontend "${frontend}" for ${example}. Choose ${[...frontends.keys()].join(', ')}.`
    );
  }

  const result = spawnSync('pnpm', ['run', script], {
    cwd,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}

runExample().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
