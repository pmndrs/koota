//! A growable list of words whose header never moves, so a host can read the address and length
//! of the list straight from memory.

use alloc::alloc::{alloc, dealloc, Layout};

#[repr(C)]
pub struct List {
    pub ptr: *mut u32,
    pub len: u32,
    pub cap: u32,
}

impl List {
    pub const fn new() -> List {
        List {
            ptr: core::ptr::null_mut(),
            len: 0,
            cap: 0,
        }
    }

    #[inline(always)]
    pub fn len(&self) -> usize {
        self.len as usize
    }

    #[inline(always)]
    pub fn get(&self, index: usize) -> u32 {
        debug_assert!(index < self.len());
        unsafe { *self.ptr.add(index) }
    }

    #[inline(always)]
    pub fn set(&mut self, index: usize, value: u32) {
        debug_assert!(index < self.len());
        unsafe { *self.ptr.add(index) = value };
    }

    #[inline(always)]
    pub fn push(&mut self, value: u32) {
        if self.len == self.cap {
            self.grow();
        }
        unsafe { *self.ptr.add(self.len as usize) = value };
        self.len += 1;
    }

    /// The list must not be empty.
    #[inline(always)]
    pub fn pop(&mut self) -> u32 {
        debug_assert!(self.len > 0);
        self.len -= 1;
        unsafe { *self.ptr.add(self.len as usize) }
    }

    #[inline(always)]
    pub fn clear(&mut self) {
        self.len = 0;
    }

    /// Appends zeros until the list holds `len` values.
    pub fn extend_to(&mut self, len: usize) {
        while self.len() < len {
            self.push(0);
        }
    }

    /// Gives the block back. Nothing may read the list afterwards.
    pub unsafe fn free(&mut self) {
        if !self.ptr.is_null() {
            dealloc(
                self.ptr as *mut u8,
                Layout::from_size_align_unchecked(self.cap as usize * 4, 16),
            );
        }
        *self = List::new();
    }

    /// Structural changes only run when no walk holds the old block.
    #[cold]
    fn grow(&mut self) {
        let cap = (self.cap * 2).max(16);
        unsafe {
            let ptr = alloc(Layout::from_size_align_unchecked(cap as usize * 4, 16)) as *mut u32;
            if !self.ptr.is_null() {
                core::ptr::copy_nonoverlapping(self.ptr, ptr, self.len as usize);
                dealloc(
                    self.ptr as *mut u8,
                    Layout::from_size_align_unchecked(self.cap as usize * 4, 16),
                );
            }
            self.ptr = ptr;
        }
        self.cap = cap;
    }
}
