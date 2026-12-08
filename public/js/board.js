import { pieceNames } from './chess-helpers.js';

// Сплошные глифы для обоих цветов: цвет задаёт CSS. ︎ просит браузер
// показать символ как текст, а не как эмодзи (важно для iOS и Android).
const GLYPHS = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
const TEXT_STYLE = '︎';
const colorName = color => (color === 'w' ? 'белые' : 'чёрные');
const SVG = 'http://www.w3.org/2000/svg';

/**
 * Доска из 64 кнопок с «блуждающим» tabindex: Tab попадает на одну клетку,
 * стрелки перемещают фокус. Кнопки создаются один раз и обновляются на месте,
 * поэтому фокус клавиатуры не теряется после каждого хода.
 */
export class BoardView {
  constructor(root, { onActivate, onFocus, onEscape }) {
    this.root = root;
    this.onActivate = onActivate;
    this.onFocus = onFocus;
    this.onEscape = onEscape;
    this.cells = new Map();
    this.flipped = null;
    this.focusSquare = 'e2';
    this.silent = false;
  }

  grid(flipped = this.flipped) {
    const files = [...'abcdefgh'];
    const ranks = [8, 7, 6, 5, 4, 3, 2, 1];
    if (flipped) { files.reverse(); ranks.reverse(); }
    return ranks.map(rank => files.map(file => file + rank));
  }

  build(flipped) {
    this.flipped = flipped;
    this.cells.clear();
    const fragment = document.createDocumentFragment();
    for (const squares of this.grid()) {
      const row = document.createElement('div');
      row.className = 'board-row';
      row.setAttribute('role', 'row');
      for (const square of squares) {
        const button = document.createElement('button');
        const dark = (square.charCodeAt(0) - 97 + Number(square[1])) % 2 === 1;
        button.type = 'button';
        button.className = 'square ' + (dark ? 'dark' : 'light');
        button.dataset.square = square;
        button.setAttribute('role', 'gridcell');
        const piece = document.createElement('span');
        piece.className = 'piece';
        piece.setAttribute('aria-hidden', 'true');
        const coordinate = document.createElement('span');
        coordinate.className = 'coordinate';
        coordinate.textContent = square;
        coordinate.setAttribute('aria-hidden', 'true');
        button.append(piece, coordinate);
        button.addEventListener('focus', () => {
          this.focusSquare = square;
          for (const cell of this.cells.values()) cell.tabIndex = cell === button ? 0 : -1;
          if (!this.silent) this.onFocus?.(square, button.getAttribute('aria-label'));
        });
        button.addEventListener('click', () => this.onActivate(square));
        button.addEventListener('keydown', event => this.keydown(event, square));
        this.cells.set(square, button);
        row.append(button);
      }
      fragment.append(row);
    }
    // Слой со стрелками (лучший ход Stockfish, подсказка). Только для зрения, диктор получает текст.
    this.arrowLayer = document.createElementNS(SVG, 'svg');
    this.arrowLayer.setAttribute('class', 'arrows');
    this.arrowLayer.setAttribute('viewBox', '0 0 8 8');
    this.arrowLayer.setAttribute('aria-hidden', 'true');
    this.arrowKey = '';
    fragment.append(this.arrowLayer);
    this.root.replaceChildren(fragment);
  }

  // Центр клетки в координатах слоя 8×8 с учётом разворота доски.
  center(square) {
    let column = square.charCodeAt(0) - 97;
    let row = 8 - Number(square[1]);
    if (this.flipped) { column = 7 - column; row = 7 - row; }
    return [column + 0.5, row + 0.5];
  }

