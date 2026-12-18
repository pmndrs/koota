//! Two of Koota's example simulations as Rust systems over the engine: `add-remove`, which
//! churns entities and tags, and `n-body`. They follow the TS systems statement for statement,
//! and draw from the same seeded generator, so both sides reach the same world.

use core::arch::wasm32::{f64x2_extract_lane, f64x2_floor, f64x2_splat, f64x2_sqrt, unreachable};
use core::mem::MaybeUninit;
use core::ptr::addr_of_mut;

use crate::query::Query;
use crate::table::Table;
use crate::world::{World, ADD, ID_MASK};
use crate::{create_world, k_reset, ops};

/// The world the simulation runs in.
static mut WORLD: *mut World = core::ptr::null_mut();

#[inline(always)]
fn w() -> *mut World {
    unsafe { WORLD }
}

/// The address of the simulation's world, where a checksum leaves its sums.
#[no_mangle]
pub extern "C" fn s_world() -> *mut World {
    w()
}

#[inline(always)]
fn sqrt(value: f64) -> f64 {
    f64x2_extract_lane::<0>(f64x2_sqrt(f64x2_splat(value)))
}

#[inline(always)]
fn floor(value: f64) -> f64 {
    f64x2_extract_lane::<0>(f64x2_floor(f64x2_splat(value)))
}

/// Mulberry32, as the TS side writes it.
struct Random(u32);

impl Random {
    #[inline(always)]
    fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x6d2b_79f5);
        let a = self.0;
        let mut t = (a ^ (a >> 15)).wrapping_mul(1 | a);
        t = t.wrapping_add((t ^ (t >> 7)).wrapping_mul(61 | t)) ^ t;
        (t ^ (t >> 14)) as f64 / 4294967296.0
    }

    #[inline(always)]
    fn range(&mut self, min: f64, max: f64) -> f64 {
        self.next() * (max - min) + min
    }
}

/// A dense walk binds its columns once per table. Tracking batches look up
/// the current row of each matching handle.
#[derive(Clone, Copy)]
struct Rows {
    table: usize,
    stride: usize,
    count: usize,
    entities: *const u32,
}

impl Rows {
    unsafe fn new(table: *const Table) -> Self {
        Self {
            table: (*table).id,
            stride: (*table).stride(),
            count: (*table).entities.len(),
            entities: (*table).entities.ptr,
        }
    }

    #[inline(always)]
    unsafe fn column(self, t: u32) -> *mut f64 {
        (*w()).header.stores[t as usize].get(self.table) as *mut f64
    }
}

unsafe fn tables(query: *const Query) -> impl Iterator<Item = Rows> {
    (0..(*query).tables.len())
        .map(move |i| Rows::new((*query).tables.get(i) as *const Table))
        .filter(|table| table.count != 0)
}

unsafe fn locate(id: usize) -> (Rows, usize) {
    let loc = *(*w()).location(id);
    (Rows::new(loc.table), loc.row)
}

unsafe fn query(all: &[u32], none: &[u32], added: &[u32]) -> *mut Query {
    let groups = if added.is_empty() {
        alloc::vec![]
    } else {
        alloc::vec![(ADD, added.to_vec())]
    };
    let index = (*w()).create_query(all, none, &[], &groups) as usize;
    &mut *(&mut (*w()).queries)[index] as *mut Query
}

/// Reads a tracking query: exposes its batch and starts the next.
unsafe fn read(target: *mut Query) {
    (*w()).consume((*target).index as usize);
}

// add-remove

const GRAVITY: f64 = -9.81 * 2.0;
const FLOOR: f64 = -1000.0;
const DUMMIES: u32 = 100;
const MAX_DUMMIES: f64 = 20.0;

struct AddRemove {
    random: Random,
    position: u32,
    velocity: u32,
    mass: u32,
    circle: u32,
    color: u32,
    time: u32,
    first_dummy: u32,
    body: [u32; 5],
    added: *mut Query,
    falling: *mut Query,
    moving: *mut Query,
    bodies: *mut Query,
}

static mut ADD_REMOVE: MaybeUninit<AddRemove> = MaybeUninit::uninit();

