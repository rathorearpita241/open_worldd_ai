import 'dotenv/config';

export function loadConfig(env = process.env) {
  const jwtSecret = env.JWT_SECRET;
  if (!jwtSecret || jwtSecret.length < 32 || jwtSecret.startsWith('change-me')) {
    throw new Error('JWT_SECRET must be set to a random string of at least 32 characters');
  }
  return {
    port: Number(env.PORT) || 4000,
    mongoUri: env.MONGODB_URI || 'mongodb://localhost:27017/pulseops',
    jwtSecret,
    jwtExpiresIn: env.JWT_EXPIRES_IN || '8h',
    clientOrigin: env.CLIENT_ORIGIN || 'http://localhost:5173',
  };
}
