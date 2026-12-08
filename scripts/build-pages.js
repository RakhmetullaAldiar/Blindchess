// Сборка демо-версии для GitHub Pages в папку _site.
// Pages раздаёт только статические файлы, поэтому копируем:
//   public/                    — страница, стили, скрипты, Stockfish;
//   chess.js (ESM-сборка)      — в vendor/chess.js (на сервере её отдаёт Express);
//   data/puzzles.json          — задачи Lichess (на сервере они в MongoDB).
// Без сервера сайт сам переходит в демо-режим: аккаунты и онлайн-игра отключены.
// Запуск: npm run build:pages
import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = join(root, '_site');
const require = createRequire(import.meta.url);
const chessModule = join(dirname(require.resolve('chess.js/package.json')), 'dist/esm/chess.js');

await rm(out, { recursive: true, force: true });
await cp(join(root, 'public'), out, { recursive: true });
await mkdir(join(out, 'vendor'), { recursive: true });
await cp(chessModule, join(out, 'vendor/chess.js'));
await mkdir(join(out, 'data'), { recursive: true });
await cp(join(root, 'data/puzzles.json'), join(out, 'data/puzzles.json'));
// Без этого файла GitHub Pages обрабатывает сайт Jekyll'ом и может пропустить часть файлов.
await writeFile(join(out, '.nojekyll'), '');
console.log('Демо-версия собрана в', out);
