import mongoose from 'mongoose';
import { loadConfig } from './config.js';
import { createServer } from './server.js';
import { createMongoStore } from './store/mongoStore.js';

const config = loadConfig();
await mongoose.connect(config.mongoUri);
const store = createMongoStore();
await store.init();

const { httpServer } = createServer({ store, config });
httpServer.listen(config.port, () => {
  console.log(`PulseOps API + Socket.IO listening on :${config.port}`);
});
