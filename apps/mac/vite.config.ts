import { readFileSync } from 'node:fs';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/*
 * No CSP meta tag in the build: the main process serves the renderer from
 * qc-app:// with a CSP header for the actual service address (QC-031). A
 * meta tag baked here would pin 127.0.0.1:7420 and, since both policies
 * apply, block a service on any other port.
 */

/*
 * QC_E2E_UI_SDK_DEV=on (the e2e build, QC-161): UI SDK's own checks. Its
 * package picks them with the `development` import condition (`#dev`,
 * `#name-check`) and a production build gets stubs that print nothing; this
 * build takes the development entries of those imports, and only those, so
 * a `[ui-sdk]` warning reaches the console and fails the spec
 * (e2e/fixtures/desktop.ts). The app that ships never sets it.
 */
function uiSdkChecks(): Plugin {
  return {
    name: 'qc-e2e-ui-sdk-checks',
    enforce: 'pre',
    resolveId(source, importer) {
      if (!source.startsWith('#') || importer === undefined) return null;
      const pkg = /^(.*\/node_modules\/@ui-sdk\/[^/]+)\//.exec(importer)?.[1];
      if (pkg === undefined) return null;
      const manifest = JSON.parse(readFileSync(path.join(pkg, 'package.json'), 'utf8')) as {
        imports?: Record<string, { development?: string | { default?: string } }>;
      };
      const entry = manifest.imports?.[source]?.development;
      const target = typeof entry === 'string' ? entry : entry?.default;
      return target === undefined ? null : path.join(pkg, target);
    },
  };
}

export default defineConfig({
  root: path.join(import.meta.dirname, 'src/renderer'),
  base: './',
  plugins: [react(), ...(process.env['QC_E2E_UI_SDK_DEV'] === 'on' ? [uiSdkChecks()] : [])],
  server: { port: 5180, strictPort: true, host: 'localhost' },
  build: {
    outDir: path.join(import.meta.dirname, 'dist'),
    emptyOutDir: true,
  },
});
