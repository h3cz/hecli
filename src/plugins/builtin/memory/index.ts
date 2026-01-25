import type { HecPlugin } from '../../../events/emitter';

export const memoryPlugin: HecPlugin = {
  name: 'builtin-memory',
  version: '0.1.0',
  setup() {
    // Builtin plugin marker. Memory is integrated via the AI wrappers.
  },
};
