import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { User } from '../models/User.js';
import { HttpError } from '../errors.js';
import { hashPassword, checkPassword } from '../auth.js';
import { validateRegistration, validateLogin } from '../validation.js';

// /api/auth — регистрация, вход и текущий пользователь.
export function authRouter({ auth, authRateLimit }) {
  const router = express.Router();
  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: authRateLimit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Слишком много попыток. Попробуйте через 15 минут.' },
  });

  router.post('/register', limiter, async (req, res) => {
    const { username, email, password } = validateRegistration(req.body || {});
    const usernameKey = User.keyFor(username);
    const existing = await User.findOne({ $or: [{ email }, { usernameKey }] }, 'email');
    if (existing) {
      throw new HttpError(409, existing.email === email ? 'Эта почта уже зарегистрирована.' : 'Это имя игрока уже занято.');
    }
    let user;
    try {
      user = await User.create({ username, usernameKey, email, passwordHash: await hashPassword(password) });
    } catch (error) {
      // Повторная проверка на случай двух одновременных регистраций (уникальный индекс MongoDB).
      if (error.code === 11000) throw new HttpError(409, 'Почта или имя игрока уже заняты.');
      throw error;
    }
    res.status(201).json({ token: auth.sign(user), user: user.toPublic() });
  });

  router.post('/login', limiter, async (req, res) => {
    const { login, password } = validateLogin(req.body || {});
    const query = login.includes('@') ? { email: login } : { usernameKey: login };
    const user = await User.findOne(query).select('+passwordHash');
    if (!await checkPassword(password, user?.passwordHash)) {
      throw new HttpError(401, 'Неверная почта, имя игрока или пароль.');
    }
    res.json({ token: auth.sign(user), user: user.toPublic() });
  });

  router.get('/me', auth.requireAuth, (req, res) => {
    res.json({ user: req.user.toPublic() });
  });

  return router;
}
