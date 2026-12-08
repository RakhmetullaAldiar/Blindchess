import { Chess } from '../vendor/chess.js';
import { Engine, LiveAnalysis } from './engine.js';
import { puzzles as beginnerPuzzles, lessons } from './learning.js';
import { pieceNames, coordinate, spokenMove, statusText, summaryText, uciMove } from './chess-helpers.js';
import { TEXT_SCALES, STOCKFISH_LEVELS, sanitizeSettings } from './settings-schema.js';
import { loadLocalSettings, saveLocalSettings, applySettings } from './settings.js';
import { ALL_THEMES, PUZZLE_THEMES, PUZZLE_LEVELS } from './puzzle-themes.js';
import {
  MATE_SCORE, whiteView, winChance, barPercent, evalShort, evalSigned, evalSpoken, plural,
  CATEGORIES, classifyMove, moveAccuracy, figurine, shortSpoken,
} from './evaluation.js';
import { Speech } from './speech.js';
import { BoardView } from './board.js';
import { api, getToken, setToken, clearToken, onUnauthorized } from './api.js';
import { OnlineClient } from './online.js';
import { HOTKEYS, SECTION_KEYS, NO_CHIP, hoverText, rowText } from './hotkeys.js';

const $ = id => document.getElementById(id);
const other = color => (color === 'w' ? 'b' : 'w');
const colorWord = color => (color === 'w' ? 'белыми' : 'чёрными');

const MODES = {
  home: { title: 'Главная' },
  play: { eyebrow: 'ИГРА СО STOCKFISH', title: 'Игра с компьютером', subtitle: 'Тренируйтесь со Stockfish в своём темпе и слушайте каждый ход.' },
  online: { eyebrow: 'ИГРА С ЛЮДЬМИ', title: 'Онлайн-игра', subtitle: 'Играйте с другими людьми в реальном времени. Ходы соперника озвучиваются.' },
  analysis: { eyebrow: 'УЧИТЕСЬ НА СВОИХ ХОДАХ', title: 'Анализ партий', subtitle: 'Шкала оценки показывает, у кого преимущество, а Stockfish — лучшие ходы. Делайте ходы на доске, чтобы проверить свои идеи.' },
  learn: { eyebrow: 'ОТ ОСНОВ К УВЕРЕННОЙ ИГРЕ', title: 'Задачи и уроки', subtitle: 'Тысячи задач по темам и уровням сложности. Решайте на слух или глазами.' },
};
const BOARD_MODES = ['play', 'online', 'analysis', 'learn'];
const RESULT_REASONS = {
  checkmate: 'мат', stalemate: 'пат', insufficient: 'недостаточно материала', repetition: 'троекратное повторение позиции',
  'fifty-moves': 'правило 50 ходов', agreement: 'ничья по соглашению', resign: 'сдача', abandon: 'игрок покинул партию', aborted: 'партия прервана',
};

// ---------- Состояние приложения (обычные переменные, без фреймворка) ----------
let mode = 'home';
let settings = loadLocalSettings();
const playGame = new Chess();
const puzzleGame = new Chess(beginnerPuzzles[0].fen);
const onlineGame = new Chess();
let analysisGame = new Chess();
let analysisMoves = [];
let analysisStart = analysisGame.fen();
let analysisIndex = 0;
let analysisInfo = null;      // заголовки открытой партии: игроки, дата, результат
let reviews = [];             // классы ходов после «Обзора партии»
let reviewData = null;        // точность и график
let player = 'w';
let level = settings.stockfishLevel;
const flipped = { play: false, online: false, analysis: false, learn: false };
let selected = null;
let hint = null;
let busy = false;
let version = 0;
let engine = new Engine();
let user = null;
let savedGames = [];
let onlineHistory = [];
let registering = false;
let lastMessage = $('notification').textContent;
let settingsSyncTimer = 0;
let countdownTimer = 0;
let analysisTimer = 0;
let liveEnabled = true;
let homeReading = false;
let puzzleMeta = null;
let staticPuzzles = null;   // задачи из data/puzzles.json для демо-версии без сервера

// Есть ли сервер Node.js? На GitHub Pages его нет — тогда сайт работает в демо-режиме:
// Stockfish, анализ и задачи — в браузере, без аккаунтов и онлайн-игры.
let serverMode = true;
const serverReady = fetch('api/health', { cache: 'no-store' })
  .then(response => (response.ok ? response.json() : null))
  .then(data => Boolean(data?.ok))
  .catch(() => false)
  .then(ok => { serverMode = ok; return ok; });

// Решённые задачи гостя (и всех в демо-версии) хранятся в этом браузере.
const SOLVED_KEY = 'blindchess-solved';
const localSolved = new Set((() => { try { return JSON.parse(localStorage.getItem(SOLVED_KEY) || '[]'); } catch { return []; } })());
const solvedPuzzles = () => new Set(user ? user.solvedPuzzles : localSolved);
let evalState = { key: '', fen: '', line: null, lines: [], depth: 0, done: false, live: false };
const puzzle = { data: null, step: 0, solved: false, helped: false, mistakes: 0, hintLevel: 0, playerColor: 'w', busy: false, timer: 0, recent: [] };
const online = {
  status: 'offline',     // connecting | online | offline
  lobby: { players: [], searching: 0 },
  searching: false,
  outgoing: null,        // отправленное приглашение
  incoming: null,        // полученное приглашение
  game: null,            // состояние онлайн-партии от сервера
  color: null,           // цвет текущего игрока
  pending: false,        // ход отправлен, ждём подтверждения
  timeOffset: 0,
};

const speech = new Speech({
  enabled: () => settings.voice,
  rate: () => settings.speechRate,
  onChange: speaking => {
    updateSpeechButton(speaking);
    if (!speaking) hoverSpeech = false;
    if (!speaking && homeReading) finishHomeReading();
  },
  onUnavailable: () => { $('notification').textContent = 'Озвучка недоступна в этом браузере. Используйте экранный диктор или другой браузер.'; },
});
const board = new BoardView($('board'), {
  onActivate: square => chooseSquare(square),
  onFocus: (square, label) => { if (settings.cellVoice) speech.speak(label, { force: true }); },
  onEscape: () => {
    if (!selected) return;
    selected = null;
    renderBoard();
    announce('Выбор фигуры отменён.');
  },
});
const onlineClient = new OnlineClient();
const live = new LiveAnalysis((fen, lines, done) => onEngineLines(fen, lines, done));

function game() {
  return { play: playGame, learn: puzzleGame, online: onlineGame, analysis: analysisGame }[mode] || playGame;
}

function lastMove() {
  return mode === 'analysis' ? analysisMoves[analysisIndex - 1] : game().history({ verbose: true }).at(-1);
}

function checkSquare(current) {
  if (!current.isCheck()) return null;
  for (const row of current.board()) for (const piece of row) {
    if (piece && piece.type === 'k' && piece.color === current.turn()) return piece.square;
  }
  return null;
}

function playUci(chess, uci) {
  return chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
}

// ---------- Озвучка и сообщения ----------

function updateSpeechButton(speaking) {
  const text = speaking ? 'Остановить озвучку' : 'Озвучить последний ход и очередь игры';
  $('read-summary').setAttribute('aria-label', text);
  $('read-summary').title = text;
  $('read-summary').classList.toggle('is-speaking', speaking);
}

// Сообщение для всех: в строке состояния (её читает экранный диктор) и голосом, если включено сопровождение.
function announce(text, queue = false) {
  if (!text) return;
  hoverSpeech = false;
  lastMessage = text;
  $('notification').textContent = text;
  speech.speak(text, { queue });
}

// Ответ на явную просьбу пользователя: произносится даже при выключенном сопровождении.
function say(text) {
  hoverSpeech = false;
  lastMessage = text;
  $('notification').textContent = text;
  speech.speak(text, { force: true });
}

// ---------- Горячие клавиши: значки, подсказки и озвучка при наведении ----------

let hoverSpeech = false;  // сейчас звучит подсказка при наведении (её можно перебить)
let hoverTimer = 0;
let lastHover = { text: '', at: 0 };

// Подсказка звучит, только если включены голосовое сопровождение и озвучка при наведении,
// и не перебивает важные сообщения (ход соперника, итог партии и т. п.).
function speakHover(text, immediate = false) {
  clearTimeout(hoverTimer);
  if (!settings.voice || !settings.hoverVoice) return;
  const run = () => {
    if (speech.speaking && !hoverSpeech) return;
    if (lastHover.text === text && Date.now() - lastHover.at < 2500) return;
    lastHover = { text, at: Date.now() };
    speech.speak(text, { force: true });
    hoverSpeech = true;
  };
  if (immediate) run();
  else hoverTimer = setTimeout(run, 300);
}

function attachHoverVoice(element, text) {
  element.addEventListener('pointerenter', event => { if (event.pointerType === 'mouse') speakHover(text); });
  element.addEventListener('pointerleave', () => clearTimeout(hoverTimer));
  // Фокус с клавиатуры (Tab) — тоже «наведение»; щелчок мышью подсказку не вызывает.
  element.addEventListener('focusin', () => { if (document.activeElement?.matches(':focus-visible')) speakHover(text, true); });
}

function setupHotkeys() {
  for (const entry of HOTKEYS) {
    for (const selector of entry.targets || []) {
      for (const element of document.querySelectorAll(selector)) {
        if (entry.aria !== null) element.setAttribute('aria-keyshortcuts', entry.aria || entry.keys);
        const label = element.matches('input') ? element.closest('label') : element.matches('select') ? document.querySelector(`label[for="${element.id}"]`) : null;
        const host = label || element;
        if (!NO_CHIP.has(selector) && !host.querySelector('.hotkey-chip')) {
          const chip = document.createElement('kbd');
          chip.className = 'hotkey-chip';
          chip.setAttribute('aria-hidden', 'true');
          // В меню разделов места мало: показываем только цифру (полностью — во всплывающей подсказке).
          chip.textContent = element.matches('[data-mode]') ? entry.keys.replace('Alt+', '') : entry.keys.replace(' / ', '/');
          // У переключателя значок идёт в строку с текстом, чтобы переноситься вместе с ним.
          (host.matches('.switch') ? host.lastElementChild : host).append(chip);
        }
        if (element.matches('button') && !element.title) element.title = entry.keys;
        for (const target of new Set([host, element])) attachHoverVoice(target, hoverText(entry));
      }
    }
  }
  // Справка «Игра без мыши» строится из того же списка; каждую строку можно навести и прослушать.
  const groups = [...new Set(HOTKEYS.map(entry => entry.group))];
  $('shortcut-list').replaceChildren(...groups.flatMap(group => {
    const heading = document.createElement('h3');
    heading.textContent = group;
    const list = document.createElement('dl');
    list.className = 'shortcuts';
    for (const entry of HOTKEYS.filter(item => item.group === group)) {
      const row = document.createElement('div');
      row.className = 'shortcut-row';
      row.tabIndex = 0;
      const dt = document.createElement('dt');
      const kbd = document.createElement('kbd');
      kbd.textContent = entry.keys;
      dt.append(kbd);
      const dd = document.createElement('dd');
      dd.textContent = entry.action;
      row.append(dt, dd);
      attachHoverVoice(row, rowText(entry));
      list.append(row);
    }
    return [heading, list];
  }));
}

// ---------- Навигация по сайту клавишами ----------

function focusHeading() {
  const heading = mode === 'home' ? $('home-title') : $('page-title');
  window.scrollTo({ top: 0 });
  heading.focus({ preventScroll: true });
}

function goToSection(name) {
  const invite = $('invite-dialog').open;
  if (invite) { announce('Сначала ответьте на приглашение.'); return; }
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  closeSettings(false);
  switchMode(name);
  focusHeading();
}

function openSettingsByKey() {
  for (const dialog of document.querySelectorAll('dialog[open]')) if (dialog.id !== 'invite-dialog') dialog.close();
  if (drawerQuery.matches) openSettings();
  else {
    const first = document.querySelector('input[name="text-scale"]:checked') || document.querySelector('input[name="text-scale"]');
    first.scrollIntoView({ block: 'nearest' });
    first.focus();
  }
  announce('Настройки доступности. Размер текста, контрастность, подсветка и озвучка. Перемещайтесь клавишей Tab.');
}

function openHelp() {
  closeSettings(false);
  for (const dialog of document.querySelectorAll('dialog[open]')) if (dialog.id !== 'invite-dialog') dialog.close();
  $('help-dialog').showModal();
  announce('Справка по горячим клавишам. Переходите по строкам клавишей Tab — каждая строка озвучивается.');
}

function readAllPieces() {
  const items = [];
  for (const row of game().board()) for (const piece of row) {
    if (piece) items.push(`${piece.color === 'w' ? 'Белые' : 'Чёрные'}: ${pieceNames[piece.type]}, ${coordinate(piece.square)}`);
  }
  speech.speak(statusText(game()) + ' ' + items.join('. ') + '.', { force: true });
}

