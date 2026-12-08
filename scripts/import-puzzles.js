// Принудительно загружает data/puzzles.json в MongoDB (заменяя прежние задачи).
// Обычно не нужен: сервер сам загружает задачи при запуске, если их нет в базе.
// Запуск: npm run puzzles:import
import { config } from '../src/config.js';
import { connectDatabase, disconnectDatabase } from '../src/db.js';
import { importPuzzles } from '../src/puzzles.js';

try {
  await connectDatabase(config.mongoUri);
  const result = await importPuzzles({ force: true });
  console.log(result.skipped ? 'Задачи не загружены: ' + result.reason : `Загружено задач: ${result.imported}`);
} catch (error) {
  console.error('Не удалось загрузить задачи:', error.message);
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}
