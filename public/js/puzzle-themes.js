// Темы задач Lichess и их русские названия. Общий модуль для сервера и браузера:
// используется при отборе задач, в API и в интерфейсе. Порядок — порядок в выпадающем списке.
export const PUZZLE_THEMES = {
  mateIn1: 'Мат в 1 ход',
  mateIn2: 'Мат в 2 хода',
  mateIn3: 'Мат в 3 хода',
  backRankMate: 'Мат по последней горизонтали',
  fork: 'Вилка',
  pin: 'Связка',
  skewer: 'Сквозной удар',
  discoveredAttack: 'Вскрытое нападение',
  doubleCheck: 'Двойной шах',
  hangingPiece: 'Незащищённая фигура',
  trappedPiece: 'Пойманная фигура',
  sacrifice: 'Жертва',
  deflection: 'Отвлечение',
  attraction: 'Завлечение',
  promotion: 'Превращение пешки',
  defensiveMove: 'Защитный ход',
  quietMove: 'Тихий ход',
  endgame: 'Эндшпиль',
};

// Дополнительные теги: не выбираются в фильтре, но показываются в описании задачи.
export const EXTRA_THEMES = {
  mateIn4: 'Мат в 4 хода',
  mateIn5: 'Мат в 5 ходов',
  smotheredMate: 'Спёртый мат',
  xRayAttack: 'Рентген',
  zugzwang: 'Цугцванг',
  interference: 'Перекрытие',
  intermezzo: 'Промежуточный ход',
  clearance: 'Освобождение поля',
  capturingDefender: 'Уничтожение защитника',
  exposedKing: 'Открытый король',
  kingsideAttack: 'Атака на королевском фланге',
  queensideAttack: 'Атака на ферзевом фланге',
  advancedPawn: 'Продвинутая пешка',
  opening: 'Дебют',
  middlegame: 'Миттельшпиль',
  rookEndgame: 'Ладейный эндшпиль',
  pawnEndgame: 'Пешечный эндшпиль',
  queenEndgame: 'Ферзевый эндшпиль',
  bishopEndgame: 'Слоновый эндшпиль',
  knightEndgame: 'Коневой эндшпиль',
};

export const ALL_THEMES = { ...PUZZLE_THEMES, ...EXTRA_THEMES };

// Уровни сложности по рейтингу задачи.
export const PUZZLE_LEVELS = {
  easy: { label: 'Лёгкие (до 1200)', min: 0, max: 1199 },
  medium: { label: 'Средние (1200–1699)', min: 1200, max: 1699 },
  hard: { label: 'Сложные (1700–2199)', min: 1700, max: 2199 },
  expert: { label: 'Очень сложные (2200+)', min: 2200, max: 4000 },
};

export function levelOf(rating) {
  return Object.entries(PUZZLE_LEVELS).find(([, level]) => rating >= level.min && rating <= level.max)?.[0] || 'expert';
}
