import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import jwt from 'jsonwebtoken';
import { startTestServer, mongoAvailable, client } from './helpers.js';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { existsSync } from 'node:fs';
import { Chess } from 'chess.js';
import { PUZZLES_FILE } from '../src/puzzles.js';

let server;
let request;
const skip = (await mongoAvailable()) ? false : 'MongoDB недоступна — запустите её, чтобы проверить API';
const password = 'Secret-pass-123';

before(async () => {
  if (skip) return;
  server = await startTestServer('blindchess_test_api');
  request = client(server.url);
});

after(async () => {
  if (server) await server.stop();
});

async function register(username, email) {
  const response = await request('/api/auth/register', { method: 'POST', body: { username, email, password } });
  assert.equal(response.status, 201, JSON.stringify(response.body));
  return response.body;
}

test('Статические файлы и закрытые исходники', { skip }, async () => {
  const page = await request('/');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /html/);
  assert.match(page.headers.get('content-security-policy'), /script-src 'self'/);
  assert.match((await request('/vendor/chess.js')).headers.get('content-type'), /javascript/);
  assert.equal((await request('/socket.io/socket.io.esm.min.js')).status, 200);
  assert.equal((await request('/engine/stockfish-18-lite-single.wasm')).headers.get('content-type'), 'application/wasm');
  for (const path of ['/src/server.js', '/.env', '/package.json', '/scripts/seed.js', '/node_modules/chess.js/package.json']) {
    assert.equal((await request(path)).status, 404, path);
  }
  assert.equal((await request('/api/unknown')).status, 404);
  assert.deepEqual((await request('/api/health')).body, { ok: true }, 'по этому адресу браузер узнаёт, что сервер запущен');
  // Пути к файлам относительные — иначе демо-версия в подпапке GitHub Pages не загрузится.
  assert.ok(!/(src|href)="\/(?!\/)/.test(page.body), 'в index.html нет путей от корня сайта');
  assert.equal((await request('/socket.io/socket.io.esm.min.js')).status, 200);
});

test('Регистрация: проверка данных и уникальность', { skip }, async () => {
  const bad = [
    { username: 'ab', email: 'a@example.com', password },
    { username: 'name with spaces', email: 'a@example.com', password },
    { username: 'Valid', email: 'not-an-email', password },
    { username: 'Valid', email: 'a@example.com', password: 'short1' },
    { username: 'Valid', email: 'a@example.com', password: 'onlyletters' },
  ];
  for (const body of bad) assert.equal((await request('/api/auth/register', { method: 'POST', body })).status, 400, JSON.stringify(body));
  assert.equal((await request('/api/auth/register', { method: 'POST', body: '{bad json' })).status, 400);

  const { token, user } = await register('Анна_1', ' ANNA@Example.COM ');
  assert.equal(user.email, 'anna@example.com');
  assert.equal(user.username, 'Анна_1');
  assert.equal(user.rating, 1200);
  assert.ok(!('passwordHash' in user));
  assert.equal(jwt.verify(token, 'test-secret').sub, user.id);

  const stored = await User.findById(user.id).select('+passwordHash');
  assert.match(stored.passwordHash, /^\$2[aby]\$/);
  assert.ok(!stored.passwordHash.includes(password));

  const sameEmail = await request('/api/auth/register', { method: 'POST', body: { username: 'Other', email: 'anna@example.com', password } });
  assert.equal(sameEmail.status, 409);
  const sameName = await request('/api/auth/register', { method: 'POST', body: { username: 'анна_1', email: 'other@example.com', password } });
  assert.equal(sameName.status, 409);
});

test('Вход по почте или имени и проверка JWT', { skip }, async () => {
  const { user } = await register('Boris', 'boris@example.com');
  assert.equal((await request('/api/auth/login', { method: 'POST', body: { login: 'boris@example.com', password: 'wrong-pass-1' } })).status, 401);
  assert.equal((await request('/api/auth/login', { method: 'POST', body: { login: 'nobody@example.com', password } })).status, 401);
  const byEmail = await request('/api/auth/login', { method: 'POST', body: { login: 'BORIS@example.com', password } });
  assert.equal(byEmail.status, 200);
  const byName = await request('/api/auth/login', { method: 'POST', body: { login: 'boris', password } });
  assert.equal(byName.status, 200);
  assert.equal(byName.body.user.id, user.id);

  const me = await request('/api/auth/me', { token: byName.body.token });
  assert.equal(me.status, 200);
  assert.equal(me.body.user.username, 'Boris');

  assert.equal((await request('/api/auth/me')).status, 401);
  assert.equal((await request('/api/auth/me', { token: byName.body.token + 'x' })).status, 401);
  const foreign = jwt.sign({ sub: user.id }, 'another-secret');
  assert.equal((await request('/api/auth/me', { token: foreign })).status, 401);
  const expired = jwt.sign({ sub: user.id, exp: Math.floor(Date.now() / 1000) - 10 }, 'test-secret');
  assert.equal((await request('/api/auth/me', { token: expired })).status, 401);
  const part = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const unsigned = `${part({ alg: 'none', typ: 'JWT' })}.${part({ sub: user.id })}.`;
  assert.equal((await request('/api/auth/me', { token: unsigned })).status, 401);
});

