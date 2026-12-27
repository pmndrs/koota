/**
 * With a mounted list, the cost of an edit should follow how many listeners it wakes.
 * Thousands of idle listeners should add little work.
 *
 * Dimensions: light and cold data, uniform and steady traits, no links, headless and reactive.
 * Axes tested: projection, from headless to reactive, with subscriptions that stay.
 *
 * This is the plain app with Koota as its state. A list shows every file, and each row follows
 * its file the way the framework hooks do, with useTrait for the file and its progress and useHas
 * for its two flags. A footer counts the selection with a query. At the app size there are 512
 * files and 4,096 listeners.
 *
 * Little happens in a frame. It edits 4 files, moves the selection off 2 files and onto 2 others,
 * advances the 16 files that are syncing with a walk, and has 1 file finish while another starts.
 * 27 listeners hear of it, which is under 1 in 100.
 *
 * The simulation and the world are the same in both rows, and nothing is mounted or unmounted
 * while it is measured. The difference to the headless row is what it costs to have the
 * subscriptions in place, and card table covers subscriptions that come and go.
 *
 * No framework runs here. A view is a plain object, so this is the part Koota pays for.
 */
import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, system } from 'koota';
import { COUNT } from '../../size';
import { warmTraits } from '../../warm-traits';
import { warmWalks } from '../../warm-walks';
import { File, IsSelected, IsSyncing, Progress } from './traits';

// Every count below is a share of the bench size.
const MASK = COUNT - 1;

type State = ReturnType<typeof createList>;

// Odd strides spread each kind of change over the list
const edit = system((_, state: State) => {
  const { files, frames } = state;
  for (let i = 0; i < COUNT / 128; i++) {
    const file = files[(frames * 7 + i * 131) & MASK];
    file.set(File, { size: file.get(File)!.size + 1 });
  }
});

const select = system((_, state: State) => {
  const { files, frames } = state;
  for (let i = 0; i < COUNT / 256; i++) {
    files[((frames - 1) * 5 + i * 257) & MASK].remove(IsSelected);
    files[(frames * 5 + i * 257) & MASK].add(IsSelected);
  }
});

const sync = system((world, state: State) => {
  const { files, frames } = state;
  // Steps are eighths, which add without rounding
  world.query(Progress, IsSyncing).each((progress) => {
    progress.value += 0.125;
  });
  files[frames & MASK].remove(IsSyncing);
  const next = files[(frames + COUNT / 32) & MASK];
  next.set(Progress, { value: 0 });
  next.add(IsSyncing);
});

const frame = system((world, state: State) => {
  edit(world, state);
  select(world, state);
  sync(world, state);
  state.frames = (state.frames + 1) & 0xffff;
});

function createList(frontEnd: 'headless' | 'reactive') {
  const world = createWorld();
  const files = Array.from({ length: COUNT }, (_, i) =>
    world.spawn(File({ name: 'file', size: i }), Progress)
  );
  const views = files.map((_, i) => ({ size: i, progress: 0, isSelected: false, isSyncing: false }));
  const state = { world, frontEnd, files, views, selectedCount: 0, frames: 0 };

  if (frontEnd === 'reactive') {
    files.forEach((file, i) => {
      const view = views[i];
      const refreshFile = world.whenSettled(() => {
        if (world.has(file)) view.size = file.get(File)!.size;
      });
      const refreshProgress = world.whenSettled(() => {
        if (world.has(file)) view.progress = file.get(Progress)!.value;
      });
      const refreshSelected = world.whenSettled(() => {
        view.isSelected = world.has(file) && file.has(IsSelected);
      });
      const refreshSyncing = world.whenSettled(() => {
        view.isSyncing = world.has(file) && file.has(IsSyncing);
      });
      file.onChange(File, refreshFile);
      file.onRemove(File, refreshFile);
      file.onChange(Progress, refreshProgress);
      file.onRemove(Progress, refreshProgress);
      file.onAdd(IsSelected, refreshSelected);
      file.onRemove(IsSelected, refreshSelected);
      file.onAdd(IsSyncing, refreshSyncing);
      file.onRemove(IsSyncing, refreshSyncing);
    });
    world.onEnter([IsSelected], () => state.selectedCount++);
    world.onExit([IsSelected], () => state.selectedCount--);
  }

  // The files that sync are a window that slides one file a frame.
  for (let i = 0; i < COUNT / 32; i++) files[i].add(IsSyncing);
  return state;
}

function checksum({ files }: State) {
  let sum = 0;
  files.forEach((file, i) => {
    sum += file.get(File)!.size + file.get(Progress)!.value * (i + 1);
    if (file.has(IsSelected)) sum += i;
  });
  return sum;
}

/** Everything on screen must match the world. */
function check({ world, frontEnd, files, views, selectedCount }: State) {
  assert.equal(world.query(IsSyncing).length, COUNT / 32);
  assert.equal(world.query(IsSelected).length, COUNT / 256);
  if (frontEnd === 'headless') return COUNT;
  assert.equal(selectedCount, COUNT / 256);
  files.forEach((file, i) => {
    assert.equal(views[i], {
      size: file.get(File)!.size,
      progress: file.get(Progress)!.value,
      isSelected: file.has(IsSelected),
      isSyncing: file.has(IsSyncing),
    });
  });
  return COUNT;
}

group(`cold ui ${COUNT} @cold-ui @projection @cold`, () => {
  for (const frontEnd of ['headless', 'reactive'] as const) {
    bench(frontEnd, { baseline: frontEnd === 'headless' }, function* () {
      warmWalks();
      warmTraits();
      const state = createList(frontEnd);
      const { world } = state;
      for (let i = 0; i < 96; i++) frame(world, state);
      assert.equal(checksum(state), COUNT === 512 ? 142647 : 136605344);
      yield { step: () => frame(world, state), snapshot: () => check(state) };
      world.destroy();
    });
  }
});
