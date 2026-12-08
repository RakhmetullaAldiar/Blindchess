export const pieceNames = { p:'пешка', n:'конь', b:'слон', r:'ладья', q:'ферзь', k:'король' };
export const fileNames = ['а','бэ','цэ','дэ','е','эф','жэ','аш'];
export const coordinate = square => fileNames[square.charCodeAt(0) - 97] + ' ' + square[1];

export function spokenMove(move) {
  const side = move.color === 'w' ? 'Белые' : 'Чёрные';
  let text;
  if (move.flags.includes('k')) text = side + ': короткая рокировка';
  else if (move.flags.includes('q')) text = side + ': длинная рокировка';
  else text = `${side}: ${pieceNames[move.piece]}, ${coordinate(move.from)} — ${coordinate(move.to)}`
    + (move.captured ? ', взятие: ' + pieceNames[move.captured] : '')
    + (move.flags.includes('e') ? ', на проходе' : '')
    + (move.promotion ? ', превращение: ' + pieceNames[move.promotion] : '');
  return text + (move.san.includes('#') ? '. Мат.' : move.san.includes('+') ? '. Шах.' : '.');
}

export function statusText(game) {
  if (game.isCheckmate()) return `Мат. Победили ${game.turn() === 'w' ? 'чёрные' : 'белые'}.`;
  if (game.isStalemate()) return 'Пат. Ничья.';
  if (game.isThreefoldRepetition()) return 'Ничья: троекратное повторение позиции.';
  if (game.isInsufficientMaterial()) return 'Ничья: недостаточно материала.';
  if (game.isDraw()) return 'Ничья по правилу 50 ходов.';
  return `${game.turn() === 'w' ? 'Ход белых' : 'Ход чёрных'}${game.isCheck() ? '. Шах.' : '.'}`;
}

// Кнопка возле заголовка читает эту короткую сводку, а не список фигур.
export function summaryText(game, lastMove = game.history({ verbose:true }).at(-1)) {
  return (lastMove ? spokenMove(lastMove) + ' ' : 'Начальная позиция. ') + statusText(game);
}

export function uciMove(game, uci) {
  return game.move({ from:uci.slice(0,2), to:uci.slice(2,4), promotion:uci[4] || 'q' });
}

export function evaluationText(value, turn) {
  const sign = turn === 'w' ? 1 : -1;
  if (value.mate !== null) return `Мат ${value.mate * sign > 0 ? 'в пользу белых' : 'в пользу чёрных'} за ${Math.abs(value.mate)} ходов`;
  const score = value.cp * sign / 100;
  return (score >= 0 ? '+' : '') + score.toFixed(2) + ' (в пользу белых при плюсе)';
}
