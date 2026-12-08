import mongoose from 'mongoose';

const { Schema, model } = mongoose;

// Партия, которую пользователь сохранил вручную (например, игра со Stockfish).
const savedGameSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  title: { type: String, required: true, trim: true, maxlength: 80 },
  pgn: { type: String, required: true, maxlength: 200000 },
}, { timestamps: true });

savedGameSchema.index({ user: 1, createdAt: -1 });

savedGameSchema.methods.toPublic = function toPublic() {
  return { id: this.id, title: this.title, pgn: this.pgn, createdAt: this.createdAt };
};

export const SavedGame = model('SavedGame', savedGameSchema);
