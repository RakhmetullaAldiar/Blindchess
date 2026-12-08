import { randomUUID } from 'node:crypto';
import { Chess } from 'chess.js';
import { User } from '../models/User.js';
import { OnlineGame } from '../models/OnlineGame.js';
import { eloDelta } from './rating.js';

const SQUARE = /^[a-h][1-8]$/;
const PROMOTIONS = ['q', 'r', 'b', 'n'];
const INVITE_MS = 60_000;

// Ошибка, текст которой можно показать игроку.
function fail(message) {
  throw Object.assign(new Error(message), { expose: true });
}

const room = gameId => 'game:' + gameId;
const userRoom = userId => 'user:' + userId;
const other = color => (color === 'w' ? 'b' : 'w');

export function gameOutcome(chess) {
  if (chess.isCheckmate()) return { result: chess.turn() === 'w' ? '0-1' : '1-0', reason: 'checkmate' };
  if (chess.isStalemate()) return { result: '1/2-1/2', reason: 'stalemate' };
  if (chess.isInsufficientMaterial()) return { result: '1/2-1/2', reason: 'insufficient' };
  if (chess.isThreefoldRepetition()) return { result: '1/2-1/2', reason: 'repetition' };
  if (chess.isDrawByFiftyMoves()) return { result: '1/2-1/2', reason: 'fifty-moves' };
  return null;
}

/**
 * Онлайн-игра между людьми. Сервер — единственный источник правды:
 * он проверяет каждый ход через chess.js, хранит партии в MongoDB
 * и рассылает состояние игрокам через комнаты Socket.io.
 */
export class GameManager {
  constructor(io, { abandonMs = 60_000 } = {}) {
    this.io = io;
    this.abandonMs = abandonMs;
    this.players = new Map();  // userId -> { id, username, rating, sockets:Set }
    this.queue = [];           // userId игроков в поиске соперника
    this.invites = new Map();  // inviteId -> приглашение
    this.games = new Map();    // gameId -> активная партия в памяти
    this.userGame = new Map(); // userId -> gameId (или 'pending', пока партия создаётся)
  }

  // ---------- Подключения ----------

  handleConnection(socket) {
    const { id, username, rating } = socket.data.user;
    socket.join(userRoom(id));
    let player = this.players.get(id);
    const cameOnline = !player;
    if (!player) {
      player = { id, username, rating, sockets: new Set() };
      this.players.set(id, player);
    }
    player.sockets.add(socket.id);

    const live = this.games.get(this.userGame.get(id));
    if (live) {
      socket.join(room(live.id));
      if (cameOnline) this.setPresence(live, id, true);
    }
    socket.emit('session', {
      user: { id, username: player.username, rating: player.rating },
      game: live ? this.state(live) : null,
      searching: this.queue.includes(id),
      invites: [...this.invites.values()].filter(i => i.from.id === id || i.to.id === id).map(publicInvite),
      lobby: this.lobby(),
    });
    if (cameOnline) this.broadcastLobby();

    const on = (event, handler) => socket.on(event, async (payload, ack) => {
      if (typeof payload === 'function') { ack = payload; payload = {}; }
      const reply = typeof ack === 'function' ? ack : () => {};
      const data = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
      try {
        reply({ ok: true, ...(await handler(data)) });
      } catch (error) {
        if (!error.expose) console.error(error);
        reply({ ok: false, error: error.expose ? error.message : 'Ошибка сервера. Попробуйте снова.' });
      }
    });

    on('lobby', () => ({ lobby: this.lobby() }));
    on('queue:join', () => this.joinQueue(id));
    on('queue:leave', () => this.leaveQueue(id));
    on('invite:send', data => this.sendInvite(id, data));
    on('invite:cancel', data => this.cancelInvite(id, data));
    on('invite:respond', data => this.respondInvite(id, data));
    on('game:sync', () => {
      const current = this.games.get(this.userGame.get(id));
      return { game: current ? this.state(current) : null };
    });
    on('game:move', data => this.move(id, data));
    on('game:resign', data => this.resign(id, data));
    on('game:draw', data => this.draw(id, data));

    socket.on('disconnect', () => this.handleDisconnect(socket, id));
  }

