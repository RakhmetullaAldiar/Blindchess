import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { io } from 'socket.io-client';
import { startTestServer, mongoAvailable, client } from './helpers.js';
import { User } from '../src/models/User.js';
import { OnlineGame } from '../src/models/OnlineGame.js';

let server;
let request;
const skip = (await mongoAvailable()) ? false : 'MongoDB недоступна — запустите её, чтобы проверить онлайн-игру';
const password = 'Secret-pass-123';
const players = {};
const sockets = new Set();

before(async () => {
  if (skip) return;
  server = await startTestServer('blindchess_test_socket', { abandonSeconds: 0.4 });
  request = client(server.url);
  for (const name of ['Alice', 'Bob', 'Carol']) {
    const response = await request('/api/auth/register', { method: 'POST', body: { username: name, email: name.toLowerCase() + '@example.com', password } });
    players[name] = response.body;
  }
});

after(async () => {
  for (const socket of sockets) socket.disconnect();
  if (server) await server.stop();
});

// Подключение с JWT и ожидание первого события session.
async function connect(name) {
  const socket = io(server.url, { auth: { token: players[name].token }, transports: ['websocket'], forceNew: true, reconnection: false });
  sockets.add(socket);
  socket.events = [];
  socket.onAny((event, data) => socket.events.push({ event, data }));
  await waitFor(socket, 'session');
  return socket;
}

function waitFor(socket, event, predicate = () => true, timeout = 3000) {
  const seen = socket.events?.find(entry => entry.event === event && predicate(entry.data) && !entry.used);
  if (seen) { seen.used = true; return Promise.resolve(seen.data); }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { socket.off(event, handler); reject(new Error('Не дождались события ' + event)); }, timeout);
    function handler(data) {
      if (!predicate(data)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      const entry = socket.events?.find(item => item.data === data);
      if (entry) entry.used = true;
      resolve(data);
    }
    socket.on(event, handler);
  });
}

const send = (socket, event, payload = {}) => socket.timeout(3000).emitWithAck(event, payload);

async function startViaQueue(a, b) {
  assert.deepEqual(await send(a, 'queue:join'), { ok: true, searching: true });
  await send(b, 'queue:join');
  const [stateA, stateB] = await Promise.all([
    waitFor(a, 'game:state', state => state.event === 'start'),
    waitFor(b, 'game:state', state => state.event === 'start'),
  ]);
  assert.equal(stateA.id, stateB.id);
  return stateA;
}

const userId = name => players[name].user.id;
const sideOf = (state, name) => (state.white.id === userId(name) ? 'w' : 'b');

test('Подключение без JWT отклоняется', { skip }, async () => {
  const socket = io(server.url, { auth: { token: 'bad-token' }, transports: ['websocket'], forceNew: true, reconnection: false });
  sockets.add(socket);
  const error = await new Promise(resolve => socket.on('connect_error', resolve));
  assert.equal(error.message, 'unauthorized');
});

