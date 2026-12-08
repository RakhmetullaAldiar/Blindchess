import mongoose from 'mongoose';

const { Schema, model } = mongoose;

const userSchema = new Schema({
  // Имя игрока показывается в лобби и партиях. usernameKey — то же имя в нижнем регистре
  // для проверки уникальности без учёта регистра (Alice и alice — одно имя).
  username: { type: String, required: true, trim: true, minlength: 3, maxlength: 24 },
  usernameKey: { type: String, required: true, unique: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 254 },
  // Хеш bcrypt. select:false — хеш не попадает в запросы, если его не запросить явно.
  passwordHash: { type: String, required: true, select: false },
  rating: { type: Number, default: 1200 },
  stats: {
    wins: { type: Number, default: 0 },
    losses: { type: Number, default: 0 },
    draws: { type: Number, default: 0 },
  },
  solvedPuzzles: { type: [String], default: [] },
  // Настройки доступности (размер текста, контраст, озвучка). Синхронизируются между устройствами.
  settings: { type: Schema.Types.Mixed, default: null },
}, { timestamps: true });

userSchema.statics.keyFor = username => String(username).trim().toLowerCase();

userSchema.methods.toPublic = function toPublic() {
  return {
    id: this.id,
    username: this.username,
    email: this.email,
    rating: this.rating,
    stats: { wins: this.stats?.wins || 0, losses: this.stats?.losses || 0, draws: this.stats?.draws || 0 },
    solvedPuzzles: [...(this.solvedPuzzles || [])],
    settings: this.settings || null,
    createdAt: this.createdAt,
  };
};

export const User = model('User', userSchema);
