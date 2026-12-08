import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { config } from './config.js';
import { connectDatabase, disconnectDatabase } from './db.js';
import { createApp } from './app.js';
import { attachSocket } from './socket/index.js';
import { importPuzzles } from './puzzles.js';

// Запуск: MongoDB → Express → Socket.io → восстановление незавершённых онлайн-партий.
export async function startServer(overrides = {}) {
  const options = { ...config, ...overrides };
  await connectDatabase(options.mongoUri);
  // Задачи из data/puzzles.json попадают в MongoDB автоматически при первом запуске.
  const puzzles = await importPuzzles().catch(error => ({ imported: 0, skipped: true, reason: error.message }));
  const { app, auth } = createApp(options);
  const httpServer = createServer(app);
  const { io, manager } = attachSocket(httpServer, { auth, abandonMs: options.abandonSeconds * 1000 });
  const restored = await manager.restoreActiveGames();
  await new Promise((done, failed) => {
    httpServer.once('error', failed);
    httpServer.listen(options.port, options.host, done);
  });

  async function close() {
    manager.close();
    await new Promise(done => io.close(() => done()));
    await disconnectDatabase();
  }

  return { app, httpServer, io, manager, restored, puzzles, close, port: httpServer.address().port };
}

const isEntryPoint = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isEntryPoint) {
  try {
    const server = await startServer();
    const shownHost = config.host === '0.0.0.0' ? 'localhost' : config.host;
    console.log(`Blindchess запущен: http://${shownHost}:${server.port}`);
    if (server.restored) console.log(`Восстановлено незавершённых онлайн-партий: ${server.restored}`);
    if (server.puzzles.imported) console.log(`Загружено задач в MongoDB: ${server.puzzles.imported}`);
    if (server.puzzles.reason) console.warn('Задачи не загружены: ' + server.puzzles.reason);
    let stopping = false;
    const shutdown = async () => {
      if (stopping) return;
      stopping = true;
      await server.close();
      process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  } catch (error) {
    if (error.name === 'MongooseServerSelectionError' || error.name === 'MongoServerSelectionError') {
      console.error(`Не удалось подключиться к MongoDB (${config.mongoUri}).`);
      console.error('Запустите MongoDB или укажите MONGODB_URI в файле .env.');
    } else if (error.code === 'EADDRINUSE') {
      console.error(`Порт ${config.port} занят. Остановите другой сервер или задайте PORT в .env.`);
    } else {
      console.error(error);
    }
    process.exit(1);
  }
}