test('Приглашение, ходы, мат и рейтинг', { skip }, async () => {
  const alice = await connect('Alice');
  const bob = await connect('Bob');
  const lobby = await send(alice, 'lobby');
  assert.ok(lobby.lobby.players.some(entry => entry.username === 'Bob' && entry.status === 'idle'));

  assert.equal((await send(alice, 'invite:send', { to: userId('Alice') })).ok, false);
  const sent = await send(alice, 'invite:send', { to: userId('Bob'), color: 'w' });
  assert.equal(sent.ok, true);
  const received = await waitFor(bob, 'invite:received');
  assert.equal(received.from.username, 'Alice');
  assert.equal(received.color, 'w');
  await send(bob, 'invite:respond', { id: received.id, accept: false });
  assert.equal((await waitFor(alice, 'invite:closed')).reason, 'declined');

  const again = await send(alice, 'invite:send', { to: userId('Bob'), color: 'w' });
  const invite = await waitFor(bob, 'invite:received', data => data.id === again.invite.id);
  assert.equal((await send(bob, 'invite:respond', { id: invite.id, accept: true })).ok, true);
  const start = await waitFor(alice, 'game:state', state => state.event === 'start');
  assert.equal(start.white.username, 'Alice');
  assert.equal(start.black.username, 'Bob');
  assert.equal(start.status, 'active');

  const busy = await send(alice, 'queue:join');
  assert.equal(busy.ok, false, 'во время партии нельзя искать новую');
  const wrongTurn = await send(bob, 'game:move', { gameId: start.id, from: 'e7', to: 'e5' });
  assert.deepEqual(wrongTurn, { ok: false, error: 'Сейчас ход соперника.' });
  const illegal = await send(alice, 'game:move', { gameId: start.id, from: 'e2', to: 'e5' });
  assert.deepEqual(illegal, { ok: false, error: 'Недопустимый ход.' });
  const malformed = await send(alice, 'game:move', { gameId: start.id, from: 'z9', to: '<script>' });
  assert.equal(malformed.ok, false);

  const carol = await connect('Carol');
  assert.equal((await send(carol, 'game:move', { gameId: start.id, from: 'e2', to: 'e4' })).ok, false, 'посторонний не может ходить');

  const moves = [[alice, 'e2', 'e4'], [bob, 'e7', 'e5'], [alice, 'f1', 'c4'], [bob, 'b8', 'c6'], [alice, 'd1', 'h5'], [bob, 'g8', 'f6'], [alice, 'h5', 'f7']];
  for (const [socket, from, to] of moves) {
    const reply = await send(socket, 'game:move', { gameId: start.id, from, to });
    assert.equal(reply.ok, true, `${from}-${to}: ${reply.error}`);
  }
  const end = await waitFor(bob, 'game:state', state => state.event === 'end');
  assert.equal(end.result, '1-0');
  assert.equal(end.reason, 'checkmate');
  assert.deepEqual(end.ratingChange, { white: 16, black: -16 });
  assert.match(end.pgn, /Qxf7#/);

  const stored = await OnlineGame.findById(start.id);
  assert.equal(stored.status, 'finished');
  assert.equal(stored.result, '1-0');
  assert.equal((await User.findById(userId('Alice'))).rating, 1216);
  assert.equal((await User.findById(userId('Bob'))).rating, 1184);
  const history = await request('/api/online-games', { token: players.Bob.token });
  assert.equal(history.body.games.length, 1);
  carol.disconnect();
  alice.disconnect();
  bob.disconnect();
});

test('Быстрая игра: ничья по соглашению и сдача', { skip }, async () => {
  const alice = await connect('Alice');
  const bob = await connect('Bob');
  const first = await startViaQueue(alice, bob);
  const sockets = { Alice: alice, Bob: bob };
  const whiteName = first.white.username;
  const blackName = first.black.username;

  assert.equal((await send(sockets[blackName], 'game:draw', { gameId: first.id, action: 'accept' })).ok, false);
  await send(sockets[whiteName], 'game:draw', { gameId: first.id, action: 'offer' });
  const offer = await waitFor(sockets[blackName], 'game:state', state => state.event === 'draw-offer');
  assert.equal(offer.drawOffer, 'w');
  await send(sockets[blackName], 'game:draw', { gameId: first.id, action: 'decline' });
  const declined = await waitFor(sockets[whiteName], 'game:state', state => state.event === 'draw-declined');
  assert.equal(declined.declinedBy, 'b');
  const repeat = await send(sockets[whiteName], 'game:draw', { gameId: first.id, action: 'offer' });
  assert.equal(repeat.ok, false, 'повторное предложение только после хода');
  await send(sockets[whiteName], 'game:move', { gameId: first.id, from: 'g1', to: 'f3' });
  await send(sockets[blackName], 'game:draw', { gameId: first.id, action: 'offer' });
  await send(sockets[whiteName], 'game:draw', { gameId: first.id, action: 'accept' });
  const draw = await waitFor(sockets[whiteName], 'game:state', state => state.event === 'end' && state.id === first.id);
  assert.equal(draw.result, '1/2-1/2');
  assert.equal(draw.reason, 'agreement');

  const second = await startViaQueue(alice, bob);
  const loser = second.black.username;
  await send(sockets[loser], 'game:resign', { gameId: second.id });
  const resigned = await waitFor(alice, 'game:state', state => state.event === 'end' && state.id === second.id);
  assert.equal(resigned.result, '1-0');
  assert.equal(resigned.reason, 'resign');
  alice.disconnect();
  bob.disconnect();
});

test('Отключение: возвращение вовремя и поражение за уход', { skip }, async () => {
  const alice = await connect('Alice');
  let bob = await connect('Bob');
  const game = await startViaQueue(alice, bob);
  const bobColor = sideOf(game, 'Bob');

  bob.disconnect();
  const offline = await waitFor(alice, 'game:state', state => state.event === 'presence' && !state.online[bobColor]);
  assert.ok(offline.deadline[bobColor] > Date.now());
  bob = await connect('Bob');
  const session = bob.events.find(entry => entry.event === 'session').data;
  assert.equal(session.game.id, game.id, 'после переподключения партия продолжается');
  await waitFor(alice, 'game:state', state => state.event === 'presence' && state.online[bobColor]);
  await delay(600);
  assert.equal((await OnlineGame.findById(game.id)).status, 'active', 'вернувшийся игрок не проигрывает');

  bob.disconnect();
  const end = await waitFor(alice, 'game:state', state => state.event === 'end' && state.id === game.id, 3000);
  assert.equal(end.reason, 'abandon');
  assert.equal(end.result, bobColor === 'w' ? '0-1' : '1-0');
  alice.disconnect();
});

test('После перезапуска сервера незавершённая партия восстанавливается из MongoDB', { skip }, async () => {
  const doc = await OnlineGame.create({
    white: { user: userId('Alice'), username: 'Alice', rating: 1200 },
    black: { user: userId('Carol'), username: 'Carol', rating: 1200 },
    pgn: '1. e4 e5 *',
    fen: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2',
  });
  server.manager.abandonMs = 1500; // время, чтобы Alice успела подключиться
  await server.manager.restoreActiveGames();
  assert.ok(server.manager.games.has(doc.id));
  const alice = await connect('Alice');
  const session = alice.events.find(entry => entry.event === 'session').data;
  assert.equal(session.game.id, doc.id);
  assert.equal(session.game.fen, doc.fen);
  const end = await waitFor(alice, 'game:state', state => state.event === 'end' && state.id === doc.id, 3000);
  assert.equal(end.reason, 'abandon', 'Carol не вернулась — победа Alice');
  assert.equal(end.result, '1-0');
  alice.disconnect();
});
