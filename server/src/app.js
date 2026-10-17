import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { errorHandler, notFoundHandler } from './errors.js';
import { authRoutes } from './routes/auth.js';
import { incidentRoutes } from './routes/incidents.js';

/**
 * Build the Express app. Dependencies are injected so tests can use the in-memory
 * store and Milestone 3 can pass a Socket.IO-backed `publish`.
 */
export function createApp({ store, config, publish, now, bcryptRounds, authRateLimit } = {}) {
  const app = express();
  app.use(helmet());
  app.use(cors({ origin: config.clientOrigin }));
  app.use(express.json({ limit: '100kb' }));

  app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
  app.use('/api', authRoutes({ store, config, bcryptRounds, authRateLimit }));
  app.use('/api/incidents', incidentRoutes({ store, config, publish, now }));

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