// ---------- Главная страница ----------

function markReading(element) {
  for (const item of $('home').querySelectorAll('.reading')) item.classList.remove('reading');
  element.classList.add('reading');
  const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  element.scrollIntoView({ block: 'nearest', behavior: smooth ? 'smooth' : 'auto' });
}

function finishHomeReading() {
  homeReading = false;
  for (const item of $('home').querySelectorAll('.reading')) item.classList.remove('reading');
  $('home-read').setAttribute('aria-pressed', 'false');
  $('home-read-label').textContent = 'Озвучить страницу';
}

function readHomePage() {
  if (homeReading) { speech.stop(); return; }
  if (!speech.supported) { speech.onUnavailable(); return; }
  const parts = [...$('home').querySelectorAll('[data-read]')].map(element => ({
    text: element.textContent.replace(/\s+/g, ' ').trim(),
    onStart: () => markReading(element),
  }));
  speech.speakSequence(parts, { onDone: finishHomeReading });
  homeReading = true;
  $('home-read').setAttribute('aria-pressed', 'true');
  $('home-read-label').textContent = 'Остановить чтение';
}

// ---------- Настройки доступности ----------

function syncSettingsControls() {
  for (const input of document.querySelectorAll('input[name="text-scale"]')) input.checked = Number(input.value) === settings.textScale;
  $('high-contrast').checked = settings.highContrast;
  $('highlight-moves').checked = settings.highlightMoves;
  $('highlight-last').checked = settings.highlightLastMove;
  $('voice').checked = settings.voice;
  $('cell-voice').checked = settings.cellVoice;
  $('hover-voice').checked = settings.hoverVoice;
  $('speech-rate').value = settings.speechRate;
  $('rate-value').value = settings.speechRate;
  // При высокой контрастности доска контрастная всегда, поэтому переключатель недоступен.
  $('contrast-board').checked = settings.theme === 'contrast' || settings.highContrast;
  $('contrast-board').disabled = settings.highContrast;
  $('show-eval').checked = settings.showEval;
  level = settings.stockfishLevel;
  $('level').value = String(level);
}

function applyAllSettings() {
  applySettings(settings);
  syncSettingsControls();
  render();
}

function updateSetting(key, value) {
  settings = sanitizeSettings({ ...settings, [key]: value });
  saveLocalSettings(settings);
  applyAllSettings();
  scheduleSettingsSync();
}

// Вошедший пользователь получает свои настройки на любом устройстве.
function scheduleSettingsSync() {
  if (!user) return;
  clearTimeout(settingsSyncTimer);
  settingsSyncTimer = setTimeout(async () => {
    try {
      const result = await api('/api/settings', { method: 'PUT', body: { settings } });
      if (user) user.settings = result.settings;
    } catch { /* настройки останутся локальными */ }
  }, 600);
}

function cycleTextScale() {
  const next = TEXT_SCALES[(TEXT_SCALES.indexOf(settings.textScale) + 1) % TEXT_SCALES.length];
  updateSetting('textScale', next);
  announce(`Размер текста: ${Math.round(next * 100)} процентов.`);
}

function toggleSetting(key, label) {
  updateSetting(key, !settings[key]);
  announce(`${label} ${settings[key] ? 'включена' : 'выключена'}.`);
}

const levelName = n => `${n} из ${STOCKFISH_LEVELS.length} — ${STOCKFISH_LEVELS[n - 1]}`;

// Уровень Stockfish меняется сразу: следующий ход компьютера уже будет сделан на новом уровне.
// Выбор озвучивается — и из списка, и с клавиатуры (Alt+↑/↓, Alt+1…5).
function setLevel(next) {
  const clamped = Math.max(1, Math.min(STOCKFISH_LEVELS.length, next));
  if (clamped !== next || clamped === level) {
    announce(clamped === 1 && next < 1 ? `Уровень Stockfish уже минимальный: ${levelName(1)}.`
      : clamped === STOCKFISH_LEVELS.length && next > clamped ? `Уровень Stockfish уже максимальный: ${levelName(clamped)}.`
      : `Уровень Stockfish: ${levelName(clamped)}.`);
    return;
  }
  updateSetting('stockfishLevel', clamped);
  const inGame = playGame.history().length > 0 && !playGame.isGameOver();
  announce(`Уровень Stockfish: ${levelName(clamped)}.${inGame ? ' Действует уже в текущей партии.' : ''}`);
}

// Панель настроек на телефоне открывается поверх страницы.
const drawerQuery = window.matchMedia('(max-width: 1023.98px)');
const drawerSiblings = () => [$('main'), document.querySelector('.topbar'), document.querySelector('.mode-nav')];

function openSettings() {
  document.body.classList.add('settings-open');
  $('settings-toggle').setAttribute('aria-expanded', 'true');
  $('settings').setAttribute('role', 'dialog');
  $('settings').setAttribute('aria-modal', 'true');
  $('settings-backdrop').hidden = false;
  for (const element of drawerSiblings()) element.inert = true;
  $('settings-close').focus();
}

function closeSettings(returnFocus = true) {
  if (!document.body.classList.contains('settings-open')) return;
  document.body.classList.remove('settings-open');
  $('settings-toggle').setAttribute('aria-expanded', 'false');
  $('settings').removeAttribute('role');
  $('settings').removeAttribute('aria-modal');
  $('settings-backdrop').hidden = true;
  for (const element of drawerSiblings()) element.inert = false;
  if (returnFocus) $('settings-toggle').focus();
}

// ---------- Оценка позиции и «живой» анализ Stockfish ----------

function evalVisible() {
  return mode === 'analysis' || (mode === 'play' && settings.showEval);
}

const evalKey = () => mode + '|' + game().fen();

// Оценка позиции после хода из «Обзора партии» — показываем сразу, пока Stockfish уточняет.
function reviewEvalFor(index) {
  return mode === 'analysis' && reviewData?.evals[index] ? reviewData.evals[index] : null;
}

function terminalEval(current) {
  if (current.isCheckmate()) return { cp: current.turn() === 'w' ? -MATE_SCORE : MATE_SCORE, mate: 0 };
  return { cp: 0, mate: null };
}

function scheduleAnalysis() {
  const current = game();
  const key = evalKey();
  const reviewing = mode === 'analysis' && busy;
  if (!evalVisible() || (mode === 'analysis' && !liveEnabled) || reviewing) {
    clearTimeout(analysisTimer);
    live.cancel();
    // live: false — позицию ещё нужно будет посчитать, когда анализ снова станет доступен.
    if (evalState.key !== key || evalState.live) evalState = { key, fen: current.fen(), line: reviewEvalFor(analysisIndex), lines: [], depth: 0, done: false, live: false };
    return;
  }
  // Позиция уже считается (или запуск уже запланирован) — повторные перерисовки его не отменяют.
  if (evalState.key === key && evalState.live) return;
  clearTimeout(analysisTimer);
  if (current.isGameOver()) {
    live.cancel();
    evalState = { key, fen: current.fen(), line: terminalEval(current), lines: [], depth: 0, done: true, live: true };
    return;
  }
  evalState = { key, fen: current.fen(), line: reviewEvalFor(analysisIndex) || evalState.line, lines: [], depth: 0, done: false, live: true };
  const options = mode === 'analysis' ? { multipv: 3, depth: 18, movetime: 4000 } : { multipv: 1, depth: 14, movetime: 1500 };
  const fen = current.fen();
  analysisTimer = setTimeout(() => live.start(fen, options), 150);
}

function onEngineLines(fen, rawLines, done) {
  if (evalState.fen !== fen || evalState.key !== evalKey()) return;
  const turn = fen.split(' ')[1];
  const lines = rawLines.map(line => {
    const copy = new Chess(fen);
    const moves = [];
    for (const uci of line.pv.slice(0, 12)) {
      try { moves.push(playUci(copy, uci)); } catch { break; }
    }
    return { ...whiteView(line, turn), depth: line.depth, moves };
  }).filter(line => line.moves.length);
  if (!lines.length) return;
  evalState = { ...evalState, line: { cp: lines[0].cp, mate: lines[0].mate }, lines, depth: lines[0].depth, done };
  renderEval();
  renderLines();
  renderBoard();
}

function renderEval() {
  const visible = evalVisible();
  $('eval-bar').hidden = !visible;
  $('eval-summary').hidden = !visible;
  if (!visible) return;
  const value = evalState.key === evalKey() ? evalState.line : null;
  const shown = value || { cp: 0, mate: null };
  const percent = barPercent(shown);
  const whiteBetter = shown.mate !== null ? (shown.mate > 0 || (shown.mate === 0 && shown.cp > 0)) : shown.cp >= 0;
  $('eval-fill').style.height = percent + '%';
  $('eval-bar').classList.toggle('flipped', flipped[mode]);
  $('eval-bar').classList.toggle('text-top', whiteBetter === flipped[mode]);
  $('eval-bar').classList.toggle('black-better', !whiteBetter);
  $('eval-text').textContent = value ? evalShort(shown) : '…';
  const text = value ? evalSpoken(value)
    : mode === 'analysis' && !liveEnabled ? 'Анализ выключен.' : 'Stockfish оценивает позицию…';
  $('eval-bar').setAttribute('aria-label', 'Шкала оценки. ' + text);
  $('eval-summary').textContent = text;
}

// Запись варианта с номерами ходов: «12. ♘f3 ♝g4 13. ♗e2».
function formatLine(moves) {
  return moves.map((move, index) => {
    const number = Number(move.before.split(' ')[5]);
    const prefix = move.color === 'w' ? number + '. ' : index === 0 ? number + '… ' : '';
    return prefix + figurine(move.san);
  }).join(' ');
}

function renderLines() {
  const show = mode === 'analysis';
  $('lines-panel').hidden = !show;
  if (!show) return;
  const current = game();
  const lines = evalState.key === evalKey() ? evalState.lines : [];
  $('lines-depth').textContent = lines.length ? `Глубина ${evalState.depth}${evalState.done ? '' : '…'}` : '';
  $('lines-empty').hidden = lines.length > 0;
  $('lines-empty').textContent = !liveEnabled ? 'Анализ выключен. Включите переключатель выше.'
    : current.isGameOver() ? statusText(current)
    : busy ? 'Идёт обзор партии…' : 'Stockfish считает позицию…';
  $('engine-lines').replaceChildren(...lines.map((line, index) => {
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'engine-line';
    const score = document.createElement('span');
    score.className = 'line-eval' + ((line.mate !== null ? line.mate < 0 : line.cp < 0) ? ' negative' : '');
    score.textContent = evalSigned(line);
    const moves = document.createElement('span');
    moves.className = 'line-moves';
    moves.textContent = formatLine(line.moves.slice(0, 8));
    moves.setAttribute('aria-hidden', 'true');
    const spoken = `Вариант ${index + 1}: ${evalSpoken(line)} Ходы: ${line.moves.slice(0, 4).map(shortSpoken).join('; ')}.`;
    button.setAttribute('aria-label', spoken);
    button.addEventListener('click', () => say(spoken));
    button.append(score, moves);
    li.append(button);
    return li;
  }));
}

function speakEvaluation() {
  if (!evalVisible()) { say('Оценка позиции есть в анализе, а в игре с компьютером — после включения шкалы оценки.'); return; }
  const current = game();
  if (current.isGameOver()) { say(statusText(current)); return; }
  if (evalState.key !== evalKey() || !evalState.line) { say('Stockfish ещё считает позицию. Повторите через секунду.'); return; }
  let text = evalSpoken(evalState.line);
  if (mode === 'analysis' && evalState.lines[0]) text += ' Лучший ход: ' + spokenMove(evalState.lines[0].moves[0]);
  say(text);
}

// ---------- Отрисовка ----------

function renderBoard() {
  if (mode === 'home') return;
  const current = game();
  const legal = new Map();
  if (selected) for (const move of current.moves({ square: selected, verbose: true })) legal.set(move.to, move);
  const arrows = [];
  const best = evalState.key === evalKey() ? evalState.lines[0]?.moves[0] : null;
  if (mode === 'analysis' && liveEnabled && best) arrows.push({ from: best.from, to: best.to, kind: 'best' });
  if (hint?.to && settings.highlightMoves) arrows.push({ from: hint.from, to: hint.to, kind: 'hint' });
  board.render({
    game: current,
    flipped: flipped[mode],
    selected,
    legal,
    lastMove: lastMove(),
    checkSquare: checkSquare(current),
    hint,
    showLegal: settings.highlightMoves,
    showLast: settings.highlightLastMove,
    theme: settings.theme,
    busy: busy || online.pending || (mode === 'learn' && puzzle.busy),
    arrows,
  });
  $('position-status').textContent = statusText(current);
}

