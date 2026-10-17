// Creates the first admin from ADMIN_EMAIL / ADMIN_PASSWORD (env vars; never hard-coded).
//   ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='long-password' npm run seed:admin

import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { loadConfig } from '../config.js';
import { createMongoStore } from '../store/mongoStore.js';
import { loginSchema } from '../validation.js';

const config = loadConfig();
const { ADMIN_EMAIL, ADMIN_PASSWORD, ADMIN_NAME = 'Admin' } = process.env;
if (!ADMIN_EMAIL || !ADMIN_PASSWORD || ADMIN_PASSWORD.length < 10) {
  console.error('Set ADMIN_EMAIL and ADMIN_PASSWORD (at least 10 characters).');
  process.exit(1);
}
const { email } = loginSchema.parse({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });

await mongoose.connect(config.mongoUri);
const store = createMongoStore();
await store.init();

const existing = await store.findUserByEmail(email);
if (existing) {
  await store.updateUserRole(existing.id, 'admin');
  console.log(`Existing user ${email} is now an admin.`);
} else {
  await store.createUser({ email, name: ADMIN_NAME, passwordHash: await bcrypt.hash(ADMIN_PASSWORD, 12), role: 'admin' });
  console.log(`Admin ${email} created.`);
}
await mongoose.disconnect();
