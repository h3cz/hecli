import type { HecPlugin } from '../../../events/emitter';

export const securityPlugin: HecPlugin = {
  name: 'builtin-security',
  version: '0.1.0',
  setup() {
    // Builtin plugin marker (no event hooks yet).
    // Commands are wired in src/cli.ts.
  },
};