#[no_mangle]
pub extern "C" fn s_add_remove_init(bodies: u32, seed: u32) {
    unsafe {
        k_reset();
        WORLD = create_world();
        let position = (*w()).register_trait(3, false);
        let velocity = (*w()).register_trait(2, false);
        let mass = (*w()).register_trait(1, false);
        let circle = (*w()).register_trait(1, false);
        let color = (*w()).register_trait(4, false);
        let time = (*w()).register_trait(2, false);
        let first_dummy = (*w()).register_trait(0, true);
        for _ in 1..DUMMIES {
            (*w()).register_trait(0, true);
        }
        let body = [position, velocity, mass, circle, color];
        let world_entity = (*w()).world_entity;
        ops::add(w(), world_entity, time, core::ptr::null());
        for _ in 0..bodies {
            ops::spawn_with(w(), &body);
        }
        (addr_of_mut!(ADD_REMOVE) as *mut AddRemove).write(AddRemove {
            random: Random(seed),
            position,
            velocity,
            mass,
            circle,
            color,
            time,
            first_dummy,
            body,
            added: query(&[], &[], &body),
            falling: query(&[velocity], &[], &[]),
            moving: query(&[position, velocity], &[], &[]),
            bodies: query(&[position, circle, mass, velocity, color], &[], &[]),
        });
    }
}

#[no_mangle]
pub extern "C" fn s_add_remove_frame() {
    unsafe {
        let sim = &mut *(addr_of_mut!(ADD_REMOVE) as *mut AddRemove);
        let world_id = ((*w()).world_entity & ID_MASK) as usize;

        // setInitial
        read(sim.added);
        ops::begin_defer(w());
        {
            for i in 0..(*sim.added).shown.len() {
                let entity = (*sim.added).shown.get(i);
                let (table, row) = locate((entity & ID_MASK) as usize);
                let p = table.column(sim.position).add(row);
                *p = sim.random.range(-400.0, 400.0);
                *p.add(table.stride) = sim.random.range(-900.0, 100.0);
                *p.add(table.stride * 2) = sim.random.range(-50.0, 50.0);
                let v = table.column(sim.velocity).add(row);
                *v = sim.random.range(-50.0, 50.0);
                *v.add(table.stride) = sim.random.range(0.0, 50.0);

                let count = floor(sim.random.next() * MAX_DUMMIES);
                for _ in 0..count as u32 {
                    let dummy = floor(sim.random.next() * DUMMIES as f64) as u32;
                    ops::add(w(), entity, sim.first_dummy + dummy, core::ptr::null());
                }
                *table.column(sim.mass).add(row) = 1.0 + count;
                *table.column(sim.circle).add(row) = 1.0 + count;

                let c = table.column(sim.color).add(row);
                *c = sim.random.range(0.0, 255.0);
                *c.add(table.stride) = sim.random.range(0.0, 255.0);
                *c.add(table.stride * 2) = sim.random.range(0.0, 255.0);
            }
        }
        ops::end_defer(w());

        // updateTime
        let (clock, row) = locate(world_id);
        let time = clock.column(sim.time).add(row);
        *time += 1.0;
        *time.add(clock.stride) = 1.0 / 30.0;
        if (&(*w()).header.observed)[sim.time as usize] != 0 {
            ops::changed(w(), (*w()).world_entity, sim.time);
        }
        let delta = *time.add(clock.stride);

        // updateGravity
        ops::begin_defer(w());
        {
            for table in tables(sim.falling) {
                let velocity = table.column(sim.velocity);
                for row in 0..table.count {
                    *velocity.add(row).add(table.stride) += GRAVITY * delta;
                }
            }
        }
        ops::end_defer(w());

        // moveBodies
        ops::begin_defer(w());
        {
            for table in tables(sim.moving) {
                let position = table.column(sim.position);
                let velocity = table.column(sim.velocity);
                for row in 0..table.count {
                    let p = position.add(row);
                    let v = velocity.add(row);
                    *p += *v * delta;
                    *p.add(table.stride) += *v.add(table.stride) * delta;
                }
            }
        }
        ops::end_defer(w());

        // recycleBodies
        ops::begin_defer(w());
        for table in tables(sim.bodies) {
            let y = table.column(sim.position).add(table.stride);
            for row in 0..table.count {
                if *y.add(row) < FLOOR {
                    ops::destroy(w(), *table.entities.add(row));
                    ops::spawn_with(w(), &sim.body);
                }
            }
        }
        ops::end_defer(w());
    }
}

