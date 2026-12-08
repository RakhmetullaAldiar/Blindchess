import mongoose from 'mongoose';

const { Schema, model } = mongoose;

// Снимок игрока на момент начала партии.
const playerSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  username: { type: String, required: true },
  rating: { type: Number, required: true },
}, { _id: false });

// Партия между двумя людьми через Socket.io. Позиция хранится в PGN и FEN,
// поэтому после перезапуска сервера незавершённые партии восстанавливаются.
const onlineGameSchema = new Schema({
  white: { type: playerSchema, required: true },
  black: { type: playerSchema, required: true },
  pgn: { type: String, default: '' },
  fen: { type: String, required: true },
  status: { type: String, enum: ['active', 'finished', 'aborted'], default: 'active' },
  result: { type: String, default: null }, // '1-0', '0-1', '1/2-1/2'
  reason: { type: String, default: null }, // checkmate, resign, agreement, abandon, …
  ratingChange: {
    white: { type: Number, default: 0 },
    black: { type: Number, default: 0 },
  },
  endedAt: { type: Date, default: null },
}, { timestamps: true });

onlineGameSchema.index({ status: 1 });
onlineGameSchema.index({ 'white.user': 1, createdAt: -1 });
onlineGameSchema.index({ 'black.user': 1, createdAt: -1 });

onlineGameSchema.methods.toPublic = function toPublic() {
  return {
    id: this.id,
    white: { id: String(this.white.user), username: this.white.username, rating: this.white.rating },
    black: { id: String(this.black.user), username: this.black.username, rating: this.black.rating },
    pgn: this.pgn,
    status: this.status,
    result: this.result,
    reason: this.reason,
    ratingChange: { white: this.ratingChange?.white || 0, black: this.ratingChange?.black || 0 },
    createdAt: this.createdAt,
    endedAt: this.endedAt,
  };
};

export const OnlineGame = model('OnlineGame', onlineGameSchema);