// Ходы — таблицей, как на chess.com: номер, ход белых, ход чёрных. Фигурки вместо букв.
function renderHistory() {
  if (mode === 'home') return;
  const moves = mode === 'analysis' ? analysisMoves : game().history({ verbose: true });
  $('history-empty').hidden = moves.length > 0;
  $('history-heading').textContent = mode === 'analysis' ? 'Ходы и оценки' : 'Ходы партии';
  const rows = [];
  let row = null;
  moves.forEach((move, index) => {
    const number = Number(move.before.split(' ')[5]);
    if (move.color === 'w' || !row || row.number !== number || row.black) {
      row = { number, white: null, black: null };
      rows.push(row);
    }
    row[move.color === 'w' ? 'white' : 'black'] = { move, index };
  });
  const cell = entry => {
    if (!entry) {
      const empty = document.createElement('span');
      empty.className = 'move-cell empty';
      empty.setAttribute('aria-hidden', 'true');
      empty.textContent = '…';
      return empty;
    }
    const { move, index } = entry;
    const review = mode === 'analysis' ? reviews[index] : null;
    const item = document.createElement(mode === 'analysis' ? 'button' : 'span');
    item.className = 'move-cell' + (review ? ' review-' + review.category : '');
    const visible = document.createElement('span');
    visible.setAttribute('aria-hidden', 'true');
    // Значок фигуры — отдельным элементом, чтобы сделать его крупнее букв.
    for (const part of figurine(move.san).split(/([♔♕♖♗♘]︎)/)) {
      if (!part) continue;
      if (/^[♔♕♖♗♘]/.test(part)) {
        const icon = document.createElement('span');
        icon.className = 'fig';
        icon.textContent = part;
        visible.append(icon);
      } else visible.append(part);
    }
    item.append(visible);
    if (review) {
      const badge = document.createElement('span');
      badge.className = 'move-badge';
      badge.setAttribute('aria-hidden', 'true');
      badge.textContent = CATEGORIES[review.category].symbol;
      item.append(badge);
    }
    const label = `${Number(move.before.split(' ')[5])}, ${move.color === 'w' ? 'белые' : 'чёрные'}: ${shortSpoken(move)}${review ? ', ' + CATEGORIES[review.category].label.toLowerCase() : ''}`;
    if (mode === 'analysis') {
      item.type = 'button';
      item.setAttribute('aria-label', label);
      item.setAttribute('aria-current', String(analysisIndex === index + 1));
      item.addEventListener('click', () => navigateAnalysis(index + 1));
    } else {
      const hidden = document.createElement('span');
      hidden.className = 'sr-only';
      hidden.textContent = label;
      item.append(hidden);
    }
    return item;
  };
  $('history').replaceChildren(...rows.map(entry => {
    const li = document.createElement('li');
    const number = document.createElement('span');
    number.className = 'move-number';
    number.setAttribute('aria-hidden', 'true');
    number.textContent = entry.number + '.';
    li.append(number, cell(entry.white), cell(entry.black));
    return li;
  }));
  if (mode === 'analysis') $('history').querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
  else $('history').scrollTop = $('history').scrollHeight;
  $('analysis-counter').textContent = `${analysisIndex} / ${analysisMoves.length}`;
}

function renderPlayerBar() {
  let name;
  let detail;
  let badge = '';
  let avatar = '♞';
  if (mode === 'play') {
    name = 'Stockfish 18';
    detail = `Уровень ${level} · Вы играете ${colorWord(player)}`;
    badge = busy ? 'Stockfish думает…' : playGame.isGameOver() ? 'Партия окончена' : playGame.turn() === player ? 'Ваш ход' : 'Ход Stockfish';
  } else if (mode === 'online') {
    const current = online.game;
    if (!current) {
      name = 'Соперник не выбран';
      detail = user ? 'Найдите соперника в лобби' : 'Войдите, чтобы играть онлайн';
      avatar = '?';
    } else {
      const opponent = online.color === 'w' ? current.black : current.white;
      name = opponent.username;
      detail = `Рейтинг ${opponent.rating} · Вы играете ${colorWord(online.color)}`;
      avatar = opponent.username.slice(0, 1).toUpperCase();
      badge = current.status !== 'active' ? 'Партия окончена'
        : online.pending ? 'Отправляем ход…'
        : !current.online[other(online.color)] ? 'Соперник не в сети'
        : onlineGame.turn() === online.color ? 'Ваш ход' : 'Ход соперника';
    }
  } else if (mode === 'learn') {
    avatar = '◇';
    if (!puzzle.data) {
      name = 'Задачи';
      detail = 'Выберите тему и нажмите «Новая задача»';
    } else {
      name = puzzleTitle(puzzle.data);
      detail = puzzleThemesText(puzzle.data) || `Вы играете ${colorWord(puzzle.playerColor)}`;
      badge = puzzle.solved ? (puzzle.helped ? 'Решение показано' : 'Решено ✓') : puzzle.busy ? 'Ход соперника' : 'Ваш ход';
    }
  } else {
    name = analysisInfo ? `${analysisInfo.white} — ${analysisInfo.black}` : 'Разбор позиции';
    detail = `Позиция после ${analysisIndex} ${plural(analysisIndex, ['полухода', 'полуходов', 'полуходов'])} из ${analysisMoves.length}`;
    badge = busy ? 'Идёт обзор партии…' : '';
    avatar = '↗';
  }
  $('opponent').textContent = name;
  $('opponent-detail').textContent = detail;
  $('opponent-avatar').textContent = avatar;
  $('game-badge').textContent = badge;
  $('game-badge').hidden = !badge;
  $('game-badge').classList.toggle('is-turn', badge === 'Ваш ход');
}

function renderControls() {
  const current = online.game;
  const onlineActive = mode === 'online' && current?.status === 'active';
  $('play-actions').hidden = mode !== 'play';
  $('online-actions').hidden = !onlineActive;
  $('analysis-navigation').hidden = mode !== 'analysis';
  $('puzzle-actions').hidden = mode !== 'learn';
  const canType = mode === 'play' || mode === 'learn' || mode === 'analysis' || onlineActive;
  $('move-form').hidden = !canType;
  $('move-help').hidden = !canType;
  for (const id of ['submit-move', 'undo', 'hint']) $(id).disabled = busy;
  $('analyze-game').disabled = busy || !analysisMoves.length;
  if (mode === 'online') $('submit-move').disabled = online.pending;
  const opponentOffers = onlineActive && current.drawOffer && current.drawOffer !== online.color;
  $('draw-offer').hidden = !opponentOffers;
  const myOffer = onlineActive && current.drawOffer === online.color;
  $('offer-draw').disabled = Boolean(myOffer);
  $('offer-draw').textContent = myOffer ? 'Ничья предложена' : 'Предложить ничью';
  const finished = !puzzle.data || puzzle.solved;
  $('puzzle-hint').disabled = finished || puzzle.busy;
  $('puzzle-solution').disabled = finished || puzzle.busy;
  $('retry-puzzle').disabled = !puzzle.data;
}

function render() {
  if (mode === 'home') return;
  renderBoard();
  renderHistory();
  renderPlayerBar();
  renderControls();
  scheduleAnalysis();
  renderEval();
  renderLines();
  renderReview();
  if (mode === 'learn') renderPuzzleCard();
  if (mode === 'analysis') renderGameInfo();
}

function setBusy(value) {
  busy = value;
  if (mode === 'home') return;
  renderBoard();
  renderPlayerBar();
  renderControls();
  if (!value) { scheduleAnalysis(); renderEval(); renderLines(); }
}

function modeStatus() {
  if (mode === 'home') return 'Нажмите «Играть», чтобы начать партию, или «Озвучить страницу», чтобы прослушать описание сайта.';
  if (mode === 'online' && !online.game) return user ? 'Найдите соперника в лобби.' : 'Войдите в аккаунт, чтобы играть онлайн.';
  if (mode === 'learn' && !puzzle.data) return 'Выберите тему и нажмите «Новая задача».';
  if (mode === 'play') return `Уровень Stockfish ${levelName(level)}. ${statusText(game())}`;
  return statusText(game());
}

function switchMode(next, { silent = false } = {}) {
  if (!MODES[next]) return;
  if (next !== mode) cancelTask();
  mode = next;
  selected = null;
  if (mode !== 'learn') hint = null;
  const home = mode === 'home';
  for (const button of document.querySelectorAll('[data-mode]')) button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
  $('home').hidden = !home;
  $('page-header').hidden = home;
  $('workspace').hidden = home;
  if (!home) {
    $('page-eyebrow').textContent = MODES[mode].eyebrow;
    $('page-title').textContent = MODES[mode].title;
    $('page-subtitle').textContent = MODES[mode].subtitle;
  }
  for (const name of BOARD_MODES) $(name + '-panel').hidden = name !== mode;
  $('lessons-panel').hidden = mode !== 'learn';
  if (homeReading && !home) speech.stop();
  if (home) live.cancel();
  if (location.hash !== '#' + mode) history.replaceState(null, '', '#' + mode);
  document.title = (home ? 'Blindchess — шахматы на слух' : MODES[mode].title + ' — Blindchess');
  render();
  if (mode === 'online') { renderOnline(); void loadLeaderboard(); }
  if (mode === 'learn') void loadPuzzleMeta();
  if (!silent) announce(MODES[mode].title + '. ' + modeStatus());
  if (mode === 'play') void engineTurn();
}

// ---------- Игра со Stockfish ----------

// При смене раздела или новой партии незавершённый поиск отменяется.
function cancelTask() {
  version++;
  engine.destroy();
  engine = new Engine();
  selected = null;
  $('cancel-analysis').hidden = true;
  setBusy(false);
}

function evaluate(fen, depth = 12, skill = 20) {
  if (engine.closed) engine = new Engine();
  return engine.evaluate(fen, depth, skill);
}

async function engineTurn() {
  if (mode !== 'play' || playGame.turn() === player || playGame.isGameOver() || busy) return;
  const task = version;
  const fen = playGame.fen();
  setBusy(true);
  try {
    const value = await evaluate(fen, [2, 4, 6, 9, 12][level - 1], [0, 4, 8, 14, 20][level - 1]);
    if (task !== version || playGame.fen() !== fen || mode !== 'play') return;
    const move = uciMove(playGame, value.best);
    busy = false;
    render();
    announce(spokenMove(move) + ' ' + statusText(playGame) + (playGame.isGameOver() ? '' : ' Ваш ход.'), true);
  } catch (error) {
    if (task === version) announce(error.message + ' Переключите раздел и вернитесь, чтобы повторить поиск.');
  } finally {
    if (task === version) setBusy(false);
  }
}

function chooseSquare(square) {
  const current = game();
  if (mode === 'analysis' && busy) { announce('Дождитесь окончания обзора партии или остановите его.'); return; }
  if (mode === 'online') {
    const state = online.game;
    if (!state) { announce(user ? 'Сначала найдите соперника в лобби.' : 'Войдите в аккаунт, чтобы играть онлайн.'); return; }
    if (state.status !== 'active') { announce(onlineResultText(state)); return; }
    if (online.pending) { announce('Ход отправляется, подождите.'); return; }
    if (current.turn() !== online.color) { announce('Сейчас ход соперника.'); return; }
  }
  if (mode === 'play') {
    if (busy) { announce('Дождитесь хода Stockfish.'); return; }
    if (current.turn() !== player) { void engineTurn(); return; }
  }
  if (mode === 'learn') {
    if (!puzzle.data) { announce('Сначала нажмите «Новая задача».'); return; }
    if (puzzle.busy) { announce('Подождите хода соперника.'); return; }
    if (puzzle.solved) { announce('Задача завершена. Нажмите «Следующая задача».'); return; }
  }
  if (current.isGameOver()) { announce(statusText(current)); return; }
  const piece = current.get(square);
  if (selected === square) {
    selected = null;
    renderBoard();
    announce('Выбор отменён.');
    return;
  }
  if (piece?.color === current.turn()) {
    selected = square;
    if (mode !== 'learn') hint = null;
    renderBoard();
    const destinations = [...new Set(current.moves({ square, verbose: true }).map(move => coordinate(move.to)))];
    announce(`${pieceNames[piece.type]}, ${coordinate(square)}. ${destinations.length ? 'Доступные клетки: ' + destinations.join(', ') : 'Нет доступных ходов'}.`);
  } else if (selected) {
    makeMove({ from: selected, to: square, promotion: $('promotion').value });
  } else {
    announce('Выберите фигуру цвета, который сейчас ходит.');
  }
}

function makeMove(input) {
  if (mode === 'online') { void sendOnlineMove(input); return; }
  if (mode === 'analysis') { analysisMove(input); return; }
  if (mode === 'learn') { puzzleMove(input); return; }
  if (busy) return;
  const current = game();
  if (current.turn() !== player) { announce('Сейчас ход Stockfish.'); void engineTurn(); return; }
  if (current.isGameOver()) { announce(statusText(current)); return; }
  let move;
  try { move = current.move(input); } catch { announce('Недопустимый ход. Проверьте клетки и очередь игры.'); return; }
  selected = null;
  hint = null;
  render();
  announce(spokenMove(move) + ' ' + statusText(current), true);
  if (!current.isGameOver()) void engineTurn();
}

