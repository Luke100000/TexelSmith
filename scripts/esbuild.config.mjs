import path from 'node:path';
import { cp, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const outputFile = path.join(projectRoot, 'dist', 'texel_smith.js');
const builtInMaterialSource = path.join(projectRoot, 'materials');
const builtInMaterialOutput = path.join(projectRoot, 'dist', 'materials');

const builtInMaterialPlugin = {
  name: 'texelsmith-built-in-materials',
  setup(build) {
    build.onEnd(async (result) => {
      if (result.errors.length > 0) return;
      await rm(builtInMaterialOutput, { recursive: true, force: true });
      await cp(builtInMaterialSource, builtInMaterialOutput, { recursive: true, force: true });
    });
  },
};

export function createBuildOptions({ development, hotReloadPort, plugins = [] }) {
  return {
    entryPoints: [path.join(projectRoot, 'src', 'index.ts')],
    outfile: outputFile,
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2020',
    sourcemap: development ? 'inline' : false,
    minify: false,
    minifySyntax: !development,
    logLevel: 'info',
    define: {
      __DEV__: JSON.stringify(development),
      __HOT_RELOAD_PORT__: JSON.stringify(hotReloadPort),
    },
    plugins: [...plugins, builtInMaterialPlugin],
  };
}
