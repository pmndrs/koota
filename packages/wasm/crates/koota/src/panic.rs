//! Records where a panic happened before the module traps.
//!
//! The module cannot call out, so the handler leaves the location and message in a buffer the
//! host reads after it catches the trap. Only literal messages are kept, since formatting one
//! would link the formatting machinery into every module.

use core::panic::PanicInfo;
use core::ptr::addr_of_mut;

const CAPACITY: usize = 256;

static mut MESSAGE: [u8; CAPACITY] = [0; CAPACITY];
static mut LENGTH: usize = 0;

fn push(bytes: &[u8]) {
    // The module runs on one thread and the handler never returns, so nothing else reads these.
    unsafe {
        let message = addr_of_mut!(MESSAGE) as *mut u8;
        let length = addr_of_mut!(LENGTH);
        for &byte in bytes {
            if *length < CAPACITY {
                *message.add(*length) = byte;
                *length += 1;
            }
        }
    }
}

fn push_number(value: u32) {
    let mut digits = [0u8; 10];
    let mut at = digits.len();
    let mut rest = value;
    loop {
        at -= 1;
        digits[at] = b'0' + (rest % 10) as u8;
        rest /= 10;
        if rest == 0 {
            break;
        }
    }
    push(&digits[at..]);
}

#[panic_handler]
fn panic(info: &PanicInfo) -> ! {
    unsafe { *addr_of_mut!(LENGTH) = 0 };
    if let Some(location) = info.location() {
        push(location.file().as_bytes());
        push(b":");
        push_number(location.line());
        push(b":");
        push_number(location.column());
    }
    if let Some(message) = info.message().as_str() {
        push(b" ");
        push(message.as_bytes());
    }
    core::arch::wasm32::unreachable()
}

/// Address of the text the last panic left.
#[no_mangle]
pub extern "C" fn koota_panic_message() -> *const u8 {
    addr_of_mut!(MESSAGE) as *const u8
}

/// Length of the text the last panic left. Reading it clears it, so a later trap that is not a
/// panic does not report a stale location.
#[no_mangle]
pub extern "C" fn koota_take_panic() -> usize {
    unsafe {
        let length = addr_of_mut!(LENGTH);
        let taken = *length;
        *length = 0;
        taken
    }
}
