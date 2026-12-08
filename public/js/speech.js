// Озвучка через Web Speech API (встроена в браузер, интернет не нужен,
// если в системе установлен русский голос).
export class Speech {
  constructor({ enabled, rate, onChange, onUnavailable }) {
    this.enabled = enabled;
    this.rate = rate;
    this.onChange = onChange;
    this.onUnavailable = onUnavailable;
    this.speaking = false;
    this.queued = 0;
    this.version = 0;
  }

  get supported() {
    return 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
  }

  stop() {
    this.version++;
    if (this.supported) window.speechSynthesis.cancel();
    this.speaking = false;
    this.queued = 0;
    this.onChange?.(false);
  }

  // force — говорить даже при выключенном сопровождении (явная команда пользователя).
  // queue — не перебивать текущую фразу, а договорить после неё.
  speak(text, { force = false, queue = false } = {}) {
    if (!text || (!force && !this.enabled())) return;
    if (!this.supported) { this.onUnavailable?.(); return; }
    if (!queue) this.stop();
    const id = this.version;
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'ru-RU';
    utterance.rate = this.rate();
    const voice = window.speechSynthesis.getVoices().find(v => v.lang.toLowerCase().startsWith('ru'));
    if (voice) utterance.voice = voice;
    this.speaking = true;
    this.queued++;
    this.onChange?.(true);
    const finish = () => {
      if (id !== this.version) return;
      this.queued = Math.max(0, this.queued - 1);
      this.speaking = this.queued > 0;
      this.onChange?.(this.speaking);
    };
    utterance.onend = finish;
    utterance.onerror = finish;
    window.speechSynthesis.speak(utterance);
    return utterance;
  }

  /**
   * Чтение длинного текста по частям: parts = [{ text, onStart }].
   * Короткие фразы надёжнее (Chrome обрывает очень длинные), а onStart позволяет
   * подсвечивать абзац, который сейчас звучит.
   */
  speakSequence(parts, { onDone } = {}) {
    if (!this.supported) { this.onUnavailable?.(); return; }
    this.stop();
    const id = this.version;
    const chunks = [];
    for (const part of parts) {
      const sentences = part.text.match(/[^.!?…]+[.!?…]*\s*/g) || [part.text];
      let current = '';
      for (const sentence of sentences) {
        if ((current + sentence).length > 220 && current) { chunks.push({ text: current, part }); current = ''; }
        current += sentence;
      }
      if (current.trim()) chunks.push({ text: current, part });
    }
    chunks.forEach((chunk, index) => {
      const utterance = this.speak(chunk.text, { force: true, queue: true });
      if (!utterance) return;
      utterance.addEventListener('start', () => { if (id === this.version) chunk.part.onStart?.(); });
      if (index === chunks.length - 1) {
        utterance.addEventListener('end', () => { if (id === this.version) onDone?.(); });
      }
    });
  }
}
