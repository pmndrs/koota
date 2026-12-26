import type { ViewBinding } from './types';

/**
 * Give new callbacks fresh call sites to inline into. Keep the views and rebuild walks on demand.
 * The list of one place in the code goes with the code. Its binding is left a copy that no code
 * holds, and the list the new code hands over for the same terms takes the binding over.
 */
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
        if (binding.own) binding.params = binding.params.slice();
      }
      walks.length = 0;
    },
  };
}