/// Writes the number of bodies and the floored sums of their x, y and mass to the header.
#[no_mangle]
pub extern "C" fn s_add_remove_checksum() {
    unsafe {
        let sim = &mut *(addr_of_mut!(ADD_REMOVE) as *mut AddRemove);
        let mut sums = [0.0f64; 4];
        for table in tables(sim.bodies) {
            let position = table.column(sim.position);
            let mass = table.column(sim.mass);
            for row in 0..table.count {
                sums[0] += 1.0;
                sums[1] += floor(*position.add(row));
                sums[2] += floor(*position.add(row).add(table.stride));
                sums[3] += *mass.add(row);
            }
        }
        (&mut (*w()).header.values)[..4].copy_from_slice(&sums);
    }
}

// n-body

const SPEED: f64 = 10000.0;
const STICKY: f64 = 10000.0;
const BASE_MASS: f64 = 0.1;
const VAR_MASS: f64 = 0.8;
const INITIAL_C: f64 = 12000.0;
const MAX_RADIUS: f64 = 70.0;
const CENTRAL_MASS: f64 = 12000.0;

struct NBody {
    random: Random,
    position: u32,
    velocity: u32,
    mass: u32,
    circle: u32,
    color: u32,
    acceleration: u32,
    time: u32,
    added: *mut Query,
    added_central: *mut Query,
    bodies: *mut Query,
    repulsors: *mut Query,
    moving: *mut Query,
    colored: *mut Query,
}

static mut N_BODY: MaybeUninit<NBody> = MaybeUninit::uninit();

#[no_mangle]
pub extern "C" fn s_n_body_init(bodies: u32, seed: u32) {
    unsafe {
        k_reset();
        WORLD = create_world();
        let position = (*w()).register_trait(2, false);
        let velocity = (*w()).register_trait(2, false);
        let mass = (*w()).register_trait(1, false);
        let circle = (*w()).register_trait(1, false);
        let color = (*w()).register_trait(4, false);
        let acceleration = (*w()).register_trait(2, false);
        let central = (*w()).register_trait(0, true);
        let repulse = (*w()).register_trait(3, false);
        let time = (*w()).register_trait(2, false);
        let world_entity = (*w()).world_entity;
        ops::add(w(), world_entity, time, core::ptr::null());
        for i in 0..bodies {
            let entity = ops::spawn_with(
                w(),
                &[position, velocity, mass, circle, color, acceleration],
            );
            if i == 0 {
                ops::add(w(), entity, central, core::ptr::null());
            }
        }
        let body = [position, velocity, mass, circle, acceleration];
        (addr_of_mut!(N_BODY) as *mut NBody).write(NBody {
            random: Random(seed),
            position,
            velocity,
            mass,
            circle,
            color,
            acceleration,
            time,
            added: query(&[], &[], &body),
            added_central: query(
                &[],
                &[],
                &[position, velocity, mass, circle, acceleration, central],
            ),
            bodies: query(&body, &[], &[]),
            repulsors: query(&[repulse, position, circle], &[], &[]),
            moving: query(&[position, velocity], &[], &[]),
            colored: query(&[velocity, color], &[repulse], &[]),
        });
    }
}

