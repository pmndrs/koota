//! Parameters a system can take, each read from the argument block the host prepares.

use core::marker::PhantomData;

use crate::query::{Lookup, Query, QueryData};
use crate::{Entity, Scratch, Trait};

/// A parameter resolved from the argument block.
///
/// # Safety
/// `fetch` must consume exactly the words the host writes for the parameter.
pub unsafe trait SystemParam {
    unsafe fn fetch(args: &mut *const u32) -> Self;
}

#[inline(always)]
unsafe fn word(args: &mut *const u32) -> u32 {
    let value = **args;
    *args = args.add(1);
    value
}

// Words: page count, address of the rows.
unsafe impl<Q: QueryData, F> SystemParam for Query<Q, F> {
    #[inline(always)]
    unsafe fn fetch(args: &mut *const u32) -> Self {
        let tables = word(args) as usize;
        Query::new(word(args) as *const u32, tables)
    }
}

/// A trait on the world itself, copied in for the call. Words: offset, one address per column.
pub struct Resource<T: Trait> {
    pub value: T,
    cols: *const *mut u8,
    offset: usize,
}

impl<T: Trait> Resource<T> {
    /// # Safety
    /// `args` must point at the words of a resource of `T`.
    #[inline(always)]
    pub unsafe fn fetch(args: &mut *const u32) -> Self {
        let offset = word(args) as usize;
        let cols = *args as *const *mut u8;
        *args = args.add(T::COLUMNS);
        Resource {
            value: T::load(cols, offset),
            cols,
            offset,
        }
    }

    /// # Safety
    /// The columns must still be the ones fetched.
    #[inline(always)]
    pub unsafe fn store(&self) {
        self.value.store(self.cols, self.offset)
    }
}

// Words as a query: page count, address of the rows.
unsafe impl<Q: QueryData, F> SystemParam for Lookup<Q, F> {
    #[inline(always)]
    unsafe fn fetch(args: &mut *const u32) -> Self {
        Lookup::new(Query::fetch(args))
    }
}

/// A world's scratch block of `T`. Words: its address.
pub struct Shared<T: Scratch> {
    block: *mut T,
    marker: PhantomData<T>,
}

unsafe impl<T: Scratch> SystemParam for Shared<T> {
    #[inline(always)]
    unsafe fn fetch(args: &mut *const u32) -> Self {
        Shared {
            block: word(args) as *mut T,
            marker: PhantomData,
        }
    }
}

impl<T: Scratch> core::ops::Deref for Shared<T> {
    type Target = T;

    #[inline(always)]
    fn deref(&self) -> &T {
        unsafe { &*self.block }
    }
}

impl<T: Scratch> core::ops::DerefMut for Shared<T> {
    #[inline(always)]
    fn deref_mut(&mut self) -> &mut T {
        unsafe { &mut *self.block }
    }
}

const DESTROY: u32 = 1;
const ADD: u32 = 2;
const REMOVE: u32 = 3;
const INSERT: u32 = 4;
const SPAWN: u32 = 5;

/// Words before the commands: how many are written, how many fit, how many were asked for.
const HEADER: usize = 3;

#[inline(always)]
const fn payload_words<T: Trait>() -> usize {
    T::PAYLOAD_BYTES.div_ceil(4)
}

/// The traits a new entity starts with: one trait value or a tuple of them.
///
/// # Safety
/// `write` must fill exactly `WORDS` words: for each trait its key, then its values.
pub unsafe trait Bundle {
    const COUNT: u32;
    const WORDS: usize;
    unsafe fn write(&self, out: *mut u32);
}

unsafe impl<T: Trait> Bundle for T {
    const COUNT: u32 = 1;
    const WORDS: usize = 1 + payload_words::<T>();

    #[inline(always)]
    unsafe fn write(&self, out: *mut u32) {
        *out = T::KEY;
        self.write_payload(out.add(1) as *mut u8);
    }
}