function startGame() {
  cancelTask();
  playGame.reset();
  player = $('player-color').value;
  level = settings.stockfishLevel;
  flipped.play = player === 'b';
  board.focusSquare = player === 'w' ? 'e2' : 'e7';
  hint = null;
  render();
  announce(`Новая партия. Вы играете ${colorWord(player)}. Уровень Stockfish ${levelName(level)}.`);
  void engineTurn();
}

// ---------- Задачи ----------

const isLichess = data => data?.source === 'lichess';

function puzzleTitle(data) {
  return isLichess(data) ? `Задача · рейтинг ${data.rating}` : data.title;
}

function puzzleThemesText(data) {
  if (!isLichess(data)) return 'Первые шаги · мат в 1 ход';
  return data.themes.map(theme => ALL_THEMES[theme]).filter(Boolean).slice(0, 4).join(', ');
}

// Сколько ходов должен сделать игрок (у задач Lichess первый ход делает соперник).
function playerMovesTotal(data) {
  return Math.ceil((data.moves.length - (isLichess(data) ? 1 : 0)) / 2);
}

function puzzleGoal(data) {
  const mate = data.themes?.find(theme => /^mateIn\d$/.test(theme));
  if (mate || !isLichess(data)) {
    const n = mate ? Number(mate.slice(-1)) : 1;
    return `Поставьте мат в ${n} ${plural(n, ['ход', 'хода', 'ходов'])}.`;
  }
  const n = playerMovesTotal(data);
  return n === 1 ? 'Найдите лучший ход.' : `Найдите лучшее продолжение — ${n} ${plural(n, ['ход', 'хода', 'ходов'])}.`;
}

async function loadStaticPuzzles() {
  if (!staticPuzzles) {
    const response = await fetch('data/puzzles.json');
    if (!response.ok) throw new Error('Не удалось загрузить задачи.');
    staticPuzzles = (await response.json()).puzzles.map(item => ({
      id: item.id, fen: item.fen, moves: item.moves.split(' '), rating: item.rating, themes: item.themes, gameUrl: item.gameUrl,
    }));
  }
  return staticPuzzles;
}

// Те же темы и уровни, что отдаёт сервер, но посчитанные в браузере.
function staticMeta(list) {
  return {
    total: list.length,
    themes: Object.entries(PUZZLE_THEMES).map(([id, name]) => ({ id, name, count: list.filter(item => item.themes.includes(id)).length })).filter(theme => theme.count),
    levels: Object.entries(PUZZLE_LEVELS).map(([id, info]) => ({ id, name: info.label, count: list.filter(item => item.rating >= info.min && item.rating <= info.max).length })),
  };
}

function staticRandomPuzzle(theme, levelId, exclude) {
  const range = PUZZLE_LEVELS[levelId];
  const matching = staticPuzzles.filter(item => (!theme || item.themes.includes(theme)) && (!range || (item.rating >= range.min && item.rating <= range.max)));
  const pick = list => list[Math.floor(Math.random() * list.length)];
  const fresh = matching.filter(item => !exclude.has(item.id) && !solvedPuzzles().has(item.id));
  const unseen = matching.filter(item => !exclude.has(item.id));
  const found = pick(fresh.length ? fresh : unseen.length ? unseen : matching);
  if (!found) throw new Error('Задачи с такими условиями не найдены. Выберите другую тему или сложность.');
  return found;
}

async function loadPuzzleMeta() {
  if (puzzleMeta) return;
  try {
    puzzleMeta = (await serverReady) ? await api('/api/puzzles/meta') : staticMeta(await loadStaticPuzzles());
  } catch {
    puzzleMeta = { total: 0, themes: [], levels: [] };
  }
  const saved = (() => { try { return JSON.parse(localStorage.getItem('blindchess-puzzle-filter') || '{}'); } catch { return {}; } })();
  for (const theme of puzzleMeta.themes) $('puzzle-theme').append(new Option(`${theme.name} (${theme.count})`, theme.id));
  for (const levelInfo of puzzleMeta.levels) $('puzzle-level').append(new Option(`${levelInfo.name} — ${levelInfo.count}`, levelInfo.id));
  if (!puzzleMeta.total) {
    $('puzzle-theme').querySelector('option[value=""]').disabled = true;
    $('puzzle-level').disabled = true;
  } else {
    if ([...$('puzzle-theme').options].some(option => option.value === saved.theme)) $('puzzle-theme').value = saved.theme;
    if ([...$('puzzle-level').options].some(option => option.value === saved.level)) $('puzzle-level').value = saved.level;
  }
  renderPuzzleCard();
}

function rememberFilter() {
  try { localStorage.setItem('blindchess-puzzle-filter', JSON.stringify({ theme: $('puzzle-theme').value, level: $('puzzle-level').value })); } catch { /* не важно */ }
  renderPuzzleCard();
}

function startPuzzle(data) {
  cancelTask();
  clearTimeout(puzzle.timer);
  Object.assign(puzzle, { data, step: 0, solved: false, helped: false, mistakes: 0, hintLevel: 0, busy: false });
  puzzle.recent = [data.id, ...puzzle.recent.filter(id => id !== data.id)].slice(0, 60);
  puzzleGame.load(data.fen);
  hint = null;
  selected = null;
  puzzle.playerColor = isLichess(data) ? other(puzzleGame.turn()) : puzzleGame.turn();
  flipped.learn = puzzle.playerColor === 'b';
  board.focusSquare = puzzle.playerColor === 'w' ? 'e2' : 'e7';
  const intro = `${puzzleTitle(data)}. ${isLichess(data) ? 'Темы: ' + puzzleThemesText(data) + '. ' : ''}Вы играете ${colorWord(puzzle.playerColor)}.`;
  if (isLichess(data)) {
    // Первый ход задачи Lichess делает соперник — показываем его с небольшой паузой.
    puzzle.busy = true;
    render();
    announce(intro);
    puzzle.timer = setTimeout(() => {
      const move = playUci(puzzleGame, data.moves[0]);
      puzzle.step = 1;
      puzzle.busy = false;
      render();
      announce('Соперник сыграл: ' + spokenMove(move) + ' ' + puzzleGoal(data), true);
    }, 900);
  } else {
    render();
    announce(intro + ' ' + puzzleGoal(data));
  }
}

function startBeginnerPuzzle(index) {
  const data = beginnerPuzzles[index];
  startPuzzle({ ...data, source: 'local', index });
}

async function nextPuzzle() {
  const theme = $('puzzle-theme').value;
  if (theme === 'beginner') {
    const solvedSet = solvedPuzzles();
    const current = puzzle.data?.source === 'local' ? puzzle.data.index : -1;
    let index = (current + 1) % beginnerPuzzles.length;
    if (current === -1) index = Math.max(0, beginnerPuzzles.findIndex(item => !solvedSet.has(item.id)));
    startBeginnerPuzzle(index);
    return;
  }
  const params = new URLSearchParams();
  if (theme) params.set('theme', theme);
  if ($('puzzle-level').value) params.set('level', $('puzzle-level').value);
  if (puzzle.recent.length) params.set('exclude', puzzle.recent.filter(id => /^[A-Za-z0-9]+$/.test(id)).join(','));
  $('next-puzzle').disabled = true;
  try {
    let data;
    if (await serverReady) {
      // Гостю сервер не знает решённых задач — передаём их вместе с недавними.
      if (!user && localSolved.size) params.set('exclude', [...puzzle.recent, ...localSolved].filter(id => /^[A-Za-z0-9]+$/.test(id)).slice(0, 100).join(','));
      ({ puzzle: data } = await api('/api/puzzles/random?' + params));
    } else {
      await loadStaticPuzzles();
      data = staticRandomPuzzle(theme, $('puzzle-level').value, new Set(puzzle.recent));
    }
    startPuzzle({ ...data, source: 'lichess' });
  } catch (error) {
    announce(error.message);
  } finally {
    $('next-puzzle').disabled = false;
  }
}

function puzzleMove(input) {
  const current = puzzleGame;
  if (!puzzle.data) { announce('Сначала нажмите «Новая задача».'); return; }
  if (puzzle.busy) { announce('Подождите хода соперника.'); return; }
  if (puzzle.solved) { announce('Задача завершена. Нажмите «Следующая задача».'); return; }
  let move;
  try { move = current.move(input); } catch { announce('Недопустимый ход. Проверьте клетки и очередь игры.'); return; }
  selected = null;
  const expected = puzzle.data.moves[puzzle.step];
  const uci = move.from + move.to + (move.promotion || '');
  // Засчитываем ход из решения или любой мат (как на Lichess).
  if (uci !== expected && !current.isCheckmate()) {
    current.undo();
    puzzle.mistakes++;
    render();
    announce(`${shortSpoken(move)} — не лучший ход. Попробуйте ещё раз${puzzle.hintLevel ? '' : ' или возьмите подсказку'}.`);
    return;
  }
  puzzle.step++;
  hint = null;
  puzzle.hintLevel = 0;
  if (puzzle.step >= puzzle.data.moves.length || current.isCheckmate()) {
    finishPuzzle(move);
    return;
  }
  puzzle.busy = true;
  render();
  announce('Верно! ' + spokenMove(move));
  puzzle.timer = setTimeout(() => {
    const reply = playUci(current, puzzle.data.moves[puzzle.step]);
    puzzle.step++;
    puzzle.busy = false;
    render();
    announce('Соперник ответил: ' + spokenMove(reply) + ' Ваш ход.', true);
  }, 800);
}

function finishPuzzle(move) {
  puzzle.solved = true;
  render();
  if (puzzle.helped) {
    announce((move ? spokenMove(move) + ' ' : '') + 'Решение показано. Попробуйте следующую задачу.', true);
    return;
  }
  const errors = puzzle.mistakes ? ` Неверных попыток: ${puzzle.mistakes}.` : ' С первой попытки!';
  announce(spokenMove(move) + ' Верно! Задача решена.' + errors);
  void rememberPuzzle(puzzle.data.id);
}

function puzzleHint() {
  if (!puzzle.data || puzzle.solved || puzzle.busy) return;
  const uci = puzzle.data.moves[puzzle.step];
  const from = uci.slice(0, 2);
  const piece = puzzleGame.get(from);
  puzzle.hintLevel++;
  if (puzzle.hintLevel === 1) {
    hint = { from, to: null };
    const extra = puzzle.data.hint && puzzle.step === 0 ? puzzle.data.hint + ' ' : '';
    renderBoard();
    say(`Подсказка: ${extra}Ходите фигурой «${pieceNames[piece.type]}» с поля ${coordinate(from)}.${settings.highlightMoves ? ' Поле подсвечено на доске.' : ''}`);
  } else {
    puzzle.helped = true;
    hint = { from, to: uci.slice(2, 4) };
    const move = playUci(new Chess(puzzleGame.fen()), uci);
    renderBoard();
    say('Решение: ' + spokenMove(move) + ' Сделайте этот ход на доске.');
  }
}

function showSolution() {
  if (!puzzle.data || puzzle.solved || puzzle.busy) return;
  puzzle.helped = true;
  puzzle.busy = true;
  hint = null;
  const stepThrough = () => {
    const move = playUci(puzzleGame, puzzle.data.moves[puzzle.step]);
    puzzle.step++;
    const done = puzzle.step >= puzzle.data.moves.length;
    if (done) puzzle.busy = false;
    render();
    if (done) finishPuzzle(move);
    else {
      announce(spokenMove(move), true);
      puzzle.timer = setTimeout(stepThrough, 1100);
    }
  };
  announce('Показываем решение.');
  puzzle.timer = setTimeout(stepThrough, 500);
}

