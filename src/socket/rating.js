// Рейтинг Эло. score — результат белых: 1 победа, 0.5 ничья, 0 поражение.
// Возвращает изменение рейтинга белых; у чёрных оно с обратным знаком.
export function eloDelta(whiteRating, blackRating, score, k = 32) {
  const expected = 1 / (1 + 10 ** ((blackRating - whiteRating) / 400));
  return Math.round(k * (score - expected));
}
