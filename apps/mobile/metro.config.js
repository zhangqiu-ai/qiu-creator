const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '../..');

const config = getDefaultConfig(projectRoot);

// Watch the monorepo root so Metro picks up workspace packages (@qiu-creator/*).
config.watchFolders = [workspaceRoot];

// Resolve packages from both apps/mobile/node_modules and workspace root node_modules.
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(workspaceRoot, 'node_modules'),
];

config.resolver.unstable_enableSymlinks = true;
config.resolver.unstable_enablePackageExports = true;

// Workspace packages use ESM-style `.js` extensions in `.ts` source files
// (e.g. `import ... from './assets.js'`). Fall back to `.ts`/`.tsx` when `.js` does not exist.
const defaultResolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const resolve = defaultResolveRequest ?? context.resolveRequest;
  try {
    return resolve(context, moduleName, platform);
  } catch (err) {
    if (
      moduleName.endsWith('.js') &&
      (moduleName.startsWith('./') || moduleName.startsWith('../'))
    ) {
      const stem = moduleName.slice(0, -3);
      for (const ext of ['.ts', '.tsx']) {
        try {
          return resolve(context, `${stem}${ext}`, platform);
        } catch {
          // try next extension
        }
      }
    }
    throw err;
  }
};

module.exports = config;
