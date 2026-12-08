import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { User } from './models/User.js';
import { HttpError } from './errors.js';

const BCRYPT_ROUNDS = 11;
// Хеш-заглушка: при входе с несуществующей почтой тоже выполняем bcrypt,
// чтобы по времени ответа нельзя было понять, есть ли такой аккаунт.
const DUMMY_HASH = bcrypt.hashSync('blindchess-timing-dummy', BCRYPT_ROUNDS);

export const hashPassword = password => bcrypt.hash(password, BCRYPT_ROUNDS);

export async function checkPassword(password, hash) {
  const matches = await bcrypt.compare(password, hash || DUMMY_HASH);
  return Boolean(hash) && matches;
}

// JWT: токен подписывается секретом сервера и передаётся клиентом
// в заголовке Authorization: Bearer <token> и при подключении Socket.io.
export function createAuth({ jwtSecret, jwtExpiresIn = '7d' }) {
  function sign(user) {
    return jwt.sign({ sub: String(user._id), username: user.username }, jwtSecret, {
      algorithm: 'HS256',
      expiresIn: jwtExpiresIn,
    });
  }

  async function userFromToken(token) {
    if (typeof token !== 'string' || !token) throw new HttpError(401, 'Сначала войдите в аккаунт.');
    let payload;
    try {
      payload = jwt.verify(token, jwtSecret, { algorithms: ['HS256'] });
    } catch {
      throw new HttpError(401, 'Сеанс истёк. Войдите снова.');
    }
    if (!mongoose.isValidObjectId(payload.sub)) throw new HttpError(401, 'Сеанс недействителен. Войдите снова.');
    const user = await User.findById(payload.sub);
    if (!user) throw new HttpError(401, 'Аккаунт не найден. Войдите снова.');
    return user;
  }

  function tokenFromRequest(req) {
    const match = /^Bearer\s+(\S+)$/i.exec(req.get('authorization') || '');
    return match ? match[1] : '';
  }

  async function requireAuth(req, res, next) {
    req.user = await userFromToken(tokenFromRequest(req));
    next();
  }

  // Для маршрутов, доступных и гостям: пользователь определяется, если токен верный.
  async function optionalAuth(req, res, next) {
    const token = tokenFromRequest(req);
    if (token) {
      try { req.user = await userFromToken(token); } catch { req.user = null; }
    }
    next();
  }

  return { sign, userFromToken, requireAuth, optionalAuth };
}
