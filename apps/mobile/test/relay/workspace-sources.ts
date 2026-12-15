import { registerHooks } from 'node:module';

// Workspace packages import their TypeScript files as `.js`, which only bundlers resolve.
// Import this first, then load what needs a workspace package with `await import()`.
registerHooks({
  resolve: (specifier, context, nextResolve) => {
    const isSource =
      specifier.startsWith('.') && context.parentURL?.includes('/packages/') === true;
    return nextResolve(isSource ? specifier.replace(/\.js$/, '.ts') : specifier, context);
  },
});
