import mongoose from 'mongoose';
import { User } from './models/User.js';
import { SavedGame } from './models/SavedGame.js';
import { OnlineGame } from './models/OnlineGame.js';
import { Puzzle } from './models/Puzzle.js';

// Подключение к MongoDB. Индексы (уникальная почта, имя и т. д.) создаются при старте.
export async function connectDatabase(uri) {
  mongoose.set('strictQuery', true);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  await Promise.all([User.init(), SavedGame.init(), OnlineGame.init(), Puzzle.init()]);
  return mongoose.connection;
}

export function disconnectDatabase() {
  return mongoose.disconnect();
}
