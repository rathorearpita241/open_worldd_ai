import jwt from 'jsonwebtoken';
import { forbidden, unauthorized } from './errors.js';

export const ROLES = ['admin', 'lead', 'developer'];

export function signToken(user, { jwtSecret, jwtExpiresIn }) {
  return jwt.sign({ sub: user.id, role: user.role }, jwtSecret, { expiresIn: jwtExpiresIn, algorithm: 'HS256' });
}

export function verifyToken(token, jwtSecret) {
  return jwt.verify(token, jwtSecret, { algorithms: ['HS256'] });
}

/** Authenticates the Bearer token and loads the user fresh from the store, so
 *  role changes and deactivation take effect immediately. */
export function authenticate({ store, config }) {
  return async (req, _res, next) => {
    try {
      const header = req.headers.authorization || '';
      const [scheme, token] = header.split(' ');
      if (scheme !== 'Bearer' || !token) throw unauthorized();
      let payload;
      try {
        payload = verifyToken(token, config.jwtSecret);
      } catch {
        throw unauthorized('Invalid or expired token');
      }
      const user = await store.findUserById(payload.sub);
      if (!user || user.active === false) throw unauthorized('Invalid or expired token');
      req.user = user;
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function requireRole(...roles) {
  return (req, _res, next) => (roles.includes(req.user?.role) ? next() : next(forbidden()));
}

export const isLeadOrAdmin = (user) => user.role === 'lead' || user.role === 'admin';
