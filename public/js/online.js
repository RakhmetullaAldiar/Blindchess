// Клиент Socket.io. Библиотеку раздаёт сам сервер (/socket.io/), поэтому она загружается
// только при подключении: в демо-версии без сервера (GitHub Pages) сайт работает и без неё.
const FORWARDED = ['session', 'lobby', 'game:state', 'invite:received', 'invite:closed'];

/**
 * Обёртка над сокетом. События сервера пересылаются как события DOM,
 * а запросы возвращают Promise (подтверждение сервера — acknowledgement).
 */
export class OnlineClient extends EventTarget {
  constructor() {
    super();
    this.socket = null;
    this.attempt = 0;
  }

  get connected() {
    return Boolean(this.socket?.connected);
  }

  fire(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }

  async connect(token) {
    this.disconnect();
    const attempt = this.attempt;
    let io;
    try {
      ({ io } = await import('../socket.io/socket.io.esm.min.js'));
    } catch {
      this.fire('status', { connected: false, error: 'unavailable' });
      return;
    }
    if (attempt !== this.attempt) return; // пока библиотека грузилась, пользователь вышел или сменил аккаунт
    const socket = io({ auth: { token }, reconnectionDelayMax: 5000 });
    this.socket = socket;
    for (const name of FORWARDED) socket.on(name, data => this.fire(name, data));
    socket.on('connect', () => this.fire('status', { connected: true }));
    socket.on('disconnect', reason => this.fire('status', { connected: false, reason }));
    socket.on('connect_error', error => this.fire('status', { connected: false, error: error.message }));
  }

  disconnect() {
    this.attempt++;
    if (!this.socket) return;
    this.socket.removeAllListeners();
    this.socket.disconnect();
    this.socket = null;
  }

  async request(event, payload = {}) {
    if (!this.socket?.connected) throw new Error('Нет соединения с сервером. Подождите переподключения.');
    let reply;
    try {
      reply = await this.socket.timeout(8000).emitWithAck(event, payload);
    } catch {
      throw new Error('Сервер не ответил. Попробуйте ещё раз.');
    }
    if (!reply?.ok) throw new Error(reply?.error || 'Не удалось выполнить действие.');
    return reply;
  }
}