macro_rules! tuple_bundle {
    ($($value:ident $index:tt),+) => {
        unsafe impl<$($value: Trait),+> Bundle for ($($value,)+) {
            const COUNT: u32 = 0 $(+ <$value as Bundle>::COUNT)+;
            const WORDS: usize = 0 $(+ <$value as Bundle>::WORDS)+;

            #[inline(always)]
            #[allow(unused_assignments)]
            unsafe fn write(&self, out: *mut u32) {
                let mut at = out;
                $(
                    Bundle::write(&self.$index, at);
                    at = at.add(<$value as Bundle>::WORDS);
                )+
            }
        }
    };
}

tuple_bundle!(A 0);
tuple_bundle!(A 0, B 1);
tuple_bundle!(A 0, B 1, C 2);
tuple_bundle!(A 0, B 1, C 2, D 3);
tuple_bundle!(A 0, B 1, C 2, D 3, E 4);
tuple_bundle!(A 0, B 1, C 2, D 3, E 4, F 5);
tuple_bundle!(A 0, B 1, C 2, D 3, E 4, F 5, G 6);
tuple_bundle!(A 0, B 1, C 2, D 3, E 4, F 5, G 6, H 7);

/// Structural changes recorded for the host to apply after the systems return.
/// Words: address of a buffer that starts with the header.
pub struct Commands {
    buffer: *mut u32,
}

unsafe impl SystemParam for Commands {
    #[inline(always)]
    unsafe fn fetch(args: &mut *const u32) -> Self {
        Commands {
            buffer: word(args) as *mut u32,
        }
    }
}

impl Commands {
    /// Claims room for one command. A command that does not fit is left out whole, and so is
    /// every one after it, so the host never reads half of one. The count of words asked for
    /// tells the host how far to grow the buffer.
    #[inline]
    fn reserve(&mut self, words: usize) -> Option<*mut u32> {
        unsafe {
            let written = *self.buffer as usize;
            let capacity = *self.buffer.add(1) as usize;
            let wanted = *self.buffer.add(2) as usize;
            *self.buffer.add(2) = (wanted + words) as u32;
            if wanted != written || written + words > capacity {
                return None;
            }
            *self.buffer = (written + words) as u32;
            Some(self.buffer.add(HEADER + written))
        }
    }

    #[inline]
    fn push(&mut self, op: u32, entity: Entity, key: u32) {
        if let Some(at) = self.reserve(3) {
            unsafe {
                *at = op;
                *at.add(1) = entity.0;
                *at.add(2) = key;
            }
        }
    }

    /// Destroys the entity once the running systems return.
    #[inline]
    pub fn destroy(&mut self, entity: Entity) {
        self.push(DESTROY, entity, 0);
    }

    /// Adds the trait with its default values once the running systems return. An entity that
    /// already holds it is left alone.
    #[inline]
    pub fn add<T: Trait>(&mut self, entity: Entity) {
        self.push(ADD, entity, T::KEY);
    }

    /// Removes the trait once the running systems return.
    #[inline]
    pub fn remove<T: Trait>(&mut self, entity: Entity) {
        self.push(REMOVE, entity, T::KEY);
    }

    /// Adds the trait with these values, or sets them if the entity already holds it.
    #[inline]
    pub fn insert<T: Trait>(&mut self, entity: Entity, value: T) {
        if let Some(at) = self.reserve(2 + <T as Bundle>::WORDS) {
            unsafe {
                *at = INSERT;
                *at.add(1) = entity.0;
                Bundle::write(&value, at.add(2));
            }
        }
    }

    /// Spawns an entity with these traits once the running systems return.
    #[inline]
    pub fn spawn<B: Bundle>(&mut self, bundle: B) {
        if let Some(at) = self.reserve(2 + B::WORDS) {
            unsafe {
                *at = SPAWN;
                *at.add(1) = B::COUNT;
                bundle.write(at.add(2));
            }
        }
    }
}
