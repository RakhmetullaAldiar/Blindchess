import { Server } from 'socket.io';
import { GameManager } from './GameManager.js';

// Socket.io работает на том же HTTP-сервере, что и Express.
// Клиент передаёт JWT при подключении: io({ auth: { token } }).
export function attachSocket(httpServer, { auth, abandonMs }) {
  const io = new Server(httpServer, { serveClient: true, maxHttpBufferSize: 64 * 1024 });

  io.use(async (socket, next) => {
    try {
      const user = await auth.userFromToken(socket.handshake.auth?.token);
      socket.data.user = { id: user.id, username: user.username, rating: user.rating };
      next();
    } catch (error) {
      const refusal = new Error(error.status === 401 ? 'unauthorized' : 'server-error');
      refusal.data = { message: error.expose ? error.message : 'Ошибка сервера.' };
      next(refusal);
    }
  });

  const manager = new GameManager(io, { abandonMs });
  io.on('connection', socket => manager.handleConnection(socket));
  return { io, manager };
}
