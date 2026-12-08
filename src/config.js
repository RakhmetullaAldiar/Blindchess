import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Переменные окружения читаются из .env (встроенная функция Node.js, без dotenv).
const envFile = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const production = process.env.NODE_ENV === 'production';
if (production && !process.env.JWT_SECRET) {
  throw new Error('В production необходимо задать JWT_SECRET.');
}
if (!process.env.JWT_SECRET) {
  console.warn('JWT_SECRET не задан — используется учебный секрет. Создайте файл .env по образцу .env.example.');
}

export const config = {
  host: process.env.HOST || '127.0.0.1',
  port: Number(process.env.PORT) || 3000,
  mongoUri: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/blindchess',
  jwtSecret: process.env.JWT_SECRET || 'blindchess-dev-secret-change-me',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  abandonSeconds: Number(process.env.ABANDON_SECONDS) || 60,
  authRateLimit: Number(process.env.AUTH_RATE_LIMIT) || 30,
};
