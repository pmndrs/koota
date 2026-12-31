#![allow(dead_code)]
//! scenarios/cold-ui. Variants: `headless`, `reactive`.
#[path = "../harness.rs"]
mod harness;

const SPEC: harness::Spec = harness::Spec {
    setup: 96,
    pinned: |_, count| Some(if count == 512 { 142647. } else { 136605344. }),
    decimals: None,
};

/// The side of the frame that no engine owns: which files change this frame.
struct Plan {
    count: usize,
    frames: usize,
}

impl Plan {
    /// The files edited this frame.
    fn edit(&self, mut edit: impl FnMut(usize)) {
        for i in 0..self.count / 128 {
            edit((self.frames * 7 + i * 131) & (self.count - 1));
        }
    }

    /// The files that leave the selection this frame, each with the file that joins it.
    fn select(&self, mut swap: impl FnMut(usize, usize)) {
        let mask = self.count - 1;
        for i in 0..self.count / 256 {
            let left = harness::wrap((self.frames as isize - 1) * 5 + (i * 257) as isize, mask);
            swap(left, (self.frames * 5 + i * 257) & mask);
        }
    }

    /// The file that finishes syncing this frame and the file that starts.
    fn window(&self) -> (usize, usize) {
        let mask = self.count - 1;
        (self.frames & mask, (self.frames + self.count / 32) & mask)
    }

    fn advance(&mut self) {
        self.frames = (self.frames + 1) & 0xffff;
    }
}

mod bevy {
    use crate::Plan;
    use bevy_ecs::prelude::*;
    use bevy_ecs::world::DeferredWorld;

    #[derive(Component)]
    struct File {
        name: &'static str,
        size: f64,
    }
    #[derive(Component)]
    struct Progress(f64);
    /// A flag that comes and goes is kept in a sparse set, so a change of it moves no row.
    #[derive(Component)]
    #[component(storage = "SparseSet")]
    struct IsSelected;
    #[derive(Component)]
    #[component(storage = "SparseSet")]
    struct IsSyncing;

    /// What the list shows of a file. The row of a file is on the file.
    #[derive(Component, PartialEq, Debug)]
    struct View {
        size: f64,
        progress: f64,
        is_selected: bool,
        is_syncing: bool,
    }
    /// What the footer shows.
    #[derive(Resource)]
    struct Selected(f64);
    // Bevy has no event for a write, so the reactive front end is told of each by one of these.
    #[derive(EntityEvent)]
    struct Edited {
        entity: Entity,
    }
    #[derive(EntityEvent)]
    struct Advanced {
        entity: Entity,
    }

    pub struct Sim {
        world: World,
        plan: Plan,
        reactive: bool,
        files: Vec<Entity>,
        sizes: QueryState<&'static mut File>,
        syncing: QueryState<(Entity, &'static mut Progress), With<IsSyncing>>,
        /// The files whose progress a walk wrote, which are announced after it.
        written: Vec<Entity>,
    }

    fn show_size(entity: Entity, mut world: DeferredWorld) {
        let size = world.get::<File>(entity).unwrap().size;
        if let Some(mut view) = world.get_mut::<View>(entity) {
            view.size = size;
        }
    }

    fn show_progress(entity: Entity, mut world: DeferredWorld) {
        let progress = world.get::<Progress>(entity).unwrap().0;
        if let Some(mut view) = world.get_mut::<View>(entity) {
            view.progress = progress;
        }
    }