  handleDisconnect(socket, userId) {
    const player = this.players.get(userId);
    if (!player) return;
    player.sockets.delete(socket.id);
    if (player.sockets.size) return; // открыта другая вкладка
    this.players.delete(userId);
    this.queue = this.queue.filter(id => id !== userId);
    for (const invite of [...this.invites.values()]) {
      if (invite.from.id === userId || invite.to.id === userId) this.closeInvite(invite, 'cancelled');
    }
    const live = this.games.get(this.userGame.get(userId));
    if (live) this.setPresence(live, userId, false);
    this.broadcastLobby();
  }

  isOnline(userId) {
    return this.players.has(userId);
  }

  lobby() {
    const players = [...this.players.values()].map(player => ({
      id: player.id,
      username: player.username,
      rating: player.rating,
      status: this.userGame.has(player.id) ? 'playing' : this.queue.includes(player.id) ? 'searching' : 'idle',
    }));
    players.sort((a, b) => a.username.localeCompare(b.username, 'ru'));
    return { players, searching: this.queue.length };
  }

  broadcastLobby() {
    this.io.emit('lobby', this.lobby());
  }

  ensureIdle(userId) {
    if (this.userGame.has(userId)) fail('Сначала завершите текущую партию.');
  }

  // ---------- Быстрая игра ----------

  async joinQueue(userId) {
    this.ensureIdle(userId);
    if (!this.queue.includes(userId)) this.queue.push(userId);
    if (this.queue.length >= 2) {
      const [a, b] = this.queue.splice(0, 2);
      const [white, black] = Math.random() < 0.5 ? [a, b] : [b, a];
      await this.startGame(white, black);
      return { searching: false };
    }
    this.broadcastLobby();
    return { searching: true };
  }

  leaveQueue(userId) {
    this.queue = this.queue.filter(id => id !== userId);
    this.broadcastLobby();
    return { searching: false };
  }

  // ---------- Приглашения ----------

  sendInvite(fromId, { to, color }) {
    if (typeof to !== 'string' || !to) fail('Выберите игрока.');
    if (to === fromId) fail('Нельзя пригласить самого себя.');
    this.ensureIdle(fromId);
    const target = this.players.get(to);
    if (!target) fail('Игрок уже не в сети.');
    if (this.userGame.has(to)) fail('Игрок сейчас играет другую партию.');
    const from = this.players.get(fromId);
    // У игрока может быть только одно исходящее приглашение.
    for (const existing of [...this.invites.values()]) {
      if (existing.from.id === fromId) this.closeInvite(existing, 'cancelled');
    }
    const invite = {
      id: randomUUID(),
      from: { id: from.id, username: from.username, rating: from.rating },
      to: { id: target.id, username: target.username, rating: target.rating },
      color: ['w', 'b'].includes(color) ? color : 'random',
      expiresAt: Date.now() + INVITE_MS,
    };
    invite.timer = setTimeout(() => this.closeInvite(invite, 'expired'), INVITE_MS);
    this.invites.set(invite.id, invite);
    this.io.to(userRoom(to)).emit('invite:received', publicInvite(invite));
    return { invite: publicInvite(invite) };
  }

  cancelInvite(userId, { id }) {
    const invite = this.invites.get(id);
    if (!invite || invite.from.id !== userId) fail('Приглашение не найдено.');
    this.closeInvite(invite, 'cancelled');
    return {};
  }

  async respondInvite(userId, { id, accept }) {
    const invite = this.invites.get(id);
    if (!invite || invite.to.id !== userId) fail('Приглашение уже недействительно.');
    if (!accept) {
      this.closeInvite(invite, 'declined');
      return {};
    }
    if (!this.isOnline(invite.from.id) || this.userGame.has(invite.from.id)) {
      this.closeInvite(invite, 'cancelled');
      fail('Игрок уже недоступен.');
    }
    this.ensureIdle(userId);
    const inviterWhite = invite.color === 'w' || (invite.color === 'random' && Math.random() < 0.5);
    this.closeInvite(invite, 'accepted');
    await this.startGame(inviterWhite ? invite.from.id : userId, inviterWhite ? userId : invite.from.id);
    return {};
  }

