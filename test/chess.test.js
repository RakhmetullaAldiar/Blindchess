import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { puzzles } from '../public/js/learning.js';
import { summaryText, spokenMove, statusText } from '../public/js/chess-helpers.js';
import { sanitizeSettings, DEFAULT_SETTINGS } from '../public/js/settings-schema.js';
import { eloDelta } from '../src/socket/rating.js';
import { gameOutcome } from '../src/socket/GameManager.js';

test('Правила шахмат, PGN и учебные позиции', () => {
  const game = new Chess();
  assert.throws(() => game.move({ from: 'e2', to: 'e5' }));
  game.move('e4'); game.move('e5'); game.move('Nf3');
  const copy = new Chess();
  copy.loadPgn(game.pgn());
  assert.equal(copy.fen(), game.fen());
  const castle = new Chess('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  assert.ok(castle.move('O-O').flags.includes('k'));
  const ep = new Chess();
  for (const move of ['e4', 'a6', 'e5', 'd5']) ep.move(move);
  assert.ok(ep.move('exd6').flags.includes('e'));
  const promotion = new Chess('7k/P7/8/8/8/8/8/7K w - - 0 1');
  assert.equal(promotion.move({ from: 'a7', to: 'a8', promotion: 'n' }).promotion, 'n');
  for (const puzzle of puzzles) {
    const current = new Chess(puzzle.fen);
    assert.ok(current.moves({ verbose: true }).some(move => {
      const candidate = new Chess(puzzle.fen);
      candidate.move(move);
      return candidate.isCheckmate();
    }), puzzle.id + ' имеет решение');
  }
});

test('Озвучка: краткая сводка и описание ходов', () => {
  const game = new Chess();
  assert.equal(summaryText(game), 'Начальная позиция. Ход белых.');
  const move = game.move('e4');
  assert.equal(summaryText(game), spokenMove(move) + ' Ход чёрных.');
  assert.equal(spokenMove(move), 'Белые: пешка, е 2 — е 4.');
  const castle = new Chess('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  assert.equal(spokenMove(castle.move('O-O')), 'Белые: короткая рокировка.');
  const mate = new Chess();
  for (const san of ['f3', 'e5', 'g4']) mate.move(san);
  const last = mate.move('Qh4#');
  assert.match(spokenMove(last), /Мат\.$/);
  assert.equal(statusText(mate), 'Мат. Победили чёрные.');
});

test('Настройки доступности проверяются и дополняются значениями по умолчанию', () => {
  assert.deepEqual(sanitizeSettings(null), DEFAULT_SETTINGS);
  const settings = sanitizeSettings({ textScale: 1.5, highContrast: true, voice: 'yes', speechRate: 9, theme: 'neon', hacker: 1 });
  assert.equal(settings.textScale, 1.5);
  assert.equal(settings.highContrast, true);
  assert.equal(settings.voice, false);
  assert.equal(settings.speechRate, 1);
  assert.equal(settings.theme, 'wood');
  assert.ok(!('hacker' in settings));
  assert.equal(sanitizeSettings({ textScale: 3 }).textScale, 1);
  // Остались только деревянная (основная) и контрастная доски.
  assert.equal(sanitizeSettings({ theme: 'metal' }).theme, 'wood');
  assert.equal(sanitizeSettings({ theme: 'contrast' }).theme, 'contrast');
  // Уровень Stockfish 1–5 запоминается в настройках.
  assert.equal(sanitizeSettings({}).stockfishLevel, 2);
  assert.equal(sanitizeSettings({ stockfishLevel: 5 }).stockfishLevel, 5);
  assert.equal(sanitizeSettings({ stockfishLevel: 9 }).stockfishLevel, 2);
  assert.equal(sanitizeSettings({ stockfishLevel: 2.5 }).stockfishLevel, 2);
});

test('Рейтинг Эло и итоги онлайн-партии', () => {
  assert.equal(eloDelta(1200, 1200, 1), 16);
  assert.equal(eloDelta(1200, 1200, 0.5), 0);
  assert.equal(eloDelta(1200, 1200, 0), -16);
  assert.ok(eloDelta(1000, 1400, 1) > 16, 'победа над сильным даёт больше очков');
  const mate = new Chess();
  for (const san of ['f3', 'e5', 'g4', 'Qh4#']) mate.move(san);
  assert.deepEqual(gameOutcome(mate), { result: '0-1', reason: 'checkmate' });
  assert.deepEqual(gameOutcome(new Chess('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1')), { result: '1/2-1/2', reason: 'stalemate' });
  assert.deepEqual(gameOutcome(new Chess('8/8/8/8/8/8/k7/7K w - - 0 1')), { result: '1/2-1/2', reason: 'insufficient' });
  assert.equal(gameOutcome(new Chess()), null);
});

test('Шкала оценки, классы ходов и точность', async () => {
  const { winChance, barPercent, evalShort, evalSigned, evalSpoken, whiteView, classifyMove, moveAccuracy, figurine, shortSpoken } = await import('../public/js/evaluation.js');
  assert.equal(Math.round(winChance(0)), 50);
  assert.ok(winChance(300) > 70 && winChance(-300) < 30);
  assert.equal(Math.round(winChance(200) + winChance(-200)), 100, 'шкала симметрична');
  assert.equal(barPercent({ cp: 100000, mate: 3 }), 100);
  assert.equal(barPercent({ cp: -100000, mate: -2 }), 0);
  assert.equal(barPercent({ cp: 5000, mate: null }), 97, 'без мата шкала не заполняется до конца');
  assert.deepEqual(whiteView({ cp: 120, mate: null }, 'b'), { cp: -120, mate: null });
  assert.deepEqual(whiteView({ cp: 100000, mate: 2 }, 'b'), { cp: -100000, mate: -2 });
  assert.equal(evalShort({ cp: 134, mate: null }), '1.3');
  assert.equal(evalShort({ cp: 100000, mate: 3 }), 'M3');
  assert.equal(evalSigned({ cp: -40, mate: null }), '−0.40');
  assert.match(evalSpoken({ cp: 15, mate: null }), /равная/);
  assert.match(evalSpoken({ cp: -180, mate: null }), /Заметное преимущество чёрных/);
  assert.match(evalSpoken({ cp: 100000, mate: 2 }), /Мат в 2 хода в пользу белых/);
  assert.equal(classifyMove(30, true), 'best');
  assert.equal(classifyMove(1, false), 'excellent');
  assert.equal(classifyMove(4, false), 'good');
  assert.equal(classifyMove(8, false), 'inaccuracy');
  assert.equal(classifyMove(15, false), 'mistake');
  assert.equal(classifyMove(40, false), 'blunder');
  assert.ok(moveAccuracy(0) > 99 && moveAccuracy(50) < 15);
  assert.equal(figurine('Nxf3+'), '♘\uFE0Exf3+');
  const move = new Chess().move('Nf3');
  assert.equal(shortSpoken(move), 'конь эф 3');
});

test('Каждая задача из data/puzzles.json корректна', async t => {
  const { existsSync, readFileSync } = await import('node:fs');
  const { ALL_THEMES } = await import('../public/js/puzzle-themes.js');
  const file = new URL('../data/puzzles.json', import.meta.url);
  if (!existsSync(file)) return t.skip('нет data/puzzles.json (npm run puzzles:build)');
  const { puzzles: list } = JSON.parse(readFileSync(file, 'utf8'));
  assert.ok(list.length > 100);
  const ids = new Set();
  for (const item of list) {
    assert.ok(!ids.has(item.id), 'повтор задачи ' + item.id);
    ids.add(item.id);
    assert.ok(item.themes.every(theme => theme in ALL_THEMES), item.id);
    const chess = new Chess(item.fen);
    for (const uci of item.moves.split(' ')) chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    if (item.themes.some(theme => /^mateIn\d$/.test(theme))) assert.ok(chess.isCheckmate(), item.id + ' заканчивается матом');
  }
});

test('Горячие клавиши: описания, произношение и кнопки на странице', async () => {
  const { readFileSync } = await import('node:fs');
  const { HOTKEYS, SECTION_KEYS } = await import('../public/js/hotkeys.js');
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const keys = HOTKEYS.map(entry => entry.keys);
  assert.equal(new Set(keys).size, keys.length, 'клавиши не повторяются');
  for (const entry of HOTKEYS) {
    assert.ok(entry.group && entry.action && entry.speech, entry.keys);
    assert.ok(!/[A-Z]/.test(entry.speech.replace(/^Альт/, '')), `${entry.keys}: латинские буквы произносятся по-русски`);
    for (const target of entry.targets || []) {
      const id = target.match(/^#(.+)$/)?.[1];
      const section = target.match(/data-mode="(.+)"/)?.[1];
      assert.ok(id ? html.includes(`id="${id}"`) : html.includes(`data-mode="${section}"`), `${entry.keys}: нет элемента ${target}`);
    }
  }
  SECTION_KEYS.forEach((section, index) => {
    assert.ok(html.includes(`data-mode="${section}"`));
    assert.ok(keys.includes(`Alt+${index + 1}`), `раздел ${section} доступен по Alt+${index + 1}`);
  });
  assert.equal(sanitizeSettings({}).hoverVoice, true);
  assert.equal(sanitizeSettings({ hoverVoice: false }).hoverVoice, false);
});