#[no_mangle]
pub extern "C" fn s_n_body_frame() {
    unsafe {
        let sim = &mut *(addr_of_mut!(N_BODY) as *mut NBody);
        let world_id = ((*w()).world_entity & ID_MASK) as usize;

        // setInitial
        read(sim.added);
        read(sim.added_central);
        ops::begin_defer(w());
        {
            for i in 0..(*sim.added).shown.len() {
                let (table, row) = locate(((*sim.added).shown.get(i) & ID_MASK) as usize);
                let m = table.column(sim.mass).add(row);
                if *m != 0.0 {
                    continue;
                }
                let p = table.column(sim.position).add(row);
                let x = sim.random.range(-4000.0, 4000.0);
                let y = sim.random.range(-100.0, 100.0);
                *p = x;
                *p.add(table.stride) = y;
                *m = BASE_MASS + sim.random.range(0.0, VAR_MASS);

                // The velocity of a circular orbit, at a right angle to the position.
                if x != 0.0 || y != 0.0 {
                    let radius = sqrt(x * x + y * y);
                    let speed = sqrt(INITIAL_C / radius / *m / SPEED);
                    let v = table.column(sim.velocity).add(row);
                    *v = -(y / radius) * speed;
                    *v.add(table.stride) = (x / radius) * speed;
                }
                *table.column(sim.circle).add(row) =
                    MAX_RADIUS * (*m / (BASE_MASS + VAR_MASS)) + 1.0;
            }
        }
        ops::end_defer(w());
        ops::begin_defer(w());
        {
            for i in 0..(*sim.added_central).shown.len() {
                let (table, row) = locate(((*sim.added_central).shown.get(i) & ID_MASK) as usize);
                *table.column(sim.position).add(row) = 0.0;
                *table.column(sim.position).add(row).add(table.stride) = 0.0;
                *table.column(sim.velocity).add(row) = 0.0;
                *table.column(sim.velocity).add(row).add(table.stride) = 0.0;
                *table.column(sim.mass).add(row) = CENTRAL_MASS;
                *table.column(sim.circle).add(row) = MAX_RADIUS / 1.5;
            }
        }
        ops::end_defer(w());

        // updateTime
        let (clock, row) = locate(world_id);
        let time = clock.column(sim.time).add(row);
        *time += 1.0;
        *time.add(clock.stride) = 1.0 / 60.0;
        if (&(*w()).header.observed)[sim.time as usize] != 0 {
            ops::changed(w(), (*w()).world_entity, sim.time);
        }
        let delta = *time.add(clock.stride);

        // updateGravity
        {
            for table in tables(sim.bodies) {
                let position = table.column(sim.position);
                let mass = table.column(sim.mass);
                let acceleration = table.column(sim.acceleration);
                let velocity = table.column(sim.velocity);
                for row in 0..table.count {
                    let x = *position.add(row);
                    let y = *position.add(table.stride + row);
                    let body_mass = *mass.add(row);
                    let mut ax = 0.0;
                    let mut ay = 0.0;
                    for other in tables(sim.bodies) {
                        let target = other.column(sim.position);
                        let target_mass = other.column(sim.mass);
                        for j in 0..other.count {
                            if table.table == other.table && row == j {
                                continue;
                            }
                            let dx = *target.add(j) - x;
                            let dy = *target.add(other.stride + j) - y;
                            let mut distance_squared = dx * dx + dy * dy;
                            if distance_squared < STICKY {
                                distance_squared = STICKY;
                            }
                            let distance = sqrt(distance_squared);
                            let force = (body_mass * *target_mass.add(j)) / distance_squared;
                            ax += (dx / distance) * force;
                            ay += (dy / distance) * force;
                        }
                    }
                    let a = acceleration.add(row);
                    *a = ax;
                    *a.add(table.stride) = ay;
                    let v = velocity.add(row);
                    *v += (ax * delta) / body_mass;
                    *v.add(table.stride) += (ay * delta) / body_mass;
                }
            }
        }
        // handleRepulse. Nothing repels until a user clicks.
        if tables(sim.repulsors).next().is_some() {
            unreachable();
        }

        // moveBodies
        ops::begin_defer(w());
        {
            for table in tables(sim.moving) {
                let position = table.column(sim.position);
                let velocity = table.column(sim.velocity);
                for row in 0..table.count {
                    let p = position.add(row);
                    let v = velocity.add(row);
                    *p += SPEED * *v * delta;
                    *p.add(table.stride) += SPEED * *v.add(table.stride) * delta;
                }
            }
        }
        ops::end_defer(w());

        // updateColor
        ops::begin_defer(w());
        {
            for table in tables(sim.colored) {
                let velocity = table.column(sim.velocity);
                let color = table.column(sim.color);
                for row in 0..table.count {
                    let v = velocity.add(row);
                    let speed = sqrt(*v * *v + *v.add(table.stride) * *v.add(table.stride));
                    let f = ((speed / 8.0) * sqrt(SPEED)).min(1.0);
                    let red = (f - 0.2).max(0.0) / 0.8;
                    let green = (f - 0.7).max(0.0) / 0.3;
                    let c = color.add(row);
                    *c = floor(red * 255.0);
                    *c.add(table.stride) = floor(green * 255.0);
                    *c.add(table.stride * 2) = floor(f * 155.0 + 100.0);
                    *c.add(table.stride * 3) = 255.0;
                }
            }
        }
        ops::end_defer(w());
    }
}

/// Writes the number of bodies and the floored sums of their x, y and blue to the header.
#[no_mangle]
pub extern "C" fn s_n_body_checksum() {
    unsafe {
        let sim = &mut *(addr_of_mut!(N_BODY) as *mut NBody);
        let mut sums = [0.0f64; 4];
        for table in tables(sim.colored) {
            let position = table.column(sim.position);
            let color = table.column(sim.color);
            for row in 0..table.count {
                sums[0] += 1.0;
                sums[1] += floor(*position.add(row));
                sums[2] += floor(*position.add(row).add(table.stride));
                sums[3] += *color.add(row).add(table.stride * 2);
            }
        }
        (&mut (*w()).header.values)[..4].copy_from_slice(&sums);
    }
}