  closeInvite(invite, reason) {
    if (!this.invites.delete(invite.id)) return;
    clearTimeout(invite.timer);
    this.io.to(userRoom(invite.from.id)).to(userRoom(invite.to.id)).emit('invite:closed', { ...publicInvite(invite), reason });
  }

  // ---------- Партия ----------

  async startGame(whiteId, blackId) {
    if (this.userGame.has(whiteId) || this.userGame.has(blackId)) fail('Один из игроков уже играет.');
    this.userGame.set(whiteId, 'pending');
    this.userGame.set(blackId, 'pending');
    this.queue = this.queue.filter(id => id !== whiteId && id !== blackId);
    for (const invite of [...this.invites.values()]) {
      if ([invite.from.id, invite.to.id].some(id => id === whiteId || id === blackId)) this.closeInvite(invite, 'cancelled');
    }
    try {
      const users = await User.find({ _id: { $in: [whiteId, blackId] } }, 'username rating');
      const white = users.find(user => user.id === whiteId);
      const black = users.find(user => user.id === blackId);
      if (!white || !black) fail('Игрок не найден.');
      const chess = new Chess();
      const date = new Date().toISOString().slice(0, 10).replaceAll('-', '.');
      for (const [key, value] of [['Event', 'Blindchess online'], ['Site', 'Blindchess'], ['Date', date],
        ['White', white.username], ['Black', black.username], ['WhiteElo', String(white.rating)], ['BlackElo', String(black.rating)]]) {
        chess.setHeader(key, value);
      }
      const doc = await OnlineGame.create({
        white: { user: white._id, username: white.username, rating: white.rating },
        black: { user: black._id, username: black.username, rating: black.rating },
        pgn: chess.pgn(),
        fen: chess.fen(),
      });
      const live = this.register(doc, chess);
      for (const player of [live.white, live.black]) {
        if (!this.isOnline(player.id)) this.setPresence(live, player.id, false, false);
      }
      this.emitState(live, 'start');
      this.broadcastLobby();
      return live;
    } catch (error) {
      for (const id of [whiteId, blackId]) if (this.userGame.get(id) === 'pending') this.userGame.delete(id);
      this.broadcastLobby();
      throw error;
    }
  }

  register(doc, chess) {
    const player = side => ({ id: String(side.user), username: side.username, rating: side.rating });
    const live = {
      id: doc.id,
      white: player(doc.white),
      black: player(doc.black),
      chess,
      status: 'active',
      result: null,
      reason: null,
      drawOffer: null,
      drawDeclinedAt: { w: -1, b: -1 },
      timers: { w: null, b: null },
      deadline: { w: null, b: null },
      ratingChange: null,
      lock: Promise.resolve(),
    };
    this.games.set(live.id, live);
    this.userGame.set(live.white.id, live.id);
    this.userGame.set(live.black.id, live.id);
    for (const side of [live.white, live.black]) this.io.in(userRoom(side.id)).socketsJoin(room(live.id));
    return live;
  }

  // После перезапуска сервера незавершённые партии загружаются из MongoDB.
  async restoreActiveGames() {
    const docs = await OnlineGame.find({ status: 'active' });
    for (const doc of docs) {
      const chess = new Chess();
      try {
        if (doc.pgn) chess.loadPgn(doc.pgn);
      } catch {
        await OnlineGame.updateOne({ _id: doc._id }, { status: 'aborted', reason: 'aborted', endedAt: new Date() });
        continue;
      }
      const live = this.register(doc, chess);
      for (const side of [live.white, live.black]) {
        if (!this.isOnline(side.id)) this.setPresence(live, side.id, false, false);
      }
    }
    return docs.length;
  }

