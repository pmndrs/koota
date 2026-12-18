import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { buildWorld } from '../src/build/index.ts';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'koota-world-'));
const source = path.resolve(import.meta.dirname, 'world');

afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

it(
  'rejects a module whose stack and statics would overlap world data',
  { timeout: 120_000 },
  async () => {
    await expect(buildWorld(root, { source, stack: 2 << 20 })).rejects.toThrow(
      /stack and statics take \d+ bytes and 1048576 bytes are reserved/
    );
  }
);

it('rejects a file whose name is a Rust keyword before it compiles anything', async () => {
  const source = path.join(root, 'keyword');
  fs.mkdirSync(source, { recursive: true });
  fs.writeFileSync(path.join(source, 'type.rs'), '');

  await expect(buildWorld(root, { source })).rejects.toThrow(/type is a keyword/);
});

it(
  'keeps the previous Wasm file for one build and counts loader changes',
  { timeout: 120_000 },
  async () => {
    const app = path.join(root, 'sequence');
    const file = path.join(app, 'src/value.rs');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const write = (value: number) =>
      fs.writeFileSync(
        file,
        `use koota::prelude::*;\n#[derive(Trait)]\npub struct Value { pub x: f32 }\n#[system]\npub fn bump(mut values: Query<&mut Value>) {\n    values.each(|value| value.x += ${value}.0);\n}\n`
      );
    const generated = path.join(app, '.world/gen');
    const wasmFiles = () => fs.readdirSync(generated).filter((name) => name.endsWith('.wasm'));
    const sequence = () =>
      Number(/sequence: (\d+)/.exec(fs.readFileSync(path.join(generated, 'module.js'), 'utf8'))![1]);

    write(1);
    const first = path.basename((await buildWorld(app, {})).wasm);
    expect(sequence()).toBe(1);

    // Building the same sources again changes nothing.
    expect((await buildWorld(app, {})).changed).toEqual([]);
    expect(sequence()).toBe(1);

    write(2);
    const second = path.basename((await buildWorld(app, {})).wasm);
    expect(wasmFiles().sort()).toEqual([first, second].sort());
    expect(sequence()).toBe(2);

    write(3);
    const third = path.basename((await buildWorld(app, {})).wasm);
    expect(wasmFiles().sort()).toEqual([second, third].sort());
    expect(sequence()).toBe(3);
  }
);
