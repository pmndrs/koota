//! The kernel's allocator: blocks in power of two sizes, reused through one free list per size,
//! over memory the module grows itself.

use core::alloc::{GlobalAlloc, Layout};
use core::arch::wasm32::memory_grow;
use core::ptr::addr_of_mut;

extern "C" {
    static __heap_base: u8;
}

const CLASSES: usize = 32;

static mut FREE: [usize; CLASSES] = [0; CLASSES];
static mut TOP: usize = 0;
static mut END: usize = 0;

pub struct Heap;

#[inline(always)]
fn class_of(layout: Layout) -> usize {
    let size = layout.size().max(layout.align()).max(16);
    size.next_power_of_two().trailing_zeros() as usize
}

unsafe fn bump(size: usize) -> *mut u8 {
    let top = addr_of_mut!(TOP);
    let end = addr_of_mut!(END);
    if *top == 0 {
        *top = (core::ptr::addr_of!(__heap_base) as usize + 15) & !15;
        *end = core::arch::wasm32::memory_size(0) * 65536;
    }
    let address = *top;
    if address + size > *end {
        let pages = (address + size - *end).div_ceil(65536).max(16);
        if memory_grow(0, pages) == usize::MAX {
            return core::ptr::null_mut();
        }
        *end += pages * 65536;
    }
    *top = address + size;
    address as *mut u8
}

unsafe impl GlobalAlloc for Heap {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        let class = class_of(layout);
        let free = addr_of_mut!(FREE) as *mut usize;
        let head = *free.add(class);
        if head != 0 {
            *free.add(class) = *(head as *const usize);
            return head as *mut u8;
        }
        bump(1 << class)
    }

    unsafe fn dealloc(&self, block: *mut u8, layout: Layout) {
        let class = class_of(layout);
        let free = addr_of_mut!(FREE) as *mut usize;
        *(block as *mut usize) = *free.add(class);
        *free.add(class) = block as usize;
    }
}

/// Forgets every allocation at once. The caller must hold no pointer into the heap.
pub unsafe fn reset() {
    *addr_of_mut!(FREE) = [0; CLASSES];
    *addr_of_mut!(TOP) = 0;
}