function renderPuzzleCard() {
  const data = puzzle.data;
  const beginner = $('puzzle-theme').value === 'beginner';
  const solvedSet = solvedPuzzles();
  $('puzzle-list').hidden = !beginner;
  $('puzzle-list').replaceChildren(...beginnerPuzzles.map((item, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    const active = data?.source === 'local' && data.index === index;
    button.className = 'secondary' + (active ? ' puzzle-active' : '');
    button.textContent = `${index + 1}. ${item.title}${solvedSet.has(item.id) ? ' ✓' : ''}`;
    button.setAttribute('aria-pressed', String(active));
    button.addEventListener('click', () => startBeginnerPuzzle(index));
    return button;
  }));
  $('puzzle-card').hidden = !data;
  if (data) {
    $('puzzle-title').textContent = puzzleTitle(data);
    $('puzzle-meta').textContent = puzzleThemesText(data);
    const total = playerMovesTotal(data);
    const done = Math.floor((puzzle.step + (isLichess(data) ? 0 : 1)) / 2);
    $('puzzle-status').textContent = puzzle.solved
      ? (puzzle.helped ? 'Решение показано.' : '✓ Задача решена!')
      : puzzle.busy ? 'Ход соперника…'
      : `Ваш ход (${colorWord(puzzle.playerColor)}). ${puzzleGoal(data)}${total > 1 ? ` Ход ${Math.min(done + 1, total)} из ${total}.` : ''}`;
    $('puzzle-status').classList.toggle('solved', puzzle.solved && !puzzle.helped);
  }
  $('puzzle-credit').hidden = !isLichess(data);
  if (isLichess(data) && data.gameUrl) $('puzzle-source').href = data.gameUrl;
  const total = puzzleMeta?.total ? ` из ${puzzleMeta.total + beginnerPuzzles.length}` : '';
  $('learning-progress').textContent = `Решено задач: ${solvedPuzzles().size}${total}. `
    + (user ? 'Прогресс сохраняется в аккаунте.' : serverMode ? 'Прогресс сохранён в этом браузере — войдите, чтобы он был в аккаунте.' : 'Прогресс сохранён в этом браузере.');
  $('next-puzzle-inline').classList.toggle('primary', Boolean(puzzle.solved));
  $('next-puzzle-inline').classList.toggle('secondary', !puzzle.solved);
}

async function rememberPuzzle(id) {
  if (!user) {
    localSolved.add(id);
    try { localStorage.setItem(SOLVED_KEY, JSON.stringify([...localSolved].slice(-5000))); } catch { /* не важно */ }
    renderPuzzleCard();
    return;
  }
  try {
    const result = await api('/api/progress', { method: 'POST', body: { puzzleId: id } });
    user.solvedPuzzles = result.solvedPuzzles;
    renderPuzzleCard();
    renderAccount();
  } catch (error) {
    announce('Задача решена, но прогресс не сохранён: ' + error.message, true);
  }
}

function showLesson() {
  const lesson = lessons[Number($('lesson-select').value)];
  $('lesson-title').textContent = lesson.title;
  $('lesson-text').textContent = lesson.text;
}

// ---------- Онлайн-игра (Socket.io) ----------

async function sendOnlineMove(input) {
  const state = online.game;
  if (!state || state.status !== 'active') { announce('Нет активной онлайн-партии.'); return; }
  if (online.pending) return;
  if (onlineGame.turn() !== online.color) { announce('Сейчас ход соперника.'); return; }
  // Предварительная проверка в браузере; окончательно ход проверяет сервер.
  const probe = new Chess(onlineGame.fen());
  let move;
  try { move = probe.move(input); } catch { announce('Недопустимый ход. Проверьте клетки и очередь игры.'); return; }
  selected = null;
  online.pending = true;
  render();
  try {
    await onlineClient.request('game:move', { gameId: state.id, from: move.from, to: move.to, promotion: move.promotion });
  } catch (error) {
    announce(error.message);
  } finally {
    online.pending = false;
    render();
  }
}

function onlineResultText(state) {
  if (state.status === 'aborted') return 'Партия прервана: оба игрока отключились. Рейтинг не изменился.';
  const mine = online.color;
  const draw = state.result === '1/2-1/2';
  const won = (state.result === '1-0' && mine === 'w') || (state.result === '0-1' && mine === 'b');
  let reason = RESULT_REASONS[state.reason] || '';
  if (state.reason === 'resign') reason = won ? 'соперник сдался' : 'вы сдались';
  if (state.reason === 'abandon') reason = won ? 'соперник покинул партию' : 'вы не вернулись в партию вовремя';
  const change = state.ratingChange ? (mine === 'w' ? state.ratingChange.white : state.ratingChange.black) : 0;
  const outcome = draw ? 'Ничья' : won ? 'Вы победили' : 'Вы проиграли';
  return `Партия окончена. ${outcome}: ${reason}. Рейтинг ${change >= 0 ? '+' : ''}${change}.`;
}

function applyOnlineState(state) {
  if (!user) return;
  const previous = online.game;
  const isNew = !previous || previous.id !== state.id;
  const previousPly = isNew ? 0 : onlineGame.history().length;
  online.game = state;
  online.color = state.white.id === user.id ? 'w' : 'b';
  online.timeOffset = (state.serverTime || Date.now()) - Date.now();
  try {
    if (state.pgn && /\d\./.test(state.pgn)) onlineGame.loadPgn(state.pgn);
    else onlineGame.load(state.fen);
  } catch {
    onlineGame.load(state.fen);
  }
  const opponentColor = other(online.color);
  const opponent = opponentColor === 'w' ? state.white : state.black;
  const messages = [];

  if (isNew) {
    flipped.online = online.color === 'b';
    board.focusSquare = online.color === 'w' ? 'e2' : 'e7';
    online.searching = false;
    online.outgoing = null;
    if (state.status === 'active') {
      if (mode !== 'online') switchMode('online', { silent: true });
      selected = null;
      messages.push(state.event === 'start'
        ? `Партия началась! Соперник: ${opponent.username}, рейтинг ${opponent.rating}. Вы играете ${colorWord(online.color)}.`
        : `Продолжается онлайн-партия с ${opponent.username}. Вы играете ${colorWord(online.color)}.`);
      messages.push(onlineGame.turn() === online.color ? 'Ваш ход.' : 'Ход соперника.');
    }
  }

  const moves = onlineGame.history({ verbose: true });
  if (!isNew && moves.length > previousPly) {
    const move = moves.at(-1);
    selected = null;
    messages.push((move.color === online.color ? '' : 'Соперник. ') + spokenMove(move));
    if (state.status === 'active') messages.push(statusText(onlineGame) + (onlineGame.turn() === online.color ? ' Ваш ход.' : ''));
  }

  if (state.event === 'draw-offer') {
    messages.push(state.drawOffer === online.color
      ? 'Вы предложили ничью. Ждём ответа соперника.'
      : 'Соперник предлагает ничью. Примите или отклоните предложение под доской.');
  }
  if (state.event === 'draw-declined') {
    messages.push(state.declinedBy === online.color ? 'Вы отклонили ничью.' : 'Соперник отклонил предложение ничьей.');
  }
  if (state.event === 'presence' && previous && !isNew && previous.online[opponentColor] !== state.online[opponentColor]) {
    messages.push(state.online[opponentColor]
      ? 'Соперник снова в сети.'
      : `Соперник отключился. Если он не вернётся в течение ${Math.round(((state.deadline[opponentColor] || 0) - (state.serverTime || 0)) / 1000)} секунд, победа будет засчитана вам.`);
  }
  if (state.status !== 'active' && (isNew || previous.status === 'active')) {
    messages.push(onlineResultText(state));
    void refreshUser();
    void loadAccountData();
    void loadLeaderboard();
  }

  render();
  renderOnline();
  if (messages.length) announce(messages.join(' '), state.event === 'move');
}

function updatePresenceLine() {
  const state = online.game;
  if (!state) return;
  const opponentColor = other(online.color);
  let text = state.online[opponentColor] ? 'Соперник в сети.' : 'Соперник не в сети.';
  const deadline = state.deadline?.[opponentColor];
  if (state.status === 'active' && deadline) {
    const seconds = Math.max(0, Math.ceil((deadline - (Date.now() + online.timeOffset)) / 1000));
    text = `Соперник отключился. Победа будет засчитана вам через ${seconds} с, если он не вернётся.`;
  }
  if (state.status !== 'active') text = '';
  $('opponent-presence').textContent = text;
  $('opponent-presence').hidden = !text;
}

function renderOnline() {
  $('online-guest').hidden = Boolean(user);
  $('online-main').hidden = !user;
  clearInterval(countdownTimer);
  if (!user) return;
  const statusLabels = { connecting: 'Подключение к серверу…', online: 'Вы в сети', offline: 'Нет соединения. Переподключаемся…' };
  $('connection-status').textContent = statusLabels[online.status];
  $('connection-status').dataset.state = online.status;
  const connected = online.status === 'online';
  const state = online.game;
  $('online-lobby').hidden = Boolean(state);
  $('online-game-info').hidden = !state;
  $('online-heading').textContent = state ? (state.status === 'active' ? 'Идёт партия' : 'Партия окончена') : 'Онлайн-лобби';

  if (state) {
    $('online-white').textContent = `${state.white.username} (${state.white.rating})${online.color === 'w' ? ' — вы' : ''}`;
    $('online-black').textContent = `${state.black.username} (${state.black.rating})${online.color === 'b' ? ' — вы' : ''}`;
    $('online-result').hidden = state.status === 'active';
    $('online-result-text').textContent = state.status === 'active' ? '' : onlineResultText(state);
    updatePresenceLine();
    if (state.status === 'active' && state.deadline?.[other(online.color)]) countdownTimer = setInterval(updatePresenceLine, 1000);
    return;
  }

  $('quick-match').textContent = online.searching ? 'Отменить поиск' : 'Быстрая игра';
  $('quick-match').setAttribute('aria-pressed', String(online.searching));
  $('quick-match').disabled = !connected || Boolean(online.outgoing);
  $('queue-status').textContent = online.searching
    ? 'Ищем соперника… Партия начнётся, как только кто-то ещё нажмёт «Быстрая игра».'
    : online.lobby.searching ? `Сейчас ищут соперника: ${online.lobby.searching}.` : '';
  $('outgoing-invite').hidden = !online.outgoing;
  if (online.outgoing) $('outgoing-text').textContent = `Приглашение отправлено: ${online.outgoing.to.username}. Ждём ответа…`;

  const others = online.lobby.players.filter(entry => entry.id !== user.id);
  $('players-count').textContent = others.length ? `(${others.length})` : '';
  $('players-empty').hidden = others.length > 0;
  const playerStatus = { idle: 'свободен', playing: 'играет партию', searching: 'ищет соперника' };
  $('players').replaceChildren(...others.map(entry => {
    const li = document.createElement('li');
    const info = document.createElement('span');
    info.className = 'player-name';
    const strong = document.createElement('strong');
    strong.textContent = entry.username;
    const small = document.createElement('small');
    small.textContent = `Рейтинг ${entry.rating} · ${playerStatus[entry.status]}`;
    info.append(strong, small);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'secondary';
    button.textContent = 'Пригласить';
    button.setAttribute('aria-label', `Пригласить ${entry.username} на партию`);
    button.disabled = !connected || entry.status === 'playing' || online.searching || Boolean(online.outgoing);
    button.addEventListener('click', () => invitePlayer(entry));
    li.append(info, button);
    return li;
  }));
}

async function loadLeaderboard() {
  if (!(await serverReady)) return;
  try {
    const { players } = await api('/api/leaderboard');
    $('leaderboard').replaceChildren(...players.map(entry => {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = entry.username;
      const rating = document.createElement('strong');
      rating.textContent = entry.rating;
      li.append(name, rating);
      li.setAttribute('aria-label', `${entry.username}, рейтинг ${entry.rating}, партий ${entry.games}`);
      return li;
    }));
  } catch { /* таблица необязательна */ }
}

async function invitePlayer(entry) {
  try {
    const { invite } = await onlineClient.request('invite:send', { to: entry.id, color: $('invite-color').value });
    online.outgoing = invite;
    announce(`Приглашение отправлено: ${entry.username}. Ответ ожидается в течение минуты.`);
  } catch (error) {
    announce(error.message);
  }
  renderOnline();
}

function inviteColorText(invite) {
  if (invite.color === 'random') return 'Цвет будет выбран случайно.';
  return `Вы будете играть ${colorWord(other(invite.color))}.`;
}

function showInvite(invite) {
  online.incoming = invite;
  const text = `${invite.from.username} (рейтинг ${invite.from.rating}) приглашает вас сыграть партию. ${inviteColorText(invite)}`;
  $('invite-text').textContent = text;
  if (!$('invite-dialog').open) $('invite-dialog').showModal();
  announce(text + ' Примите или отклоните приглашение.');
}

async function respondInvite(accept) {
  const invite = online.incoming;
  online.incoming = null;
  if ($('invite-dialog').open) $('invite-dialog').close();
  if (!invite) return;
  try {
    await onlineClient.request('invite:respond', { id: invite.id, accept });
    if (!accept) announce('Приглашение отклонено.');
  } catch (error) {
    announce(error.message);
  }
}

function resetOnline() {
  online.lobby = { players: [], searching: 0 };
  online.searching = false;
  online.outgoing = null;
  online.incoming = null;
  online.game = null;
  online.color = null;
  online.pending = false;
  online.status = 'offline';
  onlineGame.reset();
  if ($('invite-dialog').open) $('invite-dialog').close();
}

onlineClient.addEventListener('status', ({ detail }) => {
  const wasOnline = online.status === 'online';
  if (detail.connected) {
    online.status = 'online';
    if (online.game?.status === 'active' && !wasOnline) announce('Связь с сервером восстановлена.');
  } else if (detail.error === 'unauthorized') {
    handleExpiredSession();
    return;
  } else if (detail.reason !== 'io client disconnect') {
    online.status = 'offline';
    if (wasOnline && online.game?.status === 'active') announce('Связь с сервером потеряна. Переподключаемся…');
  }
  renderOnline();
});