    /// Follows every file with eight observers of its own, as the scenario subscribes to it, and the
    /// selection with two for the footer.
    fn follow(world: &mut World, files: &[Entity]) {
        for &file in files {
            world
                .entity_mut(file)
                .observe(|on: On<Edited>, world: DeferredWorld| {
                    show_size(on.entity, world);
                })
                .observe(|on: On<Remove<File>>, world: DeferredWorld| {
                    show_size(on.entity, world);
                })
                .observe(|on: On<Advanced>, world: DeferredWorld| {
                    show_progress(on.entity, world);
                })
                .observe(|on: On<Remove<Progress>>, world: DeferredWorld| {
                    show_progress(on.entity, world);
                })
                .observe(|on: On<Add<IsSelected>>, mut world: DeferredWorld| {
                    if let Some(mut view) = world.get_mut::<View>(on.entity) {
                        view.is_selected = true;
                    }
                })
                .observe(|on: On<Remove<IsSelected>>, mut world: DeferredWorld| {
                    if let Some(mut view) = world.get_mut::<View>(on.entity) {
                        view.is_selected = false;
                    }
                })
                .observe(|on: On<Add<IsSyncing>>, mut world: DeferredWorld| {
                    if let Some(mut view) = world.get_mut::<View>(on.entity) {
                        view.is_syncing = true;
                    }
                })
                .observe(|on: On<Remove<IsSyncing>>, mut world: DeferredWorld| {
                    if let Some(mut view) = world.get_mut::<View>(on.entity) {
                        view.is_syncing = false;
                    }
                });
        }
        world.add_observer(|_: On<Add<IsSelected>>, mut selected: ResMut<Selected>| {
            selected.0 += 1.;
        });
        world.add_observer(
            |_: On<Remove<IsSelected>>, mut selected: ResMut<Selected>| {
                selected.0 -= 1.;
            },
        );
    }

    impl crate::harness::Sim for Sim {
        fn new(count: usize, variant: &str) -> Self {
            let reactive = variant == "reactive";
            let mut world = World::new();
            let files: Vec<Entity> = (0..count)
                .map(|i| {
                    let size = i as f64;
                    let file = (File { name: "file", size }, Progress(0.));
                    if reactive {
                        let view = View {
                            size,
                            progress: 0.,
                            is_selected: false,
                            is_syncing: false,
                        };
                        world.spawn((file, view)).id()
                    } else {
                        world.spawn(file).id()
                    }
                })
                .collect();
            if reactive {
                world.insert_resource(Selected(0.));
                follow(&mut world, &files);
            }
            for &file in &files[..count / 32] {
                world.entity_mut(file).insert(IsSyncing);
            }
            Self {
                sizes: world.query(),
                syncing: world.query_filtered(),
                written: Vec::new(),
                world,
                plan: Plan { count, frames: 0 },
                reactive,
                files,
            }
        }

        fn frame(&mut self) {
            let Self {
                world, plan, files, ..
            } = self;
            plan.edit(|index| {
                let entity = files[index];
                self.sizes.get_mut(world, entity).unwrap().size += 1.;
                if self.reactive {
                    world.trigger(Edited { entity });
                }
            });
            plan.select(|left, joined| {
                world.entity_mut(files[left]).remove::<IsSelected>();
                world.entity_mut(files[joined]).insert(IsSelected);
            });
            for (file, mut progress) in self.syncing.iter_mut(world) {
                progress.0 += 0.125;
                if self.reactive {
                    self.written.push(file);
                }
            }
            for entity in self.written.drain(..) {
                world.trigger(Advanced { entity });
            }
            let (finished, started) = plan.window();
            world.entity_mut(files[finished]).remove::<IsSyncing>();
            let mut next = world.entity_mut(files[started]);
            next.get_mut::<Progress>().unwrap().0 = 0.;
            next.insert(IsSyncing);
            if self.reactive {
                let entity = files[started];
                world.trigger(Advanced { entity });
            }
            plan.advance();
            world.clear_trackers();
        }

        fn checksum(&mut self) -> Vec<f64> {
            let mut sum = 0.;
            for (i, &file) in self.files.iter().enumerate() {
                let file = self.world.entity(file);
                let progress = file.get::<Progress>().unwrap().0;
                sum += file.get::<File>().unwrap().size + progress * (i + 1) as f64;
                if file.contains::<IsSelected>() {
                    sum += i as f64;
                }
            }
            vec![sum]
        }

        fn check(&mut self) {
            let count = self.files.len();
            let syncing = self
                .world
                .query_filtered::<(), With<IsSyncing>>()
                .iter(&self.world)
                .count();
            assert_eq!(syncing, count / 32);
            let selected = self
                .world
                .query_filtered::<(), With<IsSelected>>()
                .iter(&self.world)
                .count();
            assert_eq!(selected, count / 256);
            if !self.reactive {
                return;
            }
            assert_eq!(self.world.resource::<Selected>().0, (count / 256) as f64);
            for &file in &self.files {
                let file = self.world.entity(file);
                let shown = View {
                    size: file.get::<File>().unwrap().size,
                    progress: file.get::<Progress>().unwrap().0,
                    is_selected: file.contains::<IsSelected>(),
                    is_syncing: file.contains::<IsSyncing>(),
                };
                assert_eq!(*file.get::<View>().unwrap(), shown);
            }
        }
    }
}

mod flecs {
    use crate::Plan;
    use crate::harness::spawn;
    use flecs_ecs::prelude::*;
    use std::cell::Cell;
    use std::rc::Rc;