  drawArrows(arrows = []) {
    const key = arrows.map(arrow => arrow.from + arrow.to + arrow.kind).join('|');
    if (key === this.arrowKey) return;
    this.arrowKey = key;
    this.arrowLayer.replaceChildren(...arrows.map(({ from, to, kind }) => {
      const [x1, y1] = this.center(from);
      const [x2, y2] = this.center(to);
      const length = Math.hypot(x2 - x1, y2 - y1);
      const ux = (x2 - x1) / length;
      const uy = (y2 - y1) / length;
      const px = -uy;
      const py = ux;
      const shaft = 0.09;
      const head = 0.3;
      const headLength = 0.42;
      const sx = x1 + ux * 0.2;
      const sy = y1 + uy * 0.2;
      const tx = x2 - ux * 0.12;
      const ty = y2 - uy * 0.12;
      const bx = tx - ux * headLength;
      const by = ty - uy * headLength;
      const points = [
        [sx + px * shaft, sy + py * shaft], [bx + px * shaft, by + py * shaft], [bx + px * head, by + py * head],
        [tx, ty], [bx - px * head, by - py * head], [bx - px * shaft, by - py * shaft], [sx - px * shaft, sy - py * shaft],
      ];
      const polygon = document.createElementNS(SVG, 'polygon');
      polygon.setAttribute('points', points.map(point => point.map(value => value.toFixed(3)).join(',')).join(' '));
      polygon.setAttribute('class', 'arrow arrow-' + kind);
      return polygon;
    }));
  }

  keydown(event, square) {
    // Сочетания с Alt/Ctrl — это горячие клавиши приложения (например, Alt+↑ — уровень Stockfish).
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const delta ={ ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[event.key];
    if (delta) {
      event.preventDefault();
      const grid = this.grid();
      const row = grid.findIndex(squares => squares.includes(square));
      const column = grid[row].indexOf(square);
      const clamp = value => Math.max(0, Math.min(7, value));
      this.cells.get(grid[clamp(row + delta[0])][clamp(column + delta[1])]).focus();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      this.onEscape?.();
    }
  }

  focus(square = this.focusSquare, silent = false) {
    const cell = this.cells.get(square);
    if (!cell) return;
    this.silent = silent;
    cell.focus();
    this.silent = false;
  }

  /**
   * view: { game, flipped, selected, legal: Map<клетка, ход>, lastMove, checkSquare, hint,
   *         showLegal, showLast, theme, busy, arrows: [{ from, to, kind }] }
   */
  render(view) {
    const hadFocus = this.root.contains(document.activeElement);
    if (view.flipped !== this.flipped) this.build(view.flipped);
    if (!this.cells.has(this.focusSquare)) this.focusSquare = 'e2';
    this.root.className = ['board', 'theme-' + view.theme, view.showLegal && 'show-legal',
      view.showLast && 'show-last', view.busy && 'is-busy'].filter(Boolean).join(' ');
    this.root.setAttribute('aria-busy', String(Boolean(view.busy)));

    for (const [square, cell] of this.cells) {
      const piece = view.game.get(square);
      const move = view.legal.get(square);
      const capture = Boolean(move && (move.captured || piece));
      const last = Boolean(view.lastMove && (square === view.lastMove.from || square === view.lastMove.to));
      const hint = Boolean(view.hint && (square === view.hint.from || square === view.hint.to));
      const flags = {
        selected: square === view.selected,
        legal: Boolean(move),
        capture,
        'last-move': last,
        check: square === view.checkSquare,
        hint,
      };
      for (const [name, on] of Object.entries(flags)) cell.classList.toggle(name, on);

      const glyph = cell.firstChild;
      const text = piece ? GLYPHS[piece.type] + TEXT_STYLE : '';
      if (glyph.textContent !== text) glyph.textContent = text;
      glyph.className = 'piece' + (piece ? (piece.color === 'w' ? ' white' : ' black') : '');

      // Подпись для экранного диктора не зависит от визуальной подсветки.
      let label = square + ': ' + (piece ? `${colorName(piece.color)}, ${pieceNames[piece.type]}` : 'пусто');
      if (flags.selected) label += ', выбрана';
      if (move) label += capture ? ', можно взять' : ', можно пойти';
      if (last) label += ', последний ход';
      if (flags.check) label += ', шах';
      if (hint) label += ', подсказка';
      cell.setAttribute('aria-label', label);
      cell.setAttribute('aria-selected', String(flags.selected));
      cell.tabIndex = square === this.focusSquare ? 0 : -1;
    }
    this.drawArrows(view.arrows);
    if (hadFocus && !this.root.contains(document.activeElement)) this.focus(this.focusSquare, true);
  }
}