onlineClient.addEventListener('session', ({ detail }) => {
  online.lobby = detail.lobby;
  online.searching = detail.searching;
  online.outgoing = detail.invites.find(invite => invite.from.id === user?.id) || null;
  const incoming = detail.invites.find(invite => invite.to.id === user?.id);
  if (incoming && online.incoming?.id !== incoming.id) showInvite(incoming);
  if (detail.game) {
    applyOnlineState({ ...detail.game, event: 'resume' });
  } else if (online.game?.status === 'active') {
    online.game = null;
    onlineGame.reset();
    announce('Онлайн-партия завершилась, пока вы были не в сети. Результат есть в истории аккаунта.');
    void refreshUser();
    void loadAccountData();
    render();
  }
  renderOnline();
});

onlineClient.addEventListener('lobby', ({ detail }) => {
  online.lobby = detail;
  online.searching = detail.players.some(entry => entry.id === user?.id && entry.status === 'searching');
  renderOnline();
});

onlineClient.addEventListener('game:state', ({ detail }) => applyOnlineState(detail));
onlineClient.addEventListener('invite:received', ({ detail }) => showInvite(detail));
onlineClient.addEventListener('invite:closed', ({ detail }) => {
  if (online.incoming?.id === detail.id) {
    online.incoming = null;
    if ($('invite-dialog').open) $('invite-dialog').close();
    if (detail.reason === 'expired') announce(`Приглашение от ${detail.from.username} истекло.`);
    if (detail.reason === 'cancelled') announce(`${detail.from.username} отменяет приглашение.`);
  }
  if (online.outgoing?.id === detail.id) {
    online.outgoing = null;
    if (detail.reason === 'declined') announce(`${detail.to.username}: приглашение отклонено.`);
    if (detail.reason === 'expired') announce(`${detail.to.username}: время ответа на приглашение истекло.`);
  }
  renderOnline();
});

// ---------- Аккаунт и JWT ----------

function setUser(nextUser, { applyRemoteSettings = true } = {}) {
  const previousId = user?.id;
  user = nextUser;
  if (user && applyRemoteSettings) {
    if (user.settings) {
      settings = sanitizeSettings(user.settings);
      saveLocalSettings(settings);
      applySettings(settings);
      syncSettingsControls();
    } else {
      scheduleSettingsSync();
    }
  }
  if (user && user.id !== previousId) {
    resetOnline();
    online.status = 'connecting';
    onlineClient.connect(getToken());
    void loadAccountData();
  }
  if (!user) {
    onlineClient.disconnect();
    resetOnline();
    savedGames = [];
    onlineHistory = [];
  }
  renderAccount();
  renderPuzzleCard();
  renderOnline();
  render();
}

function handleExpiredSession() {
  clearToken();
  setUser(null);
  announce('Сеанс истёк. Войдите в аккаунт снова.');
}
onUnauthorized(handleExpiredSession);

async function loadUser() {
  if (!getToken()) { setUser(null); return; }
  try {
    const { user: loaded } = await api('/api/auth/me');
    setUser(loaded);
  } catch (error) {
    if (error.status !== 401) announce('Не удалось загрузить аккаунт. ' + error.message);
  }
}

async function refreshUser() {
  if (!user) return;
  try {
    const { user: loaded } = await api('/api/auth/me');
    user = { ...loaded };
    renderAccount();
    renderPuzzleCard();
  } catch { /* обновим позже */ }
}

async function loadAccountData() {
  if (!user) return;
  try {
    const [saved, played] = await Promise.all([api('/api/games'), api('/api/online-games')]);
    savedGames = saved.games;
    // Прерванные партии без единого хода в истории не показываем.
    onlineHistory = played.games.filter(entry => /\d\.\s*[a-hKQRBNO]/.test(entry.pgn.replace(/\[[^\]]*\]/g, '')));
    renderAccount();
  } catch { /* список партий необязателен */ }
}

function formatDate(value) {
  return new Date(value).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
}

function renderAccount() {
  $('account-name').textContent = user ? user.username : 'Войти';
  $('account-meta').textContent = user ? `Рейтинг ${user.rating}` : 'Вход и регистрация';
  $('account-avatar').textContent = user ? user.username.slice(0, 1).toUpperCase() : '?';
  $('account').setAttribute('aria-label', user ? `Аккаунт: ${user.username}, рейтинг ${user.rating}` : 'Вход и регистрация');
  $('settings-sync').textContent = user
    ? 'Настройки сохраняются в вашем аккаунте и применяются на всех устройствах.'
    : 'Настройки сохраняются в этом браузере. Войдите, чтобы они были доступны на всех устройствах.';
  $('auth-area').hidden = Boolean(user) || !serverMode;
  $('static-account').hidden = serverMode;
  $('profile-area').hidden = !user;
  $('account-title').textContent = user ? 'Ваш аккаунт' : 'Вход в аккаунт';
  if (!user) return;
  $('profile-avatar').textContent = user.username.slice(0, 1).toUpperCase();
  $('profile-name').textContent = user.username;
  $('profile-email').textContent = user.email;
  $('stat-rating').textContent = user.rating;
  $('stat-wins').textContent = user.stats.wins;
  $('stat-losses').textContent = user.stats.losses;
  $('stat-draws').textContent = user.stats.draws;
  $('profile-progress').textContent = `Решено задач: ${user.solvedPuzzles.length}`;

  $('online-history-empty').hidden = onlineHistory.length > 0;
  $('online-history').replaceChildren(...onlineHistory.map(entry => {
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'secondary history-entry';
    const mine = entry.white.id === user.id ? 'w' : 'b';
    const opponent = mine === 'w' ? entry.black : entry.white;
    const outcome = entry.status === 'aborted' ? 'прервана'
      : entry.result === '1/2-1/2' ? 'ничья'
      : (entry.result === '1-0') === (mine === 'w') ? 'победа' : 'поражение';
    const change = mine === 'w' ? entry.ratingChange.white : entry.ratingChange.black;
    button.textContent = `${opponent.username} · ${outcome}${entry.status === 'finished' ? ` (${change >= 0 ? '+' : ''}${change})` : ''} · ${formatDate(entry.createdAt)}`;
    button.setAttribute('aria-label', `Партия с ${opponent.username}, вы играли ${colorWord(mine)}: ${outcome}, ${formatDate(entry.createdAt)}. Открыть в анализе.`);
    button.addEventListener('click', () => openInAnalysis(entry.pgn, { date: entry.createdAt }));
    li.append(button);
    return li;
  }));

  $('saved-empty').hidden = savedGames.length > 0;
  // Без кнопки-крестика: партия открывается в анализе, а удалить её можно там же,
  // кнопкой «Удалить из сохранённых» в карточке партии.
  $('saved-games').replaceChildren(...savedGames.map(saved => {
    const li = document.createElement('li');
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'secondary history-entry';
    open.textContent = `${saved.title} · ${formatDate(saved.createdAt)}`;
    open.setAttribute('aria-label', `${saved.title}, ${formatDate(saved.createdAt)}. Открыть в анализе.`);
    open.addEventListener('click', () => openInAnalysis(saved.pgn, { title: saved.title, date: saved.createdAt, savedId: saved.id }));
    li.append(open);
    return li;
  }));
}

async function deleteSavedGame() {
  const id = analysisInfo?.savedId;
  if (!id) return;
  if (!confirm(`Удалить «${analysisInfo.event}» из сохранённых партий? Отменить это нельзя.`)) return;
  try {
    await api('/api/games/' + id, { method: 'DELETE' });
    analysisInfo.savedId = null;
    renderGameInfo();
    await loadAccountData();
    announce('Партия удалена из сохранённых. Она остаётся открытой в анализе до перехода к другой партии.');
  } catch (error) {
    announce(error.message);
  }
}

function showAccountError(text = '') {
  $('account-error').textContent = text;
  $('account-error').hidden = !text;
  if (text) speech.speak(text);
}

function authMode(register) {
  registering = register;
  $('login-field').hidden = register;
  $('username-field').hidden = !register;
  $('email-field').hidden = !register;
  $('confirm-field').hidden = !register;
  $('password-help').hidden = !register;
  $('auth-login').required = !register;
  $('auth-username').required = register;
  $('auth-email').required = register;
  $('auth-confirm').required = register;
  $('auth-password').autocomplete = register ? 'new-password' : 'current-password';
  $('auth-submit').textContent = register ? 'Создать аккаунт' : 'Войти';
  $('login-tab').setAttribute('aria-pressed', String(!register));
  $('register-tab').setAttribute('aria-pressed', String(register));
  showAccountError();
}

function openAccount() {
  showAccountError();
  if (!serverMode) $('account-title').textContent = 'Аккаунт в демо-версии';
  if (!$('account-dialog').open) $('account-dialog').showModal();
  if (user) { void refreshUser(); void loadAccountData(); }
}

// ---------- Демо-версия без сервера (GitHub Pages) ----------

function enterStaticMode() {
  document.documentElement.classList.add('static-mode');
  $('static-banner').hidden = false;
  // Ссылка на README репозитория: адрес вида https://<пользователь>.github.io/<репозиторий>/
  const owner = location.hostname.endsWith('.github.io') ? location.hostname.split('.')[0] : '';
  const repository = location.pathname.split('/').filter(Boolean)[0] || '';
  $('static-readme').href = owner && repository ? `https://github.com/${owner}/${repository}#readme` : 'licenses.txt';
  $('account-meta').textContent = 'Демо-версия';
  $('online-guest').querySelector('p').textContent = 'Игра с людьми онлайн работает только при запуске сервера Node.js с MongoDB. На GitHub Pages его нет, поэтому здесь доступны игра с компьютером, анализ и задачи.';
  $('online-login').hidden = true;
  document.querySelector('.leaderboard-block').hidden = true;
  $('save').hidden = true;
  renderAccount();
  renderPuzzleCard();
  renderOnline();
}

// ---------- Анализ ----------

const RESULT_TEXT = { '1-0': 'победа белых', '0-1': 'победа чёрных', '1/2-1/2': 'ничья', '*': 'партия не завершена' };

// Партия открывается без показа текста PGN: вместо него — карточка с игроками и датой.
function loadPgn(pgn, { title = '', date = '', savedId = null } = {}) {
  if (pgn.length > 200000) { announce('Файл слишком большой. Максимум 200 тысяч символов.'); return false; }
  const imported = new Chess();
  try { imported.loadPgn(pgn); } catch { announce('Не удалось прочитать PGN. Проверьте запись партии.'); return false; }
  const moves = imported.history({ verbose: true });
  if (!moves.length) { announce('В партии нет ходов.'); return false; }
  if (moves.length > 300) { announce('Максимум 300 полуходов в одной партии для анализа.'); return false; }
  cancelTask();
  const headers = imported.getHeaders();
  const clean = value => (value && !/^[?.\s]*$/.test(value) ? value : '');
  analysisInfo = {
    white: clean(headers.White) || 'Белые',
    black: clean(headers.Black) || 'Чёрные',
    result: clean(headers.Result) || '*',
    event: title || (clean(headers.Event) === 'Blindchess online' ? 'Онлайн-партия Blindchess' : clean(headers.Event)),
    date: date ? formatDate(date) : clean(headers.Date).replace(/^(\d{4})\.(\d{2})\.(\d{2})$/, '$3.$2.$1'),
    modified: false,
    savedId,            // если партия открыта из «Сохранённых партий» — её можно удалить
  };
  analysisMoves = moves;
  analysisStart = moves[0].before;
  analysisGame = new Chess(analysisStart);
  analysisIndex = 0;
  reviews = [];
  reviewData = null;
  flipped.analysis = false;
  $('analysis-progress').hidden = true;
  $('evaluation').textContent = '';
  render();
  announce(`Партия открыта: ${analysisInfo.white} — ${analysisInfo.black}, ${moves.length} ${plural(moves.length, ['полуход', 'полухода', 'полуходов'])}. Листайте ходы стрелками или запустите обзор партии.`);
  return true;
}

function openInAnalysis(pgn, meta = {}) {
  if ($('account-dialog').open) $('account-dialog').close();
  switchMode('analysis', { silent: true });
  loadPgn(pgn, meta);
}

