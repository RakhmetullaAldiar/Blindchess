// Связь со Stockfish по протоколу UCI. Движок работает в Web Worker, отдельно от страницы.
const STOPPED = 'Работа движка остановлена.';

export class Engine {
  constructor() {
    this.worker = null;
    this.ready = null;
    this.queue = Promise.resolve();
    this.onLine = null;
    this.rejectTask = null;
    this.rejectInit = null;
    this.closed = false;
    this.searching = false;
  }

  init() {
    if (this.closed) return Promise.reject(new Error(STOPPED));
    if (this.ready) return this.ready;
    this.ready = new Promise((resolve, reject) => {
      const worker = new Worker(new URL('../engine/stockfish-18-lite-single.js', import.meta.url));
      this.worker = worker;
      const timer = setTimeout(() => this.destroy('Stockfish не успел загрузиться. Попробуйте ещё раз.'), 45000);
      this.rejectInit = error => { clearTimeout(timer); reject(error); };
      worker.onmessage = event => {
        const line = String(event.data);
        if (line === 'uciok') { worker.postMessage('setoption name Hash value 16'); worker.postMessage('isready'); }
        if (line === 'readyok') { clearTimeout(timer); this.rejectInit = null; resolve(); }
        this.onLine?.(line);
      };
      worker.onerror = () => this.destroy('Stockfish недоступен. Попробуйте современный браузер Chrome или Firefox.');
      worker.postMessage('uci');
    });
    return this.ready;
  }

  /**
   * Поиск в позиции fen. multipv — сколько лучших вариантов искать.
   * onUpdate(lines) вызывается по мере углубления поиска (для «живого» анализа).
   * isStale() — если вернёт true, поиск прерывается (позиция уже сменилась).
   * Результат: { best, cp, mate, pv, depth, lines } — оценки с точки зрения стороны, которая ходит.
   */
  search(fen, { depth = 12, skill = 20, multipv = 1, movetime = 1800, onUpdate, isStale } = {}) {
    const run = async () => {
      if (isStale?.()) return { best: '', cp: 0, mate: null, pv: [], depth: 0, lines: [], stale: true };
      await this.init();
      if (this.closed) throw new Error(STOPPED);
      return new Promise((resolve, reject) => {
        const lines = [];
        let lastUpdate = 0;
        const finish = () => { clearTimeout(timer); this.onLine = null; this.rejectTask = null; this.searching = false; };
        const timer = setTimeout(() => this.destroy('Время анализа истекло. Попробуйте снова.'), movetime + 30000);
        this.rejectTask = error => { finish(); reject(error); };
        this.onLine = line => {
          const score = line.match(/\bscore (cp|mate) (-?\d+)/);
          if (line.startsWith('info ') && score && line.includes(' pv ') && !/\b(lowerbound|upperbound)\b/.test(line)) {
            const index = Number(line.match(/\bmultipv (\d+)/)?.[1] || 1) - 1;
            const value = Number(score[2]);
            lines[index] = {
              depth: Number(line.match(/\bdepth (\d+)/)?.[1] || 0),
              mate: score[1] === 'mate' ? value : null,
              cp: score[1] === 'cp' ? value : (value > 0 ? 100000 : -100000),
              pv: line.split(' pv ')[1].trim().split(' '),
            };
            if (isStale?.()) this.worker.postMessage('stop');
            else if (onUpdate && Date.now() - lastUpdate > 250) {
              lastUpdate = Date.now();
              onUpdate(lines.filter(Boolean).map(entry => ({ ...entry })));
            }
          }
          if (line.startsWith('bestmove ')) {
            const best = line.split(' ')[1];
            finish();
            const main = lines[0] || { cp: 0, mate: null, pv: [], depth: 0 };
            resolve({ best, ...main, lines: lines.filter(Boolean) });
          }
        };
        this.searching = true;
        this.worker.postMessage('setoption name Skill Level value ' + skill);
        this.worker.postMessage('setoption name MultiPV value ' + multipv);
        this.worker.postMessage('position fen ' + fen);
        this.worker.postMessage(`go depth ${depth} movetime ${movetime}`);
      });
    };
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => {});
    return result;
  }

  evaluate(fen, depth = 12, skill = 20) {
    return this.search(fen, { depth, skill });
  }

  // Досрочно завершить текущий поиск: Stockfish сразу вернёт лучший найденный ход.
  stop() {
    if (this.searching && this.worker) this.worker.postMessage('stop');
  }

  destroy(message = STOPPED) {
    this.closed = true;
    const error = new Error(message);
    this.rejectInit?.(error);
    this.rejectTask?.(error);
    this.rejectInit = null;
    this.worker?.terminate();
    this.worker = null;
    this.searching = false;
  }
}

/**
 * «Живой» анализ: отдельный Stockfish, который считает текущую позицию
 * и сразу переключается на новую, когда пользователь листает партию.
 */
export class LiveAnalysis {
  constructor(onUpdate) {
    this.onUpdate = onUpdate;
    this.engine = null;
    this.request = 0;
  }

  start(fen, options = {}) {
    const id = ++this.request;
    if (!this.engine || this.engine.closed) this.engine = new Engine();
    this.engine.stop();
    const isStale = () => id !== this.request;
    return this.engine.search(fen, {
      depth: 18, multipv: 3, movetime: 4000, ...options, isStale,
      onUpdate: lines => { if (!isStale()) this.onUpdate(fen, lines, false); },
    }).then(result => {
      if (!isStale() && !result.stale) this.onUpdate(fen, result.lines, true);
      return result;
    }).catch(() => null);
  }

  cancel() {
    this.request++;
    this.engine?.stop();
  }

  destroy() {
    this.request++;
    this.engine?.destroy();
    this.engine = null;
  }
}