    #[derive(Component)]
    struct File {
        name: &'static str,
        size: f64,
    }
    #[derive(Component)]
    struct Progress(f64);
    /// No walk asks for the selection, so it stays out of the tables and a change of it moves no
    /// row.
    #[derive(Component)]
    #[flecs(traits(DontFragment))]
    struct IsSelected;
    #[derive(Component)]
    struct IsSyncing;

    /// What the list shows of a file. The row of a file is on the file.
    #[derive(Component, PartialEq, Debug)]
    struct View {
        size: f64,
        progress: f64,
        is_selected: bool,
        is_syncing: bool,
    }

    type Listener = Box<dyn Fn(EntityView) + Send + Sync>;

    /// The listeners a file holds, by the change they wait for. Flecs tries every observer of a
    /// component on each of its events, also one that watches a single entity. So one observer for
    /// each kind of change calls the listeners of the file it happened to.
    #[derive(Component)]
    struct Listeners(Box<[Vec<Listener>; 8]>);
    const EDITED: usize = 0;
    const FILE_GONE: usize = 1;
    const ADVANCED: usize = 2;
    const PROGRESS_GONE: usize = 3;
    const SELECTED: usize = 4;
    const DESELECTED: usize = 5;
    const STARTED: usize = 6;
    const FINISHED: usize = 7;

    fn call(file: EntityView, change: usize) {
        file.try_get::<&Listeners>(|listeners| {
            for listener in &listeners.0[change] {
                listener(file);
            }
        });
    }

    pub struct Sim {
        plan: Plan,
        reactive: bool,
        files: Vec<Entity>,
        /// What the footer shows.
        selected: Rc<Cell<f64>>,
        syncing: Query<&'static mut Progress>,
        world: World,
    }

    /// Follows every file with eight listeners of its own, as the scenario subscribes to it, and the
    /// selection with two observers for the footer.
    fn follow(world: &World, files: &[Entity], selected: &Rc<Cell<f64>>) {
        let show_size = |file: EntityView| {
            file.get::<(&File, &mut View)>(|(file, view)| view.size = file.size);
        };
        let show_progress = |file: EntityView| {
            file.get::<(&Progress, &mut View)>(|(progress, view)| view.progress = progress.0);
        };
        for &file in files {
            let mut listeners = Listeners(Default::default());
            let mut listen = |change: usize, listener: Listener| listeners.0[change].push(listener);
            listen(EDITED, Box::new(show_size));
            listen(FILE_GONE, Box::new(show_size));
            listen(ADVANCED, Box::new(show_progress));
            listen(PROGRESS_GONE, Box::new(show_progress));
            for (change, shown) in [(SELECTED, true), (DESELECTED, false)] {
                let show = move |file: EntityView| {
                    file.get::<&mut View>(|view| view.is_selected = shown);
                };
                listen(change, Box::new(show));
            }
            for (change, shown) in [(STARTED, true), (FINISHED, false)] {
                let show = move |file: EntityView| {
                    file.get::<&mut View>(|view| view.is_syncing = shown);
                };
                listen(change, Box::new(show));
            }
            world.entity_from_id(file).set(listeners);
        }
        world
            .observer::<flecs::OnSet, &File>()
            .each_entity(|file, _| call(file, EDITED));
        world
            .observer::<flecs::OnRemove, &File>()
            .each_entity(|file, _| call(file, FILE_GONE));
        world
            .observer::<flecs::OnSet, &Progress>()
            .each_entity(|file, _| call(file, ADVANCED));
        world
            .observer::<flecs::OnRemove, &Progress>()
            .each_entity(|file, _| call(file, PROGRESS_GONE));
        world
            .observer::<flecs::OnAdd, ()>()
            .with(IsSelected::id())
            .each_entity(|file, _| call(file, SELECTED));
        world
            .observer::<flecs::OnRemove, ()>()
            .with(IsSelected::id())
            .each_entity(|file, _| call(file, DESELECTED));
        world
            .observer::<flecs::OnAdd, ()>()
            .with(IsSyncing::id())
            .each_entity(|file, _| call(file, STARTED));
        world
            .observer::<flecs::OnRemove, ()>()
            .with(IsSyncing::id())
            .each_entity(|file, _| call(file, FINISHED));
        let count = selected.clone();
        world
            .observer::<flecs::OnAdd, ()>()
            .with(IsSelected::id())
            .each_entity(move |_, _| count.set(count.get() + 1.));
        let count = selected.clone();
        world
            .observer::<flecs::OnRemove, ()>()
            .with(IsSelected::id())
            .each_entity(move |_, _| count.set(count.get() - 1.));
    }