function renderGameInfo() {
  $('delete-saved').hidden = !(analysisInfo?.savedId && user);
  if (!analysisInfo) {
    $('game-players').textContent = analysisMoves.length ? 'Своя позиция' : 'Партия не открыта';
    $('game-meta').textContent = analysisMoves.length
      ? `Ходов: ${analysisMoves.length}. Делайте ходы на доске — Stockfish оценит каждый.`
      : 'Откройте партию из профиля («Онлайн-партии» или «Сохранённые партии») или загрузите PGN ниже. Можно также делать ходы прямо на доске.';
    return;
  }
  $('game-players').textContent = `${analysisInfo.white} — ${analysisInfo.black}`;
  const parts = [analysisInfo.event, analysisInfo.date, RESULT_TEXT[analysisInfo.result] || analysisInfo.result,
    `${analysisMoves.length} ${plural(analysisMoves.length, ['полуход', 'полухода', 'полуходов'])}`];
  if (analysisInfo.modified) parts.push('с вашими ходами');
  $('game-meta').textContent = parts.filter(Boolean).join(' · ');
}

// Ход на доске в анализе: продолжает партию с текущей позиции (как «вариант» на chess.com).
function analysisMove(input) {
  if (busy) { announce('Дождитесь окончания обзора партии.'); return; }
  const probe = new Chess(analysisGame.fen());
  let move;
  try { move = probe.move(input); } catch { announce('Недопустимый ход. Проверьте клетки и очередь игры.'); return; }
  const replaced = analysisMoves.length > analysisIndex;
  if (!analysisMoves.length) analysisStart = analysisGame.fen();
  analysisMoves = analysisMoves.slice(0, analysisIndex).concat(move);
  reviews = reviews.slice(0, analysisIndex);
  if (reviewData) reviewData = null;
  analysisGame.move({ from: move.from, to: move.to, promotion: move.promotion });
  analysisIndex++;
  if (analysisInfo && replaced) analysisInfo.modified = true;
  selected = null;
  render();
  announce(spokenMove(move) + ' ' + statusText(analysisGame) + (replaced ? ' Дальнейшие ходы партии заменены вашим вариантом.' : ''));
}

function navigateAnalysis(index) {
  if (busy) { announce('Остановите обзор, чтобы перемещаться по партии.'); return; }
  analysisIndex = Math.max(0, Math.min(analysisMoves.length, index));
  analysisGame = new Chess(analysisStart);
  for (const move of analysisMoves.slice(0, analysisIndex)) analysisGame.move({ from: move.from, to: move.to, promotion: move.promotion });
  selected = null;
  render();
  const review = reviews[analysisIndex - 1];
  let text = summaryText(analysisGame, lastMove());
  if (review) {
    text += ` ${CATEGORIES[review.category].label}.`;
    if (!['best', 'excellent'].includes(review.category) && review.bestMove) text += ` Лучше было: ${shortSpoken(review.bestMove)}.`;
  }
  announce(text);
}

function speakOrSkip() {
  if (evalState.key === evalKey() && evalState.line) speakEvaluation();
  else say('Stockfish ещё считает позицию.');
}

// «Обзор партии»: оценка каждой позиции, классы ходов и точность (как Game Review на chess.com).
async function analyzeGame() {
  if (!analysisMoves.length) { announce('Сначала откройте партию.'); return; }
  live.cancel();
  const task = version;
  setBusy(true);
  $('cancel-analysis').hidden = false;
  $('analysis-progress').hidden = false;
  $('analysis-progress').max = analysisMoves.length;
  $('analysis-progress').value = 0;
  reviews = [];
  reviewData = null;
  renderReview();
  announce('Начинаем обзор партии. Stockfish оценит каждый ход — это займёт около минуты.');
  try {
    let before = await evaluate(analysisStart, 14);
    const evals = [whiteView(before, analysisStart.split(' ')[1])];
    for (let i = 0; i < analysisMoves.length; i++) {
      if (task !== version) return;
      const move = analysisMoves[i];
      const afterGame = new Chess(move.after);
      const after = afterGame.isCheckmate() ? { cp: -MATE_SCORE, mate: 0, best: '(none)' }
        : afterGame.isDraw() ? { cp: 0, mate: null, best: '(none)' }
        : await evaluate(move.after, 14);
      if (task !== version) return;
      // Оценки UCI даны для стороны, которая ходит: before — для автора хода, after — для соперника.
      const loss = Math.max(0, winChance(before.cp) - winChance(-after.cp));
      const played = move.from + move.to + (move.promotion || '');
      let bestMove = null;
      if (before.best && before.best !== '(none)') {
        try { bestMove = playUci(new Chess(move.before), before.best); } catch { bestMove = null; }
      }
      const category = classifyMove(loss, before.best === played);
      reviews.push({ category, loss, accuracy: moveAccuracy(loss), bestMove, color: move.color });
      evals.push(whiteView(after, afterGame.turn()));
      before = after;
      $('analysis-progress').value = i + 1;
      $('evaluation').textContent = `Оценено ${i + 1} из ${analysisMoves.length} полуходов`;
      renderHistory();
    }
    const side = color => {
      const own = reviews.filter(review => review.color === color);
      const accuracy = own.length ? own.reduce((sum, review) => sum + review.accuracy, 0) / own.length : 0;
      const counts = Object.fromEntries(Object.keys(CATEGORIES).map(key => [key, own.filter(review => review.category === key).length]));
      return { accuracy, counts };
    };
    reviewData = { evals, white: side('w'), black: side('b') };
    const percent = value => Math.round(value);
    const text = `Обзор завершён. Точность: ${analysisInfo?.white || 'белые'} — ${percent(reviewData.white.accuracy)} %, ${analysisInfo?.black || 'чёрные'} — ${percent(reviewData.black.accuracy)} %. `
      + `Зевков: у белых ${reviewData.white.counts.blunder}, у чёрных ${reviewData.black.counts.blunder}. `
      + `Ошибок: у белых ${reviewData.white.counts.mistake}, у чёрных ${reviewData.black.counts.mistake}. Листайте ходы, чтобы услышать оценку каждого.`;
    $('evaluation').textContent = text;
    announce(text);
  } catch (error) {
    if (task === version) announce(error.message);
  } finally {
    if (task === version) {
      setBusy(false);
      $('cancel-analysis').hidden = true;
      $('analysis-progress').hidden = true;
      render();
    }
  }
}

// Обзор: таблица точности и классов ходов + график оценки.
function renderReview() {
  const show = mode === 'analysis' && Boolean(reviewData);
  $('review-panel').hidden = !show;
  if (!show) return;
  $('review-white').textContent = analysisInfo?.white || 'Белые';
  $('review-black').textContent = analysisInfo?.black || 'Чёрные';
  const row = (label, white, black, className = '') => {
    const tr = document.createElement('tr');
    if (className) tr.className = className;
    const th = document.createElement('th');
    th.scope = 'row';
    th.append(...(Array.isArray(label) ? label : [label]));
    const w = document.createElement('td');
    w.textContent = white;
    const b = document.createElement('td');
    b.textContent = black;
    tr.append(th, w, b);
    return tr;
  };
  const rows = [row('Точность', Math.round(reviewData.white.accuracy) + ' %', Math.round(reviewData.black.accuracy) + ' %', 'accuracy-row')];
  for (const [key, category] of Object.entries(CATEGORIES)) {
    const badge = document.createElement('span');
    badge.className = 'move-badge review-' + key;
    badge.setAttribute('aria-hidden', 'true');
    badge.textContent = category.symbol;
    rows.push(row([badge, ' ' + category.label], reviewData.white.counts[key], reviewData.black.counts[key]));
  }
  $('review-body').replaceChildren(...rows);
  renderGraph();
}

function renderGraph() {
  const svg = $('eval-graph');
  const evals = reviewData.evals;
  const width = 300;
  const height = 80;
  const n = Math.max(1, evals.length - 1);
  const point = (value, index) => {
    const cp = value.mate !== null ? (value.mate > 0 || (value.mate === 0 && value.cp > 0) ? MATE_SCORE : -MATE_SCORE) : value.cp;
    return [(index / n) * width, height - (winChance(cp) / 100) * height];
  };
  const points = evals.map(point);
  const NS = 'http://www.w3.org/2000/svg';
  const make = (tag, attributes) => {
    const element = document.createElementNS(NS, tag);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    return element;
  };
  const area = make('path', {
    d: `M0,${height} ` + points.map(([x, y]) => `L${x.toFixed(1)},${y.toFixed(1)}`).join(' ') + ` L${width},${height} Z`,
    class: 'graph-white',
  });
  const middle = make('line', { x1: 0, x2: width, y1: height / 2, y2: height / 2, class: 'graph-mid' });
  const marker = make('line', { x1: (analysisIndex / n) * width, x2: (analysisIndex / n) * width, y1: 0, y2: height, class: 'graph-cursor' });
  const dots = reviews.map((review, index) => {
    if (!['mistake', 'blunder', 'inaccuracy'].includes(review.category)) return null;
    const [x, y] = points[index + 1];
    return make('circle', { cx: x, cy: y, r: 2.6, class: 'graph-dot review-' + review.category });
  }).filter(Boolean);
  svg.replaceChildren(make('rect', { x: 0, y: 0, width, height, class: 'graph-black' }), area, middle, ...dots, marker);
  svg.setAttribute('aria-label', `График оценки по ходам. ${evalSpoken(evals.at(-1))}`);
}

// ---------- Подписки на события страницы ----------

for (const button of document.querySelectorAll('[data-mode]')) {
  button.addEventListener('click', () => switchMode(button.dataset.mode));
}
document.querySelector('.brand').addEventListener('click', event => { event.preventDefault(); switchMode('home'); });
$('home-play').addEventListener('click', () => switchMode('play'));
$('home-read').addEventListener('click', readHomePage);
for (const card of document.querySelectorAll('[data-go]')) card.addEventListener('click', () => switchMode(card.dataset.go));

for (const input of document.querySelectorAll('input[name="text-scale"]')) {
  input.addEventListener('change', () => updateSetting('textScale', Number(input.value)));
}
$('high-contrast').addEventListener('change', event => updateSetting('highContrast', event.target.checked));
$('highlight-moves').addEventListener('change', event => updateSetting('highlightMoves', event.target.checked));
$('highlight-last').addEventListener('change', event => updateSetting('highlightLastMove', event.target.checked));
$('cell-voice').addEventListener('change', event => updateSetting('cellVoice', event.target.checked));
$('hover-voice').addEventListener('change', event => {
  updateSetting('hoverVoice', event.target.checked);
  announce(event.target.checked ? 'Озвучка горячих клавиш при наведении включена.' : 'Озвучка горячих клавиш при наведении выключена.');
});
$('contrast-board').addEventListener('change', event => {
  updateSetting('theme', event.target.checked ? 'contrast' : 'wood');
  announce(event.target.checked ? 'Контрастная доска включена.' : 'Контрастная доска выключена, доска снова деревянная.');
});
$('level').addEventListener('change', event => setLevel(Number(event.target.value)));
$('player-color').addEventListener('change', event => {
  announce(`В новой партии вы будете играть ${colorWord(event.target.value)}. Нажмите «Начать новую партию».`);
});
$('show-eval').addEventListener('change', event => {
  updateSetting('showEval', event.target.checked);
  announce(event.target.checked ? 'Шкала оценки позиции включена.' : 'Шкала оценки позиции выключена.');
});
$('speech-rate').addEventListener('input', event => { $('rate-value').value = event.target.value; });
$('speech-rate').addEventListener('change', event => updateSetting('speechRate', Number(event.target.value)));
$('voice').addEventListener('change', event => {
  updateSetting('voice', event.target.checked);
  if (settings.voice) announce('Голосовое сопровождение включено.');
  else speech.stop();
});

$('settings-toggle').addEventListener('click', () => {
  if (document.body.classList.contains('settings-open')) closeSettings();
  else openSettings();
});
$('settings-close').addEventListener('click', () => closeSettings());
$('settings-backdrop').addEventListener('click', () => closeSettings());
$('settings').addEventListener('keydown', event => {
  if (event.key === 'Escape' && document.body.classList.contains('settings-open')) { event.preventDefault(); closeSettings(); }
});
drawerQuery.addEventListener('change', () => { if (!drawerQuery.matches) closeSettings(false); });

