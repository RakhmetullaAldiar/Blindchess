import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Puzzle } from './models/Puzzle.js';

export const PUZZLES_FILE = fileURLToPath(new URL('../data/puzzles.json', import.meta.url));

// Загружает задачи из data/puzzles.json в MongoDB.
// Без force загрузка пропускается, если в базе уже столько же задач, сколько в файле.
export async function importPuzzles({ force = false, file = PUZZLES_FILE } = {}) {
  if (!existsSync(file)) return { imported: 0, skipped: true, reason: 'нет файла ' + file };
  const data = JSON.parse(await readFile(file, 'utf8'));
  const count = await Puzzle.estimatedDocumentCount();
  if (!force && count === data.puzzles.length) return { imported: 0, skipped: true, total: count };
  await Puzzle.deleteMany({});
  const documents = data.puzzles.map(puzzle => ({
    _id: puzzle.id,
    fen: puzzle.fen,
    moves: puzzle.moves.split(' '),
    rating: puzzle.rating,
    themes: puzzle.themes,
    popularity: puzzle.popularity,
    plays: puzzle.plays,
    gameUrl: puzzle.gameUrl,
  }));
  for (let i = 0; i < documents.length; i += 1000) await Puzzle.insertMany(documents.slice(i, i + 1000), { ordered: false });
  return { imported: documents.length, skipped: false, total: documents.length };
}
