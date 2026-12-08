// Создаёт (или сбрасывает) тестовые аккаунты для проверки приложения.
// Запуск: npm run seed
// Затрагиваются только аккаунты из списка ниже — остальные пользователи не меняются.
import { Chess } from 'chess.js';
import { config } from '../src/config.js';
import { connectDatabase, disconnectDatabase } from '../src/db.js';
import { hashPassword } from '../src/auth.js';
import { User } from '../src/models/User.js';
import { SavedGame } from '../src/models/SavedGame.js';
import { OnlineGame } from '../src/models/OnlineGame.js';

export const TEST_PASSWORD = 'Test12345';

export const TEST_USERS = [
  {
    username: 'Alice', email: 'alice@blindchess.test', rating: 1216,
    stats: { wins: 1, losses: 0, draws: 0 }, solvedPuzzles: ['mate-1', 'mate-2'], settings: null,
  },
  {
    username: 'Bob', email: 'bob@blindchess.test', rating: 1184,
    stats: { wins: 0, losses: 1, draws: 0 }, solvedPuzzles: [], settings: null,
  },
  {
    username: 'Carol', email: 'carol@blindchess.test', rating: 1200,
    stats: { wins: 0, losses: 0, draws: 0 }, solvedPuzzles: ['mate-1'], settings: null,
  },
  {
    // Аккаунт с заранее включёнными настройками доступности: крупный текст, контраст, озвучка.
    username: 'Vera', email: 'vera@blindchess.test', rating: 1200,
    stats: { wins: 0, losses: 0, draws: 0 }, solvedPuzzles: [],
    settings: {
      textScale: 1.5, highContrast: true, highlightMoves: true, highlightLastMove: true,
      voice: true, cellVoice: true, speechRate: 0.9, theme: 'contrast',
    },
  },
];

function pgnOf(moves, headers = {}) {
  const chess = new Chess();
  for (const [key, value] of Object.entries(headers)) chess.setHeader(key, value);
  for (const move of moves) chess.move(move);
  return chess;
}

export async function seed() {
  const passwordHash = await hashPassword(TEST_PASSWORD);
  const users = {};
  for (const data of TEST_USERS) {
    const usernameKey = User.keyFor(data.username);
    const clash = await User.findOne({ usernameKey, email: { $ne: data.email } }, 'email');
    if (clash) throw new Error(`Имя ${data.username} уже занято другим аккаунтом (${clash.email}). Переименуйте его и запустите снова.`);
    users[data.username] = await User.findOneAndUpdate(
      { email: data.email },
      { $set: { ...data, usernameKey, passwordHash } },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
    );
  }
  const ids = Object.values(users).map(user => user._id);
  await SavedGame.deleteMany({ user: { $in: ids } });
  await OnlineGame.deleteMany({ $or: [{ 'white.user': { $in: ids } }, { 'black.user': { $in: ids } }] });

  // Сохранённая партия для раздела «Анализ».
  const italian = pgnOf(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3', 'Nf6', 'd4', 'exd4', 'cxd4', 'Bb4+', 'Nc3', 'Nxe4', 'O-O', 'Bxc3', 'd5', 'Bf6', 'Re1', 'Ne7', 'Rxe4', 'd6'], {
    Event: 'Демо-партия', White: 'Alice', Black: 'Stockfish', Result: '*',
  });
  await SavedGame.create({ user: users.Alice._id, title: 'Итальянская партия (демо)', pgn: italian.pgn() });

  // Завершённая онлайн-партия Alice — Bob («детский мат») для истории аккаунта.
  const scholar = pgnOf(['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6', 'Qxf7#'], {
    Event: 'Blindchess online', Site: 'Blindchess', White: 'Alice', Black: 'Bob', WhiteElo: '1200', BlackElo: '1200', Result: '1-0',
  });
  await OnlineGame.create({
    white: { user: users.Alice._id, username: 'Alice', rating: 1200 },
    black: { user: users.Bob._id, username: 'Bob', rating: 1200 },
    pgn: scholar.pgn(), fen: scholar.fen(), status: 'finished', result: '1-0', reason: 'checkmate',
    ratingChange: { white: 16, black: -16 }, endedAt: new Date(),
  });
  return users;
}

const isEntryPoint = process.argv[1]?.replaceAll('\\', '/').endsWith('scripts/seed.js');
if (isEntryPoint) {
  try {
    await connectDatabase(config.mongoUri);
    await seed();
    console.log('Тестовые аккаунты готовы (пароль у всех одинаковый — см. README, раздел «Тестовые аккаунты»):');
    for (const user of TEST_USERS) console.log(`  ${user.username.padEnd(6)} ${user.email}`);
  } catch (error) {
    console.error('Не удалось создать тестовые аккаунты:', error.message);
    process.exitCode = 1;
  } finally {
    await disconnectDatabase();
  }
}
