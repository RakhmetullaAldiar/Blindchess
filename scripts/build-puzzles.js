// Отбор задач из открытой базы Lichess (лицензия CC0) в файл data/puzzles.json.
//
//   npm run puzzles:build                     — скачать потоком с database.lichess.org
//   npm run puzzles:build -- --file путь.zst  — взять уже скачанный файл (.csv или .csv.zst)
//   npm run puzzles:build -- --per-bucket 80  — сколько задач брать на «тему × уровень»
//   npm run puzzles:build -- --patience 100000 — остановиться, если столько строк подряд нет новых задач
//
// Файл базы (~300 МБ) не сохраняется на диск: он читается потоком, распаковывается
// (zstd встроен в Node.js 22.15+) и чтение прекращается, как только все группы заполнены.
import { createReadStream } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { Readable, Transform } from 'node:stream';
import { createZstdDecompress } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';
import { PUZZLE_THEMES, ALL_THEMES, PUZZLE_LEVELS, levelOf } from '../public/js/puzzle-themes.js';

const SOURCE_URL = 'https://database.lichess.org/lichess_db_puzzle.csv.zst';
const OUTPUT = fileURLToPath(new URL('../data/puzzles.json', import.meta.url));

function option(name, fallback) {
  const index = process.argv.indexOf('--' + name);
  return index > -1 ? process.argv[index + 1] : fallback;
}

const perBucket = Number(option('per-bucket', 45));
const maxRows = Number(option('max-rows', 1_000_000)); // ~1/5 базы — этого хватает почти на все группы
// Если столько строк подряд не добавили ни одной задачи — оставшиеся группы слишком редкие, заканчиваем.
const patience = Number(option('patience', 100_000));
const file = option('file', '');

// Проверка: все ходы задачи допустимы в исходной позиции.
function validMoves(fen, moves) {
  try {
    const chess = new Chess(fen);
    for (const uci of moves) chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    return true;
  } catch {
    return false;
  }
}

// Lichess сжимает базу утилитой pzstd: перед каждым кадром zstd стоит «пропускаемый» кадр
// с его размером. Встроенный распаковщик Node.js такие кадры не понимает, поэтому вырезаем их.
function stripSkippableFrames() {
  let buffer = Buffer.alloc(0);
  let passBytes = 0;   // сколько байт текущего кадра zstd ещё передать дальше
  let passAll = false; // обычный zstd без служебных кадров — передаём всё как есть
  return new Transform({
    transform(chunk, encoding, done) {
      buffer = Buffer.concat([buffer, chunk]);
      const out = [];
      while (buffer.length) {
        if (passAll) { out.push(buffer); buffer = Buffer.alloc(0); break; }
        if (passBytes) {
          const part = buffer.subarray(0, passBytes);
          out.push(part);
          passBytes -= part.length;
          buffer = buffer.subarray(part.length);
          continue;
        }
        if (buffer.length < 8) break;
        const magic = buffer.readUInt32LE(0);
        if ((magic & 0xFFFFFFF0) !== 0x184D2A50) { passAll = true; continue; }
        const size = buffer.readUInt32LE(4);
        if (buffer.length < 8 + size) break;
        if (size === 4) passBytes = buffer.readUInt32LE(8); // размер следующего кадра zstd
        buffer = buffer.subarray(8 + size);
      }
      done(null, out.length ? Buffer.concat(out) : undefined);
    },
  });
}

async function openSource(abort) {
  let raw;
  if (file) {
    raw = createReadStream(file);
    if (!file.endsWith('.zst')) return raw;
  } else {
    const response = await fetch(SOURCE_URL, { signal: abort.signal, headers: { 'User-Agent': 'Blindchess puzzle importer' } });
    if (!response.ok) throw new Error(`Lichess ответил ${response.status}`);
    raw = Readable.fromWeb(response.body);
  }
  const decompress = createZstdDecompress();
  // После остановки чтения поток прерывается — эти ошибки ожидаемы.
  raw.on('error', () => {});
  decompress.on('error', error => { if (!abort.signal.aborted) console.error('Ошибка распаковки:', error.message); });
  return raw.pipe(stripSkippableFrames()).pipe(decompress);
}

async function main() {
  const themes = Object.keys(PUZZLE_THEMES);
  const levels = Object.keys(PUZZLE_LEVELS);
  const buckets = new Map();
  for (const theme of themes) for (const level of levels) buckets.set(`${theme}:${level}`, 0);
  const totalBuckets = buckets.size;
  let full = 0;
  const selected = [];
  const abort = new AbortController();
  const source = await openSource(abort);
  const lines = createInterface({ input: source, crlfDelay: Infinity });
  let rows = 0;
  let lastAdded = 0;
  let header = true;
  console.log(`Читаем базу задач Lichess${file ? ' из файла ' + file : ''}…`);

  for await (const line of lines) {
    if (header) { header = false; continue; }
    if (++rows > maxRows || full === totalBuckets || rows - lastAdded > patience) break;
    if (rows % 200_000 === 0) console.log(`  просмотрено ${rows.toLocaleString('ru-RU')} строк, выбрано ${selected.length}`);
    // PuzzleId,FEN,Moves,Rating,RatingDeviation,Popularity,NbPlays,Themes,GameUrl,OpeningTags
    const [id, fen, moves, rating, deviation, popularity, plays, tags, gameUrl] = line.split(',');
    if (Number(popularity) < 80 || Number(plays) < 300 || Number(deviation) > 100) continue;
    const puzzleThemes = tags.split(' ');
    const level = levelOf(Number(rating));
    // Задача попадает в первую незаполненную группу среди своих тем.
    const key = puzzleThemes.map(theme => `${theme}:${level}`).find(bucket => buckets.has(bucket) && buckets.get(bucket) < perBucket);
    if (!key) continue;
    const moveList = moves.split(' ');
    if (moveList.length < 2 || !validMoves(fen, moveList)) continue;
    buckets.set(key, buckets.get(key) + 1);
    if (buckets.get(key) === perBucket) full++;
    lastAdded = rows;
    selected.push({
      id,
      fen,
      moves: moves,
      rating: Number(rating),
      themes: puzzleThemes.filter(theme => theme in ALL_THEMES),
      popularity: Number(popularity),
      plays: Number(plays),
      gameUrl,
    });
  }
  abort.abort();
  source.destroy?.();

  selected.sort((a, b) => a.rating - b.rating);
  await mkdir(fileURLToPath(new URL('../data', import.meta.url)), { recursive: true });
  await writeFile(OUTPUT, JSON.stringify({
    source: 'Lichess puzzle database',
    license: 'CC0 1.0 (public domain) — https://database.lichess.org/#puzzles',
    generatedAt: new Date().toISOString(),
    count: selected.length,
    puzzles: selected,
  }));
  console.log(`Готово: ${selected.length} задач, просмотрено ${rows.toLocaleString('ru-RU')} строк.`);
  const empty = [...buckets].filter(([, count]) => count < perBucket).map(([key, count]) => `${key}=${count}`);
  if (empty.length) console.log('Неполные группы:', empty.join(', '));
  console.log('Файл:', OUTPUT, '— загрузите в MongoDB командой npm run puzzles:import (или просто перезапустите сервер).');
}

main().catch(error => {
  if (error.name === 'AbortError') return;
  console.error('Не удалось собрать задачи:', error.message);
  process.exitCode = 1;
});
