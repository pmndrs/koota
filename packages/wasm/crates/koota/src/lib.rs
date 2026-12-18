//! The Rust front end of a Koota world.
//!
//! A world's memory belongs to the Wasm module and is laid out by the TS runtime as one column per
//! trait field, in dense tables. A system receives a block of words that names the tables
//! each of its queries matches. Nothing here calls out of the module or allocates.

#![no_std]

#[cfg(target_arch = "wasm32")]
pub mod math;
#[cfg(target_arch = "wasm32")]
mod panic;
mod query;
pub mod schema;
#[cfg(target_arch = "wasm32")]
pub mod spatial;
mod system;

pub use koota_macros::{system, Scratch, Trait};
pub use query::{Lookup, Not, Query, QueryData, Table, Tables, Term, With};
pub use system::{Bundle, Commands, Resource, Shared, SystemParam};

pub mod prelude {
    #[cfg(target_arch = "wasm32")]
    pub use crate::math::Float;
    pub use crate::{system, Commands, Entity, Lookup, Not, Query, Scratch, Shared, Trait, With};
}

/// The same handle TS holds: a 24 bit index and an 8 bit generation.
#[derive(Clone, Copy, Default, PartialEq, Eq)]
#[repr(transparent)]
pub struct Entity(pub u32);

impl Entity {
    #[inline]
    pub fn id(self) -> u32 {
        self.0 & 0x00ff_ffff
    }

    #[inline]
    pub fn generation(self) -> u32 {
        self.0 >> 24
    }
}

/// A struct stored as one column per field. Derive it, the layout must match the schema.
/// The derive also makes the struct `Copy`, since values move between columns and locals, and
/// `Default`, from the `#[default(..)]` of each field or zero.
///
/// # Safety
/// `cols` must point at `COLUMNS` column addresses in field order. Each column holds
/// at least `count` rows, and `offset` must name a live row.
pub unsafe trait Trait: Copy + 'static {
    const NAME: &'static str;
    /// Names the trait in commands.
    const KEY: u32 = schema::key(Self::NAME);
    const COLUMNS: usize;
    /// Bytes its values take in a command: every field in order, with no padding.
    const PAYLOAD_BYTES: usize;
    type Columns<'a>;
    type ColumnsMut<'a>;
    unsafe fn load(cols: *const *mut u8, offset: usize) -> Self;
    unsafe fn store(&self, cols: *const *mut u8, offset: usize);
    unsafe fn columns<'a>(cols: *const *mut u8, count: usize) -> Self::Columns<'a>;
    unsafe fn columns_mut<'a>(cols: *const *mut u8, count: usize) -> Self::ColumnsMut<'a>;
    /// Writes the values for a command. `out` must have `PAYLOAD_BYTES` writable.
    unsafe fn write_payload(&self, out: *mut u8);
}

/// A block of world memory for a data structure that systems rebuild, such as a spatial grid.
/// Every world gets its own, and it starts zeroed. Derive it.
///
/// # Safety
/// All zero bytes must be a valid value of the type.
pub unsafe trait Scratch: 'static {
    const NAME: &'static str;
}

/// Runs a list of `[system pointer, argument block]` pairs in one call from the host.
///
/// # Safety
/// Every pair must hold a pointer from a system's pointer export and a block laid out for it.
#[no_mangle]
pub unsafe extern "C" fn koota_run(list: *const u32, count: u32) {
    for i in 0..count as usize {
        let system: unsafe extern "C" fn(*const u32) =
            core::mem::transmute(*list.add(i * 2) as usize);
        system(*list.add(i * 2 + 1) as *const u32);
    }
}