test('Настройки, прогресс и партии принадлежат своему владельцу', { skip }, async () => {
  const owner = await register('Owner', 'owner@example.com');
  const stranger = await register('Stranger', 'stranger@example.com');

  const settings = await request('/api/settings', { method: 'PUT', token: owner.token, body: { settings: { textScale: 1.5, highContrast: true, theme: 'bad', extra: 1 } } });
  assert.equal(settings.status, 200);
  assert.equal(settings.body.settings.textScale, 1.5);
  assert.equal(settings.body.settings.theme, 'wood');
  assert.ok(!('extra' in settings.body.settings));
  assert.equal((await request('/api/auth/me', { token: owner.token })).body.user.settings.highContrast, true);
  assert.equal((await request('/api/settings', { method: 'PUT', body: { settings: {} } })).status, 401);

  assert.equal((await request('/api/progress', { method: 'POST', token: owner.token, body: { puzzleId: 'mate-99' } })).status, 400);
  await request('/api/progress', { method: 'POST', token: owner.token, body: { puzzleId: 'mate-1' } });
  const progress = await request('/api/progress', { method: 'POST', token: owner.token, body: { puzzleId: 'mate-1' } });
  assert.deepEqual(progress.body.solvedPuzzles, ['mate-1']);

  assert.equal((await request('/api/games', { method: 'POST', body: { title: 'X', pgn: '1. e4 e5' } })).status, 401);
  assert.equal((await request('/api/games', { method: 'POST', token: owner.token, body: { title: 'X', pgn: 'INVALID' } })).status, 400);
  assert.equal((await request('/api/games', { method: 'POST', token: owner.token, body: { title: '', pgn: '1. e4 e5' } })).status, 400);
  const saved = await request('/api/games', { method: 'POST', token: owner.token, body: { title: 'Первая партия', pgn: '1. e4 e5 2. Nf3 Nc6' } });
  assert.equal(saved.status, 201);
  assert.equal((await request('/api/games', { token: owner.token })).body.games.length, 1);
  assert.equal((await request('/api/games', { token: stranger.token })).body.games.length, 0);
  assert.equal((await request('/api/games/' + saved.body.game.id, { method: 'DELETE', token: stranger.token })).status, 404);
  assert.equal((await request('/api/games/not-an-id', { method: 'DELETE', token: owner.token })).status, 404);
  assert.equal((await request('/api/games/' + saved.body.game.id, { method: 'DELETE', token: owner.token })).status, 200);
  assert.equal((await request('/api/games', { token: owner.token })).body.games.length, 0);

  assert.deepEqual((await request('/api/online-games', { token: owner.token })).body.games, []);
  const leaderboard = await request('/api/leaderboard');
  assert.equal(leaderboard.status, 200);
  assert.ok(leaderboard.body.players.length >= 2);
  assert.ok(leaderboard.body.players.every(entry => !('email' in entry)));
});

test('Ограничение попыток входа', { skip }, async () => {
  const { app } = createApp({ jwtSecret: 'test-secret', authRateLimit: 3 });
  const limited = createServer(app).listen(0, '127.0.0.1');
  await once(limited, 'listening');
  const limitedRequest = client('http://127.0.0.1:' + limited.address().port);
  try {
    for (let i = 0; i < 3; i++) {
      assert.equal((await limitedRequest('/api/auth/login', { method: 'POST', body: { login: 'x@example.com', password } })).status, 401);
    }
    const blocked = await limitedRequest('/api/auth/login', { method: 'POST', body: { login: 'x@example.com', password } });
    assert.equal(blocked.status, 429);
    assert.match(blocked.body.error, /Слишком много попыток/);
  } finally {
    await new Promise(done => limited.close(done));
  }
});

test('База задач Lichess: темы, случайная задача, фильтры и прогресс', { skip: skip || (!existsSync(PUZZLES_FILE) && 'нет data/puzzles.json') }, async () => {
  const meta = await request('/api/puzzles/meta');
  assert.equal(meta.status, 200);
  assert.ok(meta.body.total > 100, 'задачи загружены в MongoDB при старте');
  const mateTheme = meta.body.themes.find(theme => theme.id === 'mateIn1');
  assert.ok(mateTheme && mateTheme.name === 'Мат в 1 ход');

  const random = await request('/api/puzzles/random?theme=mateIn1&level=easy');
  assert.equal(random.status, 200);
  const { puzzle } = random.body;
  assert.ok(puzzle.themes.includes('mateIn1'));
  assert.ok(puzzle.rating < 1200);
  // Решение задачи действительно приводит к мату.
  const chess = new Chess(puzzle.fen);
  for (const uci of puzzle.moves) chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  assert.ok(chess.isCheckmate());

  assert.equal((await request('/api/puzzles/random?theme=unknown')).status, 400);
  assert.equal((await request('/api/puzzles/random?level=impossible')).status, 400);
  assert.equal((await request('/api/puzzles/' + puzzle.id)).body.puzzle.fen, puzzle.fen);
  assert.equal((await request('/api/puzzles/nope!')).status, 404);

  const solver = await register('Solver', 'solver@example.com');
  const saved = await request('/api/progress', { method: 'POST', token: solver.token, body: { puzzleId: puzzle.id } });
  assert.deepEqual(saved.body.solvedPuzzles, [puzzle.id]);
  // Решённая задача не попадается снова, пока есть другие.
  const next = await request('/api/puzzles/random?theme=mateIn1&level=easy', { token: solver.token });
  assert.notEqual(next.body.puzzle.id, puzzle.id);
});