  // Все действия с одной партией выполняются по очереди, чтобы ходы не пересекались.
  serialize(live, task) {
    const run = live.lock.then(task, task);
    live.lock = run.catch(() => {});
    return run;
  }

  colorOf(live, userId) {
    if (live.white.id === userId) return 'w';
    if (live.black.id === userId) return 'b';
    return fail('Вы не участвуете в этой партии.');
  }

  activeGameOf(userId, gameId) {
    const live = this.games.get(this.userGame.get(userId));
    if (!live || (gameId && live.id !== gameId) || live.status !== 'active') fail('Активная партия не найдена.');
    return live;
  }

  move(userId, { gameId, from, to, promotion }) {
    const live = this.activeGameOf(userId, gameId);
    return this.serialize(live, async () => {
      if (live.status !== 'active') fail('Партия уже завершена.');
      const color = this.colorOf(live, userId);
      if (live.chess.turn() !== color) fail('Сейчас ход соперника.');
      if (!SQUARE.test(from) || !SQUARE.test(to)) fail('Некорректный ход.');
      if (promotion !== undefined && promotion !== null && !PROMOTIONS.includes(promotion)) fail('Некорректное превращение.');
      let move;
      try {
        move = live.chess.move({ from, to, promotion: promotion || 'q' });
      } catch {
        fail('Недопустимый ход.');
      }
      live.drawOffer = null;
      const outcome = gameOutcome(live.chess);
      if (outcome) {
        await this.finish(live, outcome.result, outcome.reason);
      } else {
        try {
          await OnlineGame.updateOne({ _id: live.id }, { pgn: live.chess.pgn(), fen: live.chess.fen() });
        } catch (error) {
          live.chess.undo();
          throw error;
        }
        this.emitState(live, 'move');
      }
      return { san: move.san };
    });
  }

  resign(userId, { gameId }) {
    const live = this.activeGameOf(userId, gameId);
    return this.serialize(live, async () => {
      const color = this.colorOf(live, userId);
      await this.finish(live, color === 'w' ? '0-1' : '1-0', 'resign');
      return {};
    });
  }

  draw(userId, { gameId, action }) {
    const live = this.activeGameOf(userId, gameId);
    return this.serialize(live, async () => {
      if (live.status !== 'active') fail('Партия уже завершена.');
      const color = this.colorOf(live, userId);
      const opponent = other(color);
      const ply = live.chess.history().length;
      if (action === 'offer') {
        if (live.drawOffer === opponent) {
          await this.finish(live, '1/2-1/2', 'agreement');
        } else if (live.drawOffer !== color) {
          if (live.drawDeclinedAt[color] === ply) fail('Соперник уже отклонил ничью. Предложите снова после следующего хода.');
          live.drawOffer = color;
          this.emitState(live, 'draw-offer');
        }
      } else if (action === 'accept') {
        if (live.drawOffer !== opponent) fail('Соперник не предлагал ничью.');
        await this.finish(live, '1/2-1/2', 'agreement');
      } else if (action === 'decline') {
        if (live.drawOffer !== opponent) fail('Соперник не предлагал ничью.');
        live.drawOffer = null;
        live.drawDeclinedAt[opponent] = ply;
        this.emitState(live, 'draw-declined', { declinedBy: color });
      } else {
        fail('Неизвестное действие.');
      }
      return {};
    });
  }

  // ---------- Отключения ----------

  setPresence(live, userId, online, notify = true) {
    const color = this.colorOf(live, userId);
    clearTimeout(live.timers[color]);
    live.timers[color] = null;
    live.deadline[color] = null;
    if (!online && live.status === 'active') {
      live.deadline[color] = Date.now() + this.abandonMs;
      live.timers[color] = setTimeout(() => {
        this.abandon(live, color).catch(error => console.error(error));
      }, this.abandonMs);
    }
    if (notify) this.emitState(live, 'presence');
  }

