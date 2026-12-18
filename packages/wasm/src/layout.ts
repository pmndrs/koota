// Numbers the build and the runtime both need. Nothing here may import, since the build must not
// load the runtime.

/** The module's stack and statics live below this address. World data starts here. */
export const HEAP_START = 1 << 20;
