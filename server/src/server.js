import http from 'node:http';
import { createApp } from './app.js';
import { createRealtime } from './realtime.js';

/** Wires the REST app and Socket.IO onto one HTTP server. */
export function createServer({ store, config, ...appOptions }) {
  const httpServer = http.createServer();
  const realtime = createRealtime({ httpServer, store, config });
  const app = createApp({ store, config, publish: realtime.publish, ...appOptions });
  httpServer.on('request', app);
  return { httpServer, app, realtime };
}
