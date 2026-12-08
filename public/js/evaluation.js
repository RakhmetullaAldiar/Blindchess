// Оценка позиции, классификация ходов и точность — по образцу chess.com и Lichess.
import { pieceNames, fileNames } from './chess-helpers.js';

export const MATE_SCORE = 100000;

// Оценка Stockfish дана для стороны, которая ходит. Переводим к взгляду белых.
export function whiteView(line, turn) {
  const sign = turn === 'w' ? 1 : -1;
  return { cp: line.cp * sign, mate: line.mate === null || line.mate === undefined ? null : line.mate * sign };
}

// Вероятность победы белых в процентах (формула Lichess). Используется шкалой оценки.
export function winChance(cp) {
  const clamped = Math.max(-MATE_SCORE, Math.min(MATE_SCORE, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1);
}

// Доля белого цвета на шкале (как на chess.com): при мате шкала заполняется полностью.
export function barPercent({ cp, mate }) {
  if (mate !== null) return mate > 0 ? 100 : mate < 0 ? 0 : (cp >= 0 ? 100 : 0);
  return Math.max(3, Math.min(97, winChance(cp)));
}

// Короткая подпись: «1.3», «M3».
export function evalShort({ cp, mate }) {
  if (mate !== null) return mate === 0 ? '#' : 'M' + Math.abs(mate);
  return (Math.abs(cp) / 100).toFixed(1);
}

// Подпись со знаком: «+1.25», «−0.40», «M3», «−M3».
export function evalSigned({ cp, mate }) {
  if (mate !== null) return (mate < 0 ? '−' : '') + 'M' + Math.abs(mate);
  return (cp >= 0 ? '+' : '−') + (Math.abs(cp) / 100).toFixed(2);
}

export function plural(n, [one, few, many]) {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

// Описание словами — для озвучки и подписи под доской.
export function evalSpoken({ cp, mate }) {
  if (mate !== null) {
    if (mate === 0) return 'Мат на доске.';
    const side = mate > 0 ? 'белых' : 'чёрных';
    const n = Math.abs(mate);
    return `Мат в ${n} ${plural(n, ['ход', 'хода', 'ходов'])} в пользу ${side}.`;
  }
  const side = cp > 0 ? 'белых' : 'чёрных';
  const size = Math.abs(cp);
  const number = (cp >= 0 ? 'плюс ' : 'минус ') + (size / 100).toFixed(1).replace('.', ',');
  if (size < 30) return `Позиция равная (оценка ${number}).`;
  if (size < 100) return `Небольшое преимущество ${side} (оценка ${number}).`;
  if (size < 250) return `Заметное преимущество ${side} (оценка ${number}).`;
  if (size < 500) return `Большое преимущество ${side} (оценка ${number}).`;
  return `Решающее преимущество ${side} (оценка ${number}).`;
}

// Классы ходов как в «Обзоре партии» chess.com.
export const CATEGORIES = {
  best: { label: 'Лучший ход', symbol: '★' },
  excellent: { label: 'Отличный ход', symbol: '!' },
  good: { label: 'Хороший ход', symbol: '✓' },
  inaccuracy: { label: 'Неточность', symbol: '?!' },
  mistake: { label: 'Ошибка', symbol: '?' },
  blunder: { label: 'Зевок', symbol: '??' },
};

// loss — сколько процентов вероятности победы потерял игрок своим ходом.
export function classifyMove(loss, isBest) {
  if (isBest || loss <= 0.5) return 'best';
  if (loss <= 2) return 'excellent';
  if (loss <= 5) return 'good';
  if (loss <= 10) return 'inaccuracy';
  if (loss <= 20) return 'mistake';
  return 'blunder';
}

// Точность хода по формуле Lichess (0–100 %).
export function moveAccuracy(loss) {
  return Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669));
}

const FIGURINES = { K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘' };

// «Nf3» → «♘f3»: фигурная запись, как в списке ходов chess.com.
export function figurine(san) {
  return san.replace(/[KQRBN]/g, letter => FIGURINES[letter] + '︎');
}

// Короткое описание хода для экранного диктора: «конь эф 3, взятие, шах».
export function shortSpoken(move) {
  if (move.flags.includes('k')) return 'короткая рокировка';
  if (move.flags.includes('q')) return 'длинная рокировка';
  const square = fileNames[move.to.charCodeAt(0) - 97] + ' ' + move.to[1];
  return `${pieceNames[move.piece]} ${square}`
    + (move.captured ? ', взятие' : '')
    + (move.promotion ? ', превращение в ' + pieceNames[move.promotion] : '')
    + (move.san.includes('#') ? ', мат' : move.san.includes('+') ? ', шах' : '');
}
