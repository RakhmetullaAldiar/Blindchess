import mongoose from 'mongoose';

const { Schema, model } = mongoose;

// Задача из открытой базы Lichess (CC0). _id — идентификатор задачи на Lichess.
// moves[0] — ход соперника, который делается автоматически; дальше игрок и соперник ходят по очереди.
const puzzleSchema = new Schema({
  _id: { type: String },
  fen: { type: String, required: true },
  moves: { type: [String], required: true },
  rating: { type: Number, required: true },
  themes: { type: [String], default: [] },
  popularity: { type: Number, default: 0 },
  plays: { type: Number, default: 0 },
  gameUrl: { type: String, default: '' },
}, { versionKey: false });

puzzleSchema.index({ rating: 1 });
puzzleSchema.index({ themes: 1, rating: 1 });

puzzleSchema.methods.toPublic = function toPublic() {
  return { id: this._id, fen: this.fen, moves: this.moves, rating: this.rating, themes: this.themes, gameUrl: this.gameUrl };
};

export const Puzzle = model('Puzzle', puzzleSchema);