$('read-summary').addEventListener('click', () => {
  if (speech.speaking) speech.stop();
  else speech.speak(summaryText(game(), lastMove()), { force: true });
});
$('read-all').addEventListener('click', readAllPieces);
$('stop-speech').addEventListener('click', () => speech.stop());
$('flip').addEventListener('click', () => {
  flipped[mode] = !flipped[mode];
  renderBoard();
  renderEval();
  announce(flipped[mode] ? 'Доска развёрнута: чёрные снизу.' : 'Доска развёрнута: белые снизу.');
});
$('new-game').addEventListener('click', startGame);
$('move-form').addEventListener('submit', event => {
  event.preventDefault();
  const value = $('move-input').value.trim();
  if (!value) { announce('Введите ход, например e2 e4.'); return; }
  const compact = value.toLowerCase().replace(/[\s-]/g, '');
  if (/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(compact)) {
    makeMove({ from: compact.slice(0, 2), to: compact.slice(2, 4), promotion: compact[4] || $('promotion').value });
  } else {
    makeMove(value);
  }
  $('move-input').value = '';
});
$('undo').addEventListener('click', () => {
  if (busy) return;
  if (!playGame.history().length) { announce('Пока нет ходов для отмены.'); return; }
  playGame.undo();
  if (playGame.turn() !== player && playGame.history().length) playGame.undo();
  selected = null;
  hint = null;
  render();
  announce('Последний ход отменён. ' + statusText(playGame));
  void engineTurn();
});
$('hint').addEventListener('click', async () => {
  if (busy || playGame.isGameOver() || playGame.turn() !== player) return;
  const task = version;
  setBusy(true);
  try {
    const result = await evaluate(playGame.fen());
    if (task !== version) return;
    const move = uciMove(new Chess(playGame.fen()), result.best);
    hint = { from: move.from, to: move.to };
    busy = false;
    renderBoard();
    say('Подсказка: ' + spokenMove(move) + (settings.highlightMoves ? ' Ход показан стрелкой на доске.' : ''));
  } catch (error) {
    if (task === version) announce(error.message);
  } finally {
    if (task === version) setBusy(false);
  }
});
$('export').addEventListener('click', () => {
  if (!playGame.history().length) { announce('Сначала сделайте хотя бы один ход.'); return; }
  const url = URL.createObjectURL(new Blob([playGame.pgn()], { type: 'application/x-chess-pgn' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'blindchess-game.pgn';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  announce('Файл PGN подготовлен для скачивания.');
});
$('analyze-play').addEventListener('click', () => {
  if (!playGame.history().length) { announce('Сначала сделайте хотя бы один ход.'); return; }
  const copy = new Chess();
  copy.loadPgn(playGame.pgn());
  copy.setHeader('White', player === 'w' ? (user?.username || 'Вы') : 'Stockfish');
  copy.setHeader('Black', player === 'b' ? (user?.username || 'Вы') : 'Stockfish');
  openInAnalysis(copy.pgn(), { title: `Партия со Stockfish, уровень ${level}`, date: new Date().toISOString() });
});
$('save').addEventListener('click', () => {
  if (!playGame.history().length) { announce('Сначала сделайте хотя бы один ход.'); return; }
  if (!serverMode) { announce('В демо-версии партии не сохраняются в аккаунт. Скачайте партию в формате PGN или нажмите «Разобрать партию».'); return; }
  if (!user) { authMode(false); openAccount(); announce('Войдите в аккаунт, чтобы сохранить партию.'); return; }
  $('save-title').value = 'Партия со Stockfish — ' + new Date().toLocaleDateString('ru-RU');
  $('save-error').hidden = true;
  $('save-dialog').showModal();
});
$('save-form').addEventListener('submit', async event => {
  event.preventDefault();
  $('save-submit').disabled = true;
  try {
    await api('/api/games', { method: 'POST', body: { title: $('save-title').value, pgn: playGame.pgn() } });
    await loadAccountData();
    $('save-dialog').close();
    announce('Партия сохранена в аккаунте.');
  } catch (error) {
    $('save-error').hidden = false;
    $('save-error').textContent = error.message;
  } finally {
    $('save-submit').disabled = false;
  }
});

// Онлайн
$('online-login').addEventListener('click', () => { authMode(false); openAccount(); });
$('quick-match').addEventListener('click', async () => {
  try {
    if (online.searching) {
      await onlineClient.request('queue:leave');
      online.searching = false;
      announce('Поиск соперника отменён.');
    } else {
      const result = await onlineClient.request('queue:join');
      online.searching = result.searching;
      if (result.searching) announce('Ищем соперника. Партия начнётся автоматически.');
    }
  } catch (error) {
    announce(error.message);
  }
  renderOnline();
});
$('cancel-invite').addEventListener('click', async () => {
  if (!online.outgoing) return;
  try {
    await onlineClient.request('invite:cancel', { id: online.outgoing.id });
    online.outgoing = null;
    announce('Приглашение отменено.');
  } catch (error) {
    online.outgoing = null;
    announce(error.message);
  }
  renderOnline();
});
$('invite-accept').addEventListener('click', () => respondInvite(true));
$('invite-decline').addEventListener('click', () => respondInvite(false));
$('invite-dialog').addEventListener('cancel', event => { event.preventDefault(); void respondInvite(false); });
$('offer-draw').addEventListener('click', async () => {
  try { await onlineClient.request('game:draw', { gameId: online.game?.id, action: 'offer' }); }
  catch (error) { announce(error.message); }
});
$('draw-accept').addEventListener('click', async () => {
  try { await onlineClient.request('game:draw', { gameId: online.game?.id, action: 'accept' }); }
  catch (error) { announce(error.message); }
});
$('draw-decline').addEventListener('click', async () => {
  try { await onlineClient.request('game:draw', { gameId: online.game?.id, action: 'decline' }); }
  catch (error) { announce(error.message); }
});
$('resign').addEventListener('click', async () => {
  if (!online.game || !confirm('Сдаться? Партия будет засчитана как поражение.')) return;
  try { await onlineClient.request('game:resign', { gameId: online.game.id }); }
  catch (error) { announce(error.message); }
});
$('back-to-lobby').addEventListener('click', () => {
  online.game = null;
  onlineGame.reset();
  flipped.online = false;
  render();
  renderOnline();
  announce('Вы в лобби. Нажмите «Быстрая игра» или пригласите игрока из списка.');
  $('quick-match').focus();
});
$('analyze-online').addEventListener('click', () => {
  if (onlineGame.history().length) openInAnalysis(onlineGame.pgn());
  else announce('В этой партии не было ходов.');
});

// Аккаунт
$('account').addEventListener('click', openAccount);
for (const button of document.querySelectorAll('.close-dialog')) button.addEventListener('click', () => button.closest('dialog').close());
$('help').addEventListener('click', openHelp);
$('login-tab').addEventListener('click', () => authMode(false));
$('register-tab').addEventListener('click', () => authMode(true));
$('show-password').addEventListener('change', () => {
  for (const id of ['auth-password', 'auth-confirm']) $(id).type = $('show-password').checked ? 'text' : 'password';
});
$('auth-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (registering && $('auth-password').value !== $('auth-confirm').value) { showAccountError('Пароли не совпадают.'); return; }
  $('auth-submit').disabled = true;
  showAccountError();
  try {
    const body = registering
      ? { username: $('auth-username').value, email: $('auth-email').value, password: $('auth-password').value }
      : { login: $('auth-login').value, password: $('auth-password').value };
    const result = await api('/api/auth/' + (registering ? 'register' : 'login'), { method: 'POST', body });
    setToken(result.token, $('remember').checked);
    $('auth-password').value = '';
    $('auth-confirm').value = '';
    $('account-dialog').close();
    setUser(result.user);
    announce(registering ? `Аккаунт создан. Добро пожаловать, ${result.user.username}!` : `Вы вошли как ${result.user.username}.`);
  } catch (error) {
    showAccountError(error.message);
  } finally {
    $('auth-submit').disabled = false;
  }
});
$('logout').addEventListener('click', () => {
  clearToken();
  setUser(null);
  authMode(false);
  announce('Вы вышли из аккаунта.');
});

// Задачи и уроки
$('next-puzzle').addEventListener('click', nextPuzzle);
$('next-puzzle-inline').addEventListener('click', nextPuzzle);
$('puzzle-theme').addEventListener('change', rememberFilter);
$('puzzle-level').addEventListener('change', rememberFilter);
$('puzzle-hint').addEventListener('click', puzzleHint);
$('puzzle-solution').addEventListener('click', showSolution);
$('retry-puzzle').addEventListener('click', () => { if (puzzle.data) startPuzzle(puzzle.data); });
lessons.forEach((lesson, index) => $('lesson-select').append(new Option(lesson.title, index)));
$('lesson-select').addEventListener('change', showLesson);
$('read-lesson').addEventListener('click', () => {
  const lesson = lessons[Number($('lesson-select').value)];
  speech.speak(lesson.title + '. ' + lesson.text, { force: true });
});

// Анализ
$('load-pgn').addEventListener('click', () => {
  if (loadPgn($('pgn-input').value)) { $('pgn-input').value = ''; $('pgn-import').open = false; }
});
$('pgn-file').addEventListener('change', async () => {
  const file = $('pgn-file').files[0];
  if (!file) return;
  if (file.size > 200000) { announce('Максимальный размер файла — 200 КБ.'); return; }
  try {
    if (loadPgn(await file.text(), { title: file.name.replace(/\.(pgn|txt)$/i, '') })) $('pgn-import').open = false;
  } catch { announce('Не удалось прочитать файл.'); }
  $('pgn-file').value = '';
});
$('first-position').addEventListener('click', () => navigateAnalysis(0));
$('previous-position').addEventListener('click', () => navigateAnalysis(analysisIndex - 1));
$('next-position').addEventListener('click', () => navigateAnalysis(analysisIndex + 1));
$('last-position').addEventListener('click', () => navigateAnalysis(analysisMoves.length));
$('evaluate-position').addEventListener('click', speakOrSkip);
$('speak-best').addEventListener('click', speakOrSkip);
$('engine-on').addEventListener('change', event => {
  liveEnabled = event.target.checked;
  evalState = { ...evalState, live: false };
  render();
  announce(liveEnabled ? 'Анализ Stockfish включён.' : 'Анализ Stockfish выключен.');
});
$('analyze-game').addEventListener('click', analyzeGame);
$('delete-saved').addEventListener('click', deleteSavedGame);
$('cancel-analysis').addEventListener('click', () => {
  cancelTask();
  $('analysis-progress').hidden = true;
  render();
  announce('Обзор остановлен. Уже полученные оценки ходов сохранены.');
});
$('eval-graph').addEventListener('click', event => {
  if (!reviewData) return;
  const box = event.currentTarget.getBoundingClientRect();
  navigateAnalysis(Math.round(((event.clientX - box.left) / box.width) * (reviewData.evals.length - 1)));
});

// Горячие клавиши (event.code работает и в русской раскладке).
document.addEventListener('keydown', event => {
  const target = event.target;
  const typing = target.closest?.('input, textarea, select, [contenteditable], #board');
  if (mode === 'analysis' && !event.altKey && !event.ctrlKey && !event.metaKey && !typing && !document.querySelector('dialog[open]')) {
    if (event.key === 'ArrowLeft') { event.preventDefault(); navigateAnalysis(analysisIndex - 1); return; }
    if (event.key === 'ArrowRight') { event.preventDefault(); navigateAnalysis(analysisIndex + 1); return; }
  }
  if (!event.altKey || event.ctrlKey || event.metaKey) return;
  // Alt+↓ в выпадающем списке открывает его — эту стандартную клавишу не перехватываем.
  if ((event.code === 'ArrowUp' || event.code === 'ArrowDown') && target.closest?.('select')) return;
  // Alt+1…5 — разделы сайта по порядку в меню, Alt+0 — настройки доступности.
  const sectionKey = /^(Digit|Numpad)([0-5])$/.exec(event.code);
  if (sectionKey) {
    event.preventDefault();
    const index = Number(sectionKey[2]);
    if (index === 0) openSettingsByKey();
    else goToSection(SECTION_KEYS[index - 1]);
    return;
  }
  const actions = {
    ArrowUp: () => setLevel(level + 1),
    ArrowDown: () => setLevel(level - 1),
    KeyB: () => { if (mode === 'home') switchMode('play'); board.focus(); },
    KeyA: () => { closeSettings(false); openAccount(); announce(user ? `Аккаунт ${user.username}.` : 'Вход и регистрация.'); },
    KeyH: openHelp,
    KeyV: readAllPieces,
    KeyX: () => speech.stop(),
    KeyR: () => speech.speak(lastMessage, { force: true }),
    KeyS: () => {
      updateSetting('voice', !settings.voice);
      if (settings.voice) announce('Голосовое сопровождение включено.');
      else { speech.stop(); $('notification').textContent = 'Голосовое сопровождение выключено.'; }
    },
    KeyT: cycleTextScale,
    KeyC: () => toggleSetting('highContrast', 'Высокая контрастность'),
    KeyL: () => toggleSetting('highlightMoves', 'Подсветка ходов'),
    KeyE: speakEvaluation,
  };
  const action = actions[event.code];
  if (action) { event.preventDefault(); action(); }
});
window.addEventListener('pagehide', () => { speech.stop(); engine.destroy(); live.destroy(); });

// ---------- Запуск ----------
setupHotkeys();
applySettings(settings);
syncSettingsControls();
authMode(false);
showLesson();
renderAccount();
renderPuzzleCard();
const initialMode = location.hash.slice(1);
switchMode(MODES[initialMode] ? initialMode : 'home', { silent: true });
// Сначала узнаём, есть ли сервер: с ним — вход и онлайн-игра, без него — демо-версия.
void serverReady.then(ok => (ok ? loadUser() : enterStaticMode()));
