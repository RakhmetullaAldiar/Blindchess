import express from 'express';
import { Puzzle } from '../models/Puzzle.js';
import { HttpError } from '../errors.js';
import { PUZZLE_THEMES, PUZZLE_LEVELS } from '../../public/js/puzzle-themes.js';

const ID = /^[A-Za-z0-9]{3,12}$/;

// /api/puzzles — задачи из базы Lichess, сохранённой в MongoDB.
export function puzzlesRouter({ auth }) {
  const router = express.Router();
  let metaCache = null;

  // Темы и уровни с количеством задач (данные не меняются, поэтому кешируются).
  router.get('/meta', async (req, res) => {
    if (!metaCache) {
      const [total, themeCounts, levelCounts] = await Promise.all([
        Puzzle.estimatedDocumentCount(),
        Puzzle.aggregate([{ $unwind: '$themes' }, { $group: { _id: '$themes', count: { $sum: 1 } } }]),
        Promise.all(Object.values(PUZZLE_LEVELS).map(level => Puzzle.countDocuments({ rating: { $gte: level.min, $lte: level.max } }))),
      ]);
      const byTheme = Object.fromEntries(themeCounts.map(entry => [entry._id, entry.count]));
      metaCache = {
        total,
        themes: Object.entries(PUZZLE_THEMES).map(([id, name]) => ({ id, name, count: byTheme[id] || 0 })).filter(theme => theme.count),
        levels: Object.entries(PUZZLE_LEVELS).map(([id, level], index) => ({ id, name: level.label, count: levelCounts[index] })),
      };
      if (!total) { const empty = metaCache; metaCache = null; return res.json(empty); }
    }
    res.json(metaCache);
  });

  // Случайная задача по теме и уровню. Вошедшему игроку не попадаются уже решённые.
  router.get('/random', auth.optionalAuth, async (req, res) => {
    const match = {};
    const theme = String(req.query.theme || '');
    const level = String(req.query.level || '');
    if (theme) {
      if (!(theme in PUZZLE_THEMES)) throw new HttpError(400, 'Неизвестная тема задач.');
      match.themes = theme;
    }
    if (level) {
      if (!(level in PUZZLE_LEVELS)) throw new HttpError(400, 'Неизвестный уровень сложности.');
      match.rating = { $gte: PUZZLE_LEVELS[level].min, $lte: PUZZLE_LEVELS[level].max };
    }
    const exclude = String(req.query.exclude || '').split(',').filter(id => ID.test(id)).slice(0, 100);
    const solved = req.user?.solvedPuzzles || [];
    const pick = async ids => (await Puzzle.aggregate([
      { $match: ids.length ? { ...match, _id: { $nin: ids } } : match },
      { $sample: { size: 1 } },
    ]))[0];
    // Сначала — нерешённые; если все решены, повторяем уже знакомые.
    const found = await pick([...solved, ...exclude]) || await pick(exclude) || await pick([]);
    if (!found) throw new HttpError(404, 'Задачи с такими условиями не найдены. Выберите другую тему или сложность.');
    res.json({ puzzle: Puzzle.hydrate(found).toPublic() });
  });

  router.get('/:id', async (req, res) => {
    if (!ID.test(req.params.id)) throw new HttpError(404, 'Задача не найдена.');
    const puzzle = await Puzzle.findById(req.params.id);
    if (!puzzle) throw new HttpError(404, 'Задача не найдена.');
    res.json({ puzzle: puzzle.toPublic() });
  });

  return router;
}