  abandon(live, color) {
    return this.serialize(live, async () => {
      if (live.status !== 'active') return;
      const opponent = color === 'w' ? live.black : live.white;
      // Если соперник на месте — он побеждает. Если оба ушли — партия прерывается без рейтинга.
      if (this.isOnline(opponent.id)) await this.finish(live, color === 'w' ? '0-1' : '1-0', 'abandon');
      else await this.abort(live);
    });
  }

  clearTimers(live) {
    for (const color of ['w', 'b']) {
      clearTimeout(live.timers[color]);
      live.timers[color] = null;
      live.deadline[color] = null;
    }
  }

  async finish(live, result, reason) {
    if (live.status !== 'active') return;
    live.status = 'finished';
    live.result = result;
    live.reason = reason;
    live.drawOffer = null;
    this.clearTimers(live);
    live.chess.setHeader('Result', result);
    const score = result === '1-0' ? 1 : result === '0-1' ? 0 : 0.5;
    try {
      const [white, black] = await Promise.all([User.findById(live.white.id, 'rating'), User.findById(live.black.id, 'rating')]);
      const delta = eloDelta(white?.rating ?? live.white.rating, black?.rating ?? live.black.rating, score);
      live.ratingChange = { white: delta, black: -delta };
      const statKey = value => (value === 1 ? 'stats.wins' : value === 0 ? 'stats.losses' : 'stats.draws');
      await Promise.all([
        User.updateOne({ _id: live.white.id }, { $inc: { rating: delta, [statKey(score)]: 1 } }),
        User.updateOne({ _id: live.black.id }, { $inc: { rating: -delta, [statKey(1 - score)]: 1 } }),
        OnlineGame.updateOne({ _id: live.id }, {
          status: 'finished', result, reason, pgn: live.chess.pgn(), fen: live.chess.fen(),
          ratingChange: live.ratingChange, endedAt: new Date(),
        }),
      ]);
      for (const [side, change] of [[live.white, delta], [live.black, -delta]]) {
        const player = this.players.get(side.id);
        if (player && white && black) player.rating = (side === live.white ? white.rating : black.rating) + change;
      }
    } catch (error) {
      console.error('Не удалось сохранить результат партии', error);
    }
    this.emitState(live, 'end');
    this.cleanup(live);
  }

  async abort(live) {
    if (live.status !== 'active') return;
    live.status = 'aborted';
    live.reason = 'aborted';
    this.clearTimers(live);
    try {
      await OnlineGame.updateOne({ _id: live.id }, { status: 'aborted', reason: 'aborted', pgn: live.chess.pgn(), fen: live.chess.fen(), endedAt: new Date() });
    } catch (error) {
      console.error('Не удалось сохранить прерванную партию', error);
    }
    this.emitState(live, 'end');
    this.cleanup(live);
  }

  cleanup(live) {
    this.games.delete(live.id);
    for (const side of [live.white, live.black]) {
      if (this.userGame.get(side.id) === live.id) this.userGame.delete(side.id);
    }
    this.io.in(room(live.id)).socketsLeave(room(live.id));
    this.broadcastLobby();
  }

  state(live) {
    return {
      id: live.id,
      white: { ...live.white },
      black: { ...live.black },
      pgn: live.chess.pgn(),
      fen: live.chess.fen(),
      status: live.status,
      result: live.result,
      reason: live.reason,
      drawOffer: live.drawOffer,
      online: { w: this.isOnline(live.white.id), b: this.isOnline(live.black.id) },
      deadline: { ...live.deadline },
      ratingChange: live.ratingChange,
      serverTime: Date.now(),
    };
  }

  emitState(live, event, extra = {}) {
    this.io.to(room(live.id)).emit('game:state', { ...this.state(live), event, ...extra });
  }

  // Остановка таймеров при выключении сервера (партии останутся в MongoDB как активные).
  close() {
    for (const live of this.games.values()) this.clearTimers(live);
    for (const invite of this.invites.values()) clearTimeout(invite.timer);
  }
}

function publicInvite(invite) {
  return { id: invite.id, from: invite.from, to: invite.to, color: invite.color, expiresAt: invite.expiresAt };
}
