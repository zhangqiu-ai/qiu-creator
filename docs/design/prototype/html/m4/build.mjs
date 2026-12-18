// Build once so the prototype also works offline from file://.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const local = (p) => fileURLToPath(new URL(p, import.meta.url));
const { build } = createRequire(local('../../../../../apps/mac/package.json'))('esbuild');
await build({
  entryPoints: [local('page.jsx')],
  outfile: local('../assets/m4.bundle.js'),
  nodePaths: [local('../../../../../apps/mac/node_modules')],
  platform: 'browser',
  jsx: 'automatic',
  bundle: true,
  minify: true,
  legalComments: 'inline',
  define: { 'process.env.NODE_ENV': '"production"' },
});
