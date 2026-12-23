import type { ViewBinding } from './types';

/** Give new callbacks fresh call sites to inline into. Keep the views and rebuild walks on demand. */
export function systemWalks() {
  const walks: WeakRef<ViewBinding>[] = [];
  return {
    add(binding: ViewBinding) {
      walks.push(new WeakRef(binding));
    },
    clear() {
      for (const ref of walks) {
        const binding = ref.deref();
        if (!binding) continue;
        binding.iterators = null;
        binding.walkBuffers.length = 0;
      }
      walks.length = 0;
    },
  };
}
