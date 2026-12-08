// Горячие клавиши — один список для справки, значков-подсказок и озвучки при наведении.
// keys   — как клавиша показана на экране;
// aria   — значение aria-keyshortcuts для экранного диктора (null — не задавать);
// speech — как клавишу произносит голос (латинская буква и та же клавиша на русской раскладке);
// targets — элементы страницы, при наведении на которые звучит подсказка.
export const SECTION_KEYS = ['home', 'play', 'online', 'analysis', 'learn'];

export const HOTKEYS = [
  { group: 'Навигация по сайту', keys: 'Alt+1', speech: 'Альт плюс один', action: 'Главная страница', targets: ['[data-mode="home"]'] },
  { group: 'Навигация по сайту', keys: 'Alt+2', speech: 'Альт плюс два', action: 'Игра с компьютером', targets: ['[data-mode="play"]'] },
  { group: 'Навигация по сайту', keys: 'Alt+3', speech: 'Альт плюс три', action: 'Онлайн-игра', targets: ['[data-mode="online"]'] },
  { group: 'Навигация по сайту', keys: 'Alt+4', speech: 'Альт плюс четыре', action: 'Анализ партий', targets: ['[data-mode="analysis"]'] },
  { group: 'Навигация по сайту', keys: 'Alt+5', speech: 'Альт плюс пять', action: 'Задачи и уроки', targets: ['[data-mode="learn"]'] },
  { group: 'Навигация по сайту', keys: 'Alt+0', speech: 'Альт плюс ноль', action: 'Настройки доступности', targets: ['#settings-toggle', '#settings-heading'] },
  { group: 'Навигация по сайту', keys: 'Alt+A', speech: 'Альт плюс а, на русской раскладке эф', action: 'Аккаунт: вход, профиль и партии', targets: ['#account'] },
  { group: 'Навигация по сайту', keys: 'Alt+H', speech: 'Альт плюс аш, на русской раскладке эр', action: 'Справка по горячим клавишам', targets: ['#help'] },

  { group: 'Доска', keys: 'Alt+B', speech: 'Альт плюс бэ, на русской раскладке и', action: 'Перейти к доске', targets: ['#board-heading'] },
  { group: 'Доска', keys: 'Стрелки', aria: null, speech: 'Стрелки', action: 'Перемещение по клеткам доски' },
  { group: 'Доска', keys: 'Enter / Пробел', aria: null, speech: 'Энтер или пробел', action: 'Выбрать фигуру или сделать ход' },
  { group: 'Доска', keys: 'Escape', aria: null, speech: 'Эскейп', action: 'Отменить выбор фигуры' },

  { group: 'Озвучка', keys: 'Alt+V', speech: 'Альт плюс вэ, на русской раскладке эм', action: 'Озвучить все фигуры на доске', targets: ['#read-all'] },
  { group: 'Озвучка', keys: 'Alt+R', speech: 'Альт плюс эр, на русской раскладке ка', action: 'Повторить последнее сообщение' },
  { group: 'Озвучка', keys: 'Alt+S', speech: 'Альт плюс эс, на русской раскладке ы', action: 'Включить или выключить голосовое сопровождение', targets: ['#voice'] },
  { group: 'Озвучка', keys: 'Alt+X', speech: 'Альт плюс икс, на русской раскладке че', action: 'Остановить речь', targets: ['#stop-speech'] },

  { group: 'Удобство чтения', keys: 'Alt+T', speech: 'Альт плюс тэ, на русской раскладке е', action: 'Изменить размер текста', targets: ['#text-scale-legend'] },
  { group: 'Удобство чтения', keys: 'Alt+C', speech: 'Альт плюс цэ, на русской раскладке эс', action: 'Высокая контрастность', targets: ['#high-contrast'] },
  { group: 'Удобство чтения', keys: 'Alt+L', speech: 'Альт плюс эль, на русской раскладке дэ', action: 'Подсветка ходов', targets: ['#highlight-moves'] },

  { group: 'Stockfish и анализ', keys: 'Alt+↑ / Alt+↓', aria: 'Alt+ArrowUp Alt+ArrowDown', speech: 'Альт плюс стрелка вверх или стрелка вниз', action: 'Повысить или понизить уровень Stockfish', targets: ['#level'] },
  { group: 'Stockfish и анализ', keys: 'Alt+E', speech: 'Альт плюс е, на русской раскладке у', action: 'Озвучить оценку позиции и лучший ход', targets: ['#evaluate-position', '#speak-best'] },
  { group: 'Stockfish и анализ', keys: '← / →', aria: 'ArrowLeft ArrowRight', speech: 'стрелка влево или вправо, когда фокус не на доске', action: 'Предыдущий или следующий ход в анализе', targets: ['#previous-position', '#next-position'] },
];

// Где значок с клавишей не нужен: кнопки-иконки и кнопка аккаунта.
export const NO_CHIP = new Set(['#settings-toggle', '#account', '#previous-position', '#next-position']);

export const hoverText = entry => `${entry.action}. Горячая клавиша: ${entry.speech}.`;
export const rowText = entry => `${entry.speech} — ${entry.action}.`;
