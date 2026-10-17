import { Router } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { authenticate, requireRole, signToken } from '../auth.js';
import { notFound, unauthorized } from '../errors.js';
import { loginSchema, parse, registerSchema, roleSchema } from '../validation.js';

const publicUser = (u) => ({ id: u.id, email: u.email, name: u.name, role: u.role });

export function authRoutes({ store, config, bcryptRounds = 12, authRateLimit = 20 }) {
  const router = Router();
  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: authRateLimit,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: { code: 'RATE_LIMITED', message: 'Too many attempts, try again later' } },
  });
  // Compared against when the email is unknown, so response time does not reveal which emails exist.
  const dummyHash = bcrypt.hashSync('not-a-real-password', bcryptRounds);
  const auth = authenticate({ store, config });

  // Self-registration always creates a "developer". Elevated roles are granted by an admin.
  router.post('/auth/register', limiter, async (req, res) => {
    const { email, name, password } = parse(registerSchema, req.body);
    const passwordHash = await bcrypt.hash(password, bcryptRounds);
    const user = await store.createUser({ email, name, passwordHash, role: 'developer' });
    res.status(201).json({ user: publicUser(user), token: signToken(user, config) });
  });

  router.post('/auth/login', limiter, async (req, res) => {
    const { email, password } = parse(loginSchema, req.body);
    const user = await store.findUserByEmail(email);
    const ok = await bcrypt.compare(password, user?.passwordHash ?? dummyHash);
    if (!user || !ok || user.active === false) throw unauthorized('Invalid email or password');
    res.json({ user: publicUser(user), token: signToken(user, config) });
  });

  router.get('/auth/me', auth, (req, res) => res.json({ user: publicUser(req.user) }));

  router.get('/users', auth, requireRole('lead', 'admin'), async (_req, res) => {
    res.json({ users: (await store.listUsers()).filter((u) => u.active !== false).map(publicUser) });
  });

  router.patch('/users/:id/role', auth, requireRole('admin'), async (req, res) => {
    const { role } = parse(roleSchema, req.body);
    const user = await store.updateUserRole(req.params.id, role);
    if (!user) throw notFound('User not found');
    res.json({ user: publicUser(user) });
  });

  return router;
}
