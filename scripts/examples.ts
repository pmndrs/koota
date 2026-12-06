import { execSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const headlessOptions = ['-h', '--headless'];
const unknownOption = args.find((arg) => arg.startsWith('-') && !headlessOptions.includes(arg));

if (unknownOption) {
  console.error(`Unknown option: ${unknownOption}`);
  process.exit(1);
}

const example = args.find((arg) => !arg.startsWith('-'));
if (!example) {
  console.error('Usage: pnpm examples <name> [-h|--headless]');
  process.exit(1);
}

const examplesDir = join(process.cwd(), 'examples');
const entries = readdirSync(examplesDir, { withFileTypes: true });
if (!entries.some((entry) => entry.name === example && entry.isDirectory())) {
  console.error(`Example not found: ${example}`);
  process.exit(1);
}

const script = headlessOptions.some((option) => args.includes(option)) ? 'headless' : 'dev';
execSync(`pnpm run ${script}`, {
  cwd: join(examplesDir, example),
  stdio: 'inherit',
});
