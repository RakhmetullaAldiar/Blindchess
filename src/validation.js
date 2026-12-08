import { HttpError } from './errors.js';

const USERNAME = /^[\p{L}\p{N}_-]{3,24}$/u;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const text = value => (typeof value === 'string' ? value.trim() : '');

export function validatePassword(password) {
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
    throw new HttpError(400, 'Пароль должен содержать от 8 до 128 символов.');
  }
  if (!/\p{L}/u.test(password) || !/\p{N}/u.test(password)) {
    throw new HttpError(400, 'Пароль должен содержать хотя бы одну букву и одну цифру.');
  }
  return password;
}

export function validateRegistration(body) {
  const username = text(body.username);
  const email = text(body.email).toLowerCase();
  if (!USERNAME.test(username)) {
    throw new HttpError(400, 'Имя игрока: от 3 до 24 символов — буквы, цифры, «_» или «-».');
  }
  if (email.length > 254 || !EMAIL.test(email)) throw new HttpError(400, 'Введите корректную почту.');
  return { username, email, password: validatePassword(body.password) };
}

export function validateLogin(body) {
  const login = text(body.login ?? body.email).toLowerCase();
  const password = typeof body.password === 'string' ? body.password : '';
  if (!login || login.length > 254) throw new HttpError(400, 'Введите почту или имя игрока.');
  if (!password || password.length > 128) throw new HttpError(400, 'Введите пароль.');
  return { login, password };
}
