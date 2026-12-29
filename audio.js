// Procedural Web Audio API sound engine for Glyph Polariscope
(function () {
  class PolariscopeAudio {
    constructor() {
      this.ctx = null;
      this.muted = false;
      try {
        const saved = localStorage.getItem("glyph-polariscope-muted");
        if (saved === "1") this.muted = true;
      } catch (_) {}
    }

    ensureContext() {
      if (this.muted) return null;
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === "suspended") {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }

    toggleMute() {
      this.muted = !this.muted;
      try {
        localStorage.setItem("glyph-polariscope-muted", this.muted ? "1" : "0");
      } catch (_) {}
      if (!this.muted) {
        this.ensureContext();
        this.playClick(0.6);
      }
      return this.muted;
    }

    // Crisp mechanical brass dial click + subtle glass resonance
    playClick(pitch = 1) {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;

      // Brass detent tick
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(520 * pitch, now);
      osc.frequency.exponentialRampToValueAtTime(160 * pitch, now + 0.055);

      gain.gain.setValueAtTime(0.11, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.06);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.065);

      // Subtle quartz ping
      const ping = ctx.createOscillator();
      const pingGain = ctx.createGain();
      ping.type = "sine";
      ping.frequency.setValueAtTime(1320 * pitch, now);
      pingGain.gain.setValueAtTime(0.03, now);
      pingGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);

      ping.connect(pingGain);
      pingGain.connect(ctx.destination);
      ping.start(now);
      ping.stop(now + 0.15);
    }

    // Resonant crystalline tone when a glyph receiver ignites
    playGlyphLock(index = 0) {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      const scale = [523.25, 659.25, 783.99, 987.77, 1046.5];
      const base = scale[index % scale.length];

      [1, 1.5, 2].forEach((mult, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = i === 0 ? "sine" : "triangle";
        osc.frequency.setValueAtTime(base * mult, now + i * 0.025);

        const peak = i === 0 ? 0.1 : i === 1 ? 0.045 : 0.025;
        gain.gain.setValueAtTime(0.0001, now + i * 0.025);
        gain.gain.linearRampToValueAtTime(peak, now + i * 0.025 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.025 + 0.65);

        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + i * 0.025);
        osc.stop(now + i * 0.025 + 0.7);
      });
    }

    // Warm muted thud when beam is extinguished by crossed polarizer
    playBlock() {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(190, now);
      osc.frequency.exponentialRampToValueAtTime(88, now + 0.11);
      gain.gain.setValueAtTime(0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.13);
    }

    // Harmonic arpeggio when a chamber is solved
    playVictory() {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];

      notes.forEach((freq, i) => {
        const start = now + i * 0.075;
        const osc = ctx.createOscillator();
        const over = ctx.createOscillator();
        const gain = ctx.createGain();

        osc.type = "sine";
        over.type = "triangle";
        osc.frequency.setValueAtTime(freq, start);
        over.frequency.setValueAtTime(freq * 2, start);

        const overGain = ctx.createGain();
        overGain.gain.setValueAtTime(0.025, start);
        overGain.gain.exponentialRampToValueAtTime(0.0001, start + 1.1);

        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.linearRampToValueAtTime(0.09, start + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 1.25);

        osc.connect(gain);
        over.connect(overGain);
        overGain.connect(gain);
        gain.connect(ctx.destination);

        osc.start(start);
        over.start(start);
        osc.stop(start + 1.3);
        over.stop(start + 1.3);
      });
    }

    playHint() {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      [880, 1174.66].forEach((freq, i) => {
        const t = now + i * 0.09;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, t);
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.linearRampToValueAtTime(0.055, t + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.38);
      });
    }

    // Low descending bronze chime when player runs out of moves (Game Over)
    playGameOver() {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      [329.63, 277.18, 220.0].forEach((freq, i) => {
        const t = now + i * 0.14;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(freq, t);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.94, t + 0.38);
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.linearRampToValueAtTime(0.09, t + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.48);
      });
    }
  }

  window.PolariscopeAudio = PolariscopeAudio;
})();