    impl crate::harness::Sim for Sim {
        fn new(count: usize, variant: &str) -> Self {
            let reactive = variant == "reactive";
            let world = World::new();
            let files: Vec<Entity> = (0..count)
                .map(|i| {
                    let size = i as f64;
                    let file = File { name: "file", size };
                    if reactive {
                        let view = View {
                            size,
                            progress: 0.,
                            is_selected: false,
                            is_syncing: false,
                        };
                        spawn!(world, file, Progress(0.), view)
                    } else {
                        spawn!(world, file, Progress(0.))
                    }
                })
                .collect();
            // The first change of the scenario removes the selection from a file that never had it.
            // Flecs would then take every later removal for one that changes nothing, unless an
            // entity has held the component before.
            world.entity().add(IsSelected::id()).destruct();
            let selected = Rc::new(Cell::new(0.));
            if reactive {
                follow(&world, &files, &selected);
            }
            for &file in &files[..count / 32] {
                world.entity_from_id(file).add(IsSyncing::id());
            }
            Self {
                syncing: world.query().with(IsSyncing::id()).set_cached().build(),
                plan: Plan { count, frames: 0 },
                reactive,
                files,
                selected,
                world,
            }
        }

        fn frame(&mut self) {
            let Self {
                world,
                plan,
                files,
                syncing,
                ..
            } = self;
            // A write in place is announced with `modified`, which is what an observer of the value
            // hears.
            plan.edit(|index| {
                let file = world.entity_from_id(files[index]);
                file.get::<&mut File>(|file| file.size += 1.);
                file.modified(File::id());
            });
            plan.select(|left, joined| {
                world.entity_from_id(files[left]).remove(IsSelected::id());
                world.entity_from_id(files[joined]).add(IsSelected::id());
            });
            syncing.each_entity(|file, progress| {
                progress.0 += 0.125;
                file.modified(Progress::id());
            });
            let (finished, started) = plan.window();
            world
                .entity_from_id(files[finished])
                .remove(IsSyncing::id());
            world
                .entity_from_id(files[started])
                .set(Progress(0.))
                .add(IsSyncing::id());
            plan.advance();
        }

        fn checksum(&mut self) -> Vec<f64> {
            let mut sum = 0.;
            for (i, &file) in self.files.iter().enumerate() {
                let file = self.world.entity_from_id(file);
                let weight = (i + 1) as f64;
                sum += file
                    .get::<(&File, &Progress)>(|(file, progress)| file.size + progress.0 * weight);
                if file.has(IsSelected::id()) {
                    sum += i as f64;
                }
            }
            vec![sum]
        }

        fn check(&mut self) {
            let count = self.files.len();
            assert_eq!(self.world.count(IsSyncing::id()) as usize, count / 32);
            let selected = self
                .world
                .query::<()>()
                .with(IsSelected::id())
                .build()
                .count();
            assert_eq!(selected as usize, count / 256);
            if !self.reactive {
                return;
            }
            assert_eq!(self.selected.get(), (count / 256) as f64);
            for &file in &self.files {
                let file = self.world.entity_from_id(file);
                let shown = file.get::<(&File, &Progress)>(|(data, progress)| View {
                    size: data.size,
                    progress: progress.0,
                    is_selected: file.has(IsSelected::id()),
                    is_syncing: file.has(IsSyncing::id()),
                });
                file.get::<&View>(|view| assert_eq!(*view, shown));
            }
        }
    }
}

fn main() {
    harness::run::<bevy::Sim, flecs::Sim>(&SPEC);
}
