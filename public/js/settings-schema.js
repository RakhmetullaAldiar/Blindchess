// Настройки доступности. Модуль общий для браузера и сервера:
// сервер проверяет ими данные перед сохранением в MongoDB.
export const TEXT_SCALES = [1, 1.25, 1.5, 1.75];
// Основная доска — деревянная; единственная альтернатива — контрастная.
// Старое значение 'metal' из прошлых версий превращается в 'wood'.
export const BOARD_THEMES = ['wood', 'contrast'];

// Уровни Stockfish: глубина поиска и «Skill Level» движка задаются в app.js.
export const STOCKFISH_LEVELS = ['Начинающий', 'Осваиваю основы', 'Уверенный', 'Сильный', 'Максимальный'];

export const DEFAULT_SETTINGS = Object.freeze({
  textScale: 1,            // увеличение текста: 100–175 %
  highContrast: false,     // высокая контрастность интерфейса и доски
  highlightMoves: true,    // подсветка возможных ходов выбранной фигуры и подсказки
  highlightLastMove: true, // подсветка последнего хода и короля под шахом
  voice: false,            // голосовое сопровождение
  cellVoice: false,        // озвучивать клетку при переходе фокуса
  hoverVoice: true,        // называть горячую клавишу кнопки при наведении мыши или фокусе
  speechRate: 1,
  theme: 'wood',
  showEval: false,         // шкала оценки в игре с компьютером (в анализе она есть всегда)
  stockfishLevel: 2,       // 1–5, запоминается между визитами
});

const FLAGS = ['highContrast', 'highlightMoves', 'highlightLastMove', 'voice', 'cellVoice', 'hoverVoice', 'showEval'];

export function sanitizeSettings(input) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const result = { ...DEFAULT_SETTINGS };
  for (const key of FLAGS) if (typeof source[key] === 'boolean') result[key] = source[key];
  if (TEXT_SCALES.includes(Number(source.textScale))) result.textScale = Number(source.textScale);
  if (BOARD_THEMES.includes(source.theme)) result.theme = source.theme;
  const rate = Number(source.speechRate);
  if (Number.isFinite(rate) && rate >= 0.6 && rate <= 1.5) result.speechRate = Math.round(rate * 10) / 10;
  const level = Number(source.stockfishLevel);
  if (Number.isInteger(level) && level >= 1 && level <= STOCKFISH_LEVELS.length) result.stockfishLevel = level;
  return result;
}
