import mongoose from 'mongoose';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createMongoStore } from './store/mongoStore.js';

const config = loadConfig();
await mongoose.connect(config.mongoUri);
const store = createMongoStore();
await store.init();

createApp({ store, config }).listen(config.port, () => {
  console.log(`PulseOps API listening on :${config.port}`);
});
