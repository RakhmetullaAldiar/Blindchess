import mongoose from 'mongoose';
import { startServer } from '../src/server.js';

// Тесты используют отдельные базы MongoDB и не трогают рабочую базу blindchess.
export async function startTestServer(database, overrides = {}) {
  const base = process.env.MONGODB_TEST_URI || 'mongodb://127.0.0.1:27017';
  const uri = `${base.replace(/\/$/, '')}/${database}`;
  // Чистим базу отдельным подключением, чтобы индексы приложения создались заново.
  const cleaner = await mongoose.createConnection(uri, { serverSelectionTimeoutMS: 3000 }).asPromise();
  await cleaner.dropDatabase();
  await cleaner.close();
  const server = await startServer({
    mongoUri: uri,
    host: '127.0.0.1',
    port: 0,
    jwtSecret: 'test-secret',
    jwtExpiresIn: '1h',
    authRateLimit: 1000,
    abandonSeconds: 60,
    ...overrides,
  });
  return {
    ...server,
    url: `http://127.0.0.1:${server.port}`,
    async stop() {
      await mongoose.connection.dropDatabase();
      await server.close();
    },
  };
}

export async function mongoAvailable() {
  const base = process.env.MONGODB_TEST_URI || 'mongodb://127.0.0.1:27017';
  try {
    const connection = await mongoose.createConnection(base, { serverSelectionTimeoutMS: 2000 }).asPromise();
    await connection.close();
    return true;
  } catch {
    return false;
  }
}

export function client(url) {
  return async function request(path, { method = 'GET', body, token, headers = {} } = {}) {
    const response = await fetch(url + path, {
      method,
      headers: {
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
    });
    const text = await response.text();
    let data;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: response.status, body: data, headers: response.headers };
  };
}
