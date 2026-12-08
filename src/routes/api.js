import express from 'express';
import mongoose from 'mongoose';
import { Chess } from 'chess.js';
import { User } from '../models/User.js';
import { SavedGame } from '../models/SavedGame.js';
import { OnlineGame } from '../models/OnlineGame.js';
import { Puzzle } from '../models/Puzzle.js';
import { HttpError } from '../errors.js';
import { text } from '../validation.js';
import { puzzles } from '../../public/js/learning.js';
import { sanitizeSettings } from '../../public/js/settings-schema.js';

const PUZZLE_IDS = new Set(puzzles.map(puzzle => puzzle.id));

// Остальные операции API. Всё, кроме таблицы лидеров, требует JWT.
export function apiRouter({ auth }) {
  const router = express.Router();
  const { requireAuth } = auth;

  // Браузер проверяет этот адрес, чтобы понять, запущен ли сервер (на GitHub Pages его нет).
  router.get('/health', (req, res) => res.json({ ok: true }));

  router.get('/leaderboard', async (req, res) => {
    const users = await User.find({}, 'username rating stats').sort({ rating: -1, username: 1 }).limit(10);
    res.json({
      players: users.map(user => ({
        username: user.username,
        rating: user.rating,
        games: (user.stats?.wins || 0) + (user.stats?.losses || 0) + (user.stats?.draws || 0),
      })),
    });
  });

  router.put('/settings', requireAuth, async (req, res) => {
    req.user.settings = sanitizeSettings(req.body?.settings);
    req.user.markModified('settings');
    await req.user.save();
    res.json({ settings: req.user.settings });
  });

  router.post('/progress', requireAuth, async (req, res) => {
    const puzzleId = text(req.body?.puzzleId);
    // Учебные задачи «Первые шаги» хранятся в learning.js, остальные — в коллекции задач Lichess.
    const known = PUZZLE_IDS.has(puzzleId) || (/^[A-Za-z0-9]{3,12}$/.test(puzzleId) && await Puzzle.exists({ _id: puzzleId }));
    if (!known) throw new HttpError(400, 'Неизвестная задача.');
    await User.updateOne({ _id: req.user._id }, { $addToSet: { solvedPuzzles: puzzleId } });
    const user = await User.findById(req.user._id, 'solvedPuzzles');
    res.json({ solvedPuzzles: user.solvedPuzzles });
  });

  router.get('/games', requireAuth, async (req, res) => {
    const games = await SavedGame.find({ user: req.user._id }).sort({ createdAt: -1 }).limit(100);
    res.json({ games: games.map(game => game.toPublic()) });
  });

  router.post('/games', requireAuth, async (req, res) => {
    const title = text(req.body?.title);
    const pgn = req.body?.pgn;
    if (!title || title.length > 80 || typeof pgn !== 'string' || pgn.length > 200000) {
      throw new HttpError(400, 'Введите название до 80 символов и корректную партию PGN.');
    }
    const game = new Chess();
    try { game.loadPgn(pgn); } catch { throw new HttpError(400, 'Некорректная партия PGN.'); }
    if (!game.history().length) throw new HttpError(400, 'В партии нет ходов.');
    const saved = await SavedGame.create({ user: req.user._id, title, pgn: game.pgn() });
    res.status(201).json({ game: saved.toPublic() });
  });

  router.delete('/games/:id', requireAuth, async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) throw new HttpError(404, 'Партия не найдена.');
    // Условие по user гарантирует, что удалить можно только свою партию.
    const deleted = await SavedGame.deleteOne({ _id: req.params.id, user: req.user._id });
    if (!deleted.deletedCount) throw new HttpError(404, 'Партия не найдена.');
    res.json({ ok: true });
  });

  router.get('/online-games', requireAuth, async (req, res) => {
    const games = await OnlineGame.find({
      status: { $ne: 'active' },
      $or: [{ 'white.user': req.user._id }, { 'black.user': req.user._id }],
    }).sort({ createdAt: -1 }).limit(50);
    res.json({ games: games.map(game => game.toPublic()) });
  });

  return router;
}
