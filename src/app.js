import express from 'express';
import helmet from 'helmet';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAuth } from './auth.js';
import { authRouter } from './routes/auth.js';
import { apiRouter } from './routes/api.js';
import { puzzlesRouter } from './routes/puzzles.js';

const publicDir = fileURLToPath(new URL('../public', import.meta.url));
const require = createRequire(import.meta.url);
// Браузерная ESM-сборка chess.js из node_modules — та же библиотека, что проверяет ходы на сервере.
const chessBrowserModule = join(dirname(require.resolve('chess.js/package.json')), 'dist/esm/chess.js');

export function createApp(options) {
  const auth = createAuth(options);
  const app = express();
  app.disable('x-powered-by');

  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'wasm-unsafe-eval'"], // WASM нужен Stockfish
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        workerSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
      },
    },
    // Сайт может работать по http в локальной сети (проверка с телефона), поэтому без HSTS.
    strictTransportSecurity: false,
  }));

  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.use(express.json({ limit: '300kb' }));
  app.use('/api/auth', authRouter({ auth, authRateLimit: options.authRateLimit ?? 30 }));
  app.use('/api/puzzles', puzzlesRouter({ auth }));
  app.use('/api', apiRouter({ auth }));
  app.use('/api', (req, res) => res.status(404).json({ error: 'Операция не найдена.' }));

  app.get('/vendor/chess.js', (req, res) => res.sendFile(chessBrowserModule));
  app.use(express.static(publicDir, {
    setHeaders: res => res.set('Cache-Control', 'no-cache'),
  }));
  app.use((req, res) => res.status(404).type('text/plain; charset=utf-8').send('Страница не найдена.'));

  // Единый обработчик ошибок: понятный текст для пользователя, подробности — только в консоль.
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    let status = error.status || error.statusCode || 500;
    let message = error.expose ? error.message : 'Ошибка сервера. Попробуйте снова.';
    if (error.type === 'entity.parse.failed') message = 'Некорректный JSON.';
    if (error.type === 'entity.too.large') message = 'Запрос слишком большой.';
    if (error.name === 'ValidationError') { status = 400; message = 'Проверьте введённые данные.'; }
    if (status >= 500) console.error(error);
    res.status(status).json({ error: message });
  });

  return { app, auth };
}
