import { context } from 'esbuild';
import { WebSocket, WebSocketServer } from 'ws';
import { createBuildOptions, outputFile } from './esbuild.config.mjs';

const DEFAULT_HOT_RELOAD_PORT = 32_321;
const requestedPort = Number.parseInt(
  process.env.TEXELSMITH_HOT_RELOAD_PORT ?? String(DEFAULT_HOT_RELOAD_PORT),
  10,
);

if (!Number.isInteger(requestedPort) || requestedPort < 1 || requestedPort > 65_535) {
  throw new Error('TEXELSMITH_HOT_RELOAD_PORT must be an integer between 1 and 65535.');
}

const clients = new Set();
let initialBuildComplete = false;

const reloadPlugin = {
  name: 'texelsmith-hot-reload',
  setup(build) {
    build.onEnd((result) => {
      if (result.errors.length > 0) return;

      if (initialBuildComplete) {
        for (const client of clients) {
          if (client.readyState === WebSocket.OPEN) {
            client.send('reload');
          }
        }
      }

      initialBuildComplete = true;
    });
  },
};

const reloadServer = new WebSocketServer({
  host: '127.0.0.1',
  port: requestedPort,
});

reloadServer.on('connection', (client) => {
  clients.add(client);
  client.on('close', () => clients.delete(client));
});

await new Promise((resolve, reject) => {
  reloadServer.once('listening', resolve);
  reloadServer.once('error', reject);
});

const buildContext = await context(
  createBuildOptions({
    development: true,
    hotReloadPort: requestedPort,
    plugins: [reloadPlugin],
  }),
);

await buildContext.watch();

console.log(`TexelSmith development bundle: ${outputFile}`);
console.log(`Hot reload server: ws://127.0.0.1:${requestedPort}`);
console.log('Load the bundle once in Blockbench, then leave this process running.');

let shuttingDown = false;
const shutdown = async () => {
  if (shuttingDown) return;
  shuttingDown = true;

  for (const client of clients) {
    client.close();
  }

  await buildContext.dispose();
  await new Promise((resolve) => reloadServer.close(resolve));
};

process.once('SIGINT', async () => {
  await shutdown();
  process.exit(0);
});

process.once('SIGTERM', async () => {
  await shutdown();
  process.exit(0);
});
