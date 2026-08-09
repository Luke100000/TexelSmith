import { build } from 'esbuild';
import { createBuildOptions } from './esbuild.config.mjs';

await build(
  createBuildOptions({
    development: false,
    hotReloadPort: 0,
  }),
);
