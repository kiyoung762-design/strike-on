/* STRIKE ON — Web Audio SFX synth + BGM controller (BGM: assets/bgm-strike.mp3, 75 s loop) */
(function (global) {
  'use strict';

  const BGM_VOL = 0.46;
  const DUCK_VOL = 0.14;

  class StrikeAudio {
    constructor() {
      this.ctx = null;
      this.master = null;
      this.noiseBuf = null;
      this.sfxOn = true;
      this.bgmEnabled = true;
      this.rollSrc = null;
      this.rollGain = null;
      this.rollFilter = null;
      this.rolling = false;
      this.lastHit = 0;
      this.lastClack = 0;
      this.fadeTimer = null;
      this.bgmAutoPaused = false;
      this.bgm = new Audio('assets/bgm-strike.mp3');
      this.bgm.loop = true;
      this.bgm.preload = 'auto';
      this.bgm.volume = 0;
      this.bgm.addEventListener('error', function () { /* silent-safe */ });
    }

    init() {
      if (this.ctx) return;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try {
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = 0.6;
        this.master.connect(this.ctx.destination);
        const len = Math.floor(this.ctx.sampleRate * 2);
        this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const d = this.noiseBuf.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
        // continuous rolling rumble (gain stays 0 until a ball is rolling)
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuf;
        src.loop = true;
        const f = this.ctx.createBiquadFilter();
        f.type = 'lowpass';
        f.frequency.value = 180;
        f.Q.value = 0.7;
        const g = this.ctx.createGain();
        g.gain.value = 0;
        src.connect(f); f.connect(g); g.connect(this.master);
        try { src.start(); } catch (e) {}
        this.rollSrc = src;
        this.rollFilter = f;
        this.rollGain = g;
      } catch (e) {
        this.ctx = null;
      }
    }

    resume() {
      this.init();
      if (this.ctx && this.ctx.state === 'suspended') {
        try { this.ctx.resume(); } catch (e) {}
      }
    }

    now() { return this.ctx ? this.ctx.currentTime : 0; }

    /* ---------- low level ---------- */
    tone(opt) {
      if (!this.ctx || !this.sfxOn) return;
      const t0 = this.now() + (opt.delay || 0);
      const dur = opt.dur || 0.15;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = opt.type || 'sine';
      osc.frequency.setValueAtTime(Math.max(20, opt.freq), t0);
      if (opt.to) {
        if (opt.linear) osc.frequency.linearRampToValueAtTime(Math.max(20, opt.to), t0 + dur);
        else osc.frequency.exponentialRampToValueAtTime(Math.max(20, opt.to), t0 + dur);
      }
      const vol = opt.vol == null ? 0.15 : opt.vol;
      const att = opt.attack == null ? 0.005 : opt.attack;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(vol, t0 + att);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(g);
      if (opt.lp) {
        const f = this.ctx.createBiquadFilter();
        f.type = 'lowpass';
        f.frequency.value = opt.lp;
        g.connect(f); f.connect(this.master);
      } else {
        g.connect(this.master);
      }
      osc.start(t0);
      osc.stop(t0 + dur + 0.04);
    }

    noise(opt) {
      if (!this.ctx || !this.sfxOn) return;
      const t0 = this.now() + (opt.delay || 0);
      const dur = opt.dur || 0.12;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      src.loop = true;
      const f = this.ctx.createBiquadFilter();
      f.type = opt.type || 'lowpass';
      f.frequency.setValueAtTime(opt.freq || 800, t0);
      if (opt.toFreq) f.frequency.exponentialRampToValueAtTime(Math.max(40, opt.toFreq), t0 + dur);
      f.Q.value = opt.q || 0.9;
      const g = this.ctx.createGain();
      const vol = opt.vol == null ? 0.12 : opt.vol;
      const att = opt.attack == null ? 0.002 : opt.attack;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(vol, t0 + att);
      if (opt.hold) g.gain.setValueAtTime(vol, t0 + dur * 0.55);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      src.connect(f); f.connect(g); g.connect(this.master);
      src.start(t0, Math.random());
      src.stop(t0 + dur + 0.05);
    }

    vibrate(pattern) {
      try { if (navigator.vibrate) navigator.vibrate(pattern); } catch (e) {}
    }

    /* ---------- UI ---------- */
    uiClick() {
      if (!this.ctx || !this.sfxOn) return;
      this.tone({ freq: 540, to: 720, dur: 0.07, type: 'triangle', vol: 0.08 });
    }

    select() {
      if (!this.ctx || !this.sfxOn) return;
      this.tone({ freq: 620, to: 990, dur: 0.12, type: 'triangle', vol: 0.11 });
      this.tone({ freq: 1240, to: 1560, dur: 0.09, type: 'sine', vol: 0.05, delay: 0.05 });
      this.vibrate(12);
    }

    unlockChime() {
      if (!this.ctx || !this.sfxOn) return;
      [659.25, 880, 1318.5, 1760].forEach((f, i) => {
        this.tone({ freq: f, delay: i * 0.09, dur: 0.32, type: 'triangle', vol: 0.13 });
        this.tone({ freq: f * 2, delay: i * 0.09, dur: 0.22, type: 'sine', vol: 0.05 });
      });
    }

    starChime(i) {
      if (!this.ctx || !this.sfxOn) return;
      const scale = [880, 1108.7, 1318.5];
      const f = scale[Math.min(2, i || 0)];
      this.tone({ freq: f, dur: 0.3, type: 'triangle', vol: 0.13 });
      this.tone({ freq: f * 2, dur: 0.22, type: 'sine', vol: 0.06 });
    }

    failTone() {
      if (!this.ctx || !this.sfxOn) return;
      this.tone({ freq: 392, to: 294, dur: 0.22, type: 'triangle', vol: 0.11 });
      this.tone({ freq: 294, to: 196, dur: 0.32, type: 'triangle', vol: 0.10, delay: 0.18 });
    }

    /* ---------- bowling SFX ---------- */
    startRoll() {
      this.resume();
      this.rolling = true;
      if (this.rollGain) {
        const t = this.now();
        try {
          this.rollGain.gain.cancelScheduledValues(t);
          this.rollGain.gain.setValueAtTime(0.0001, t);
          this.rollGain.gain.linearRampToValueAtTime(0.26, t + 0.18);
        } catch (e) {}
      }
    }

    setRoll(speed01, gutter) {
      if (!this.ctx || !this.rollGain) return;
      const t = this.now();
      const s = Math.max(0, Math.min(1, speed01));
      try {
        if (this.sfxOn && this.rolling) {
          this.rollGain.gain.setTargetAtTime(gutter ? 0.20 : 0.12 + s * 0.22, t, 0.08);
          this.rollFilter.frequency.setTargetAtTime((gutter ? 90 : 120) + s * 260, t, 0.08);
        } else {
          this.rollGain.gain.setTargetAtTime(0.0001, t, 0.05);
        }
      } catch (e) {}
    }

    stopRoll() {
      this.rolling = false;
      if (this.rollGain) {
        try { this.rollGain.gain.setTargetAtTime(0.0001, this.now(), 0.07); } catch (e) {}
      }
    }

    pinHit(strength) {
      if (!this.ctx || !this.sfxOn) return;
      const n = this.now();
      if (n - this.lastHit < 0.025) return;
      this.lastHit = n;
      const s = Math.max(0.25, Math.min(1.5, strength || 1));
      // woody pin crack + heavy low thump + bright snap
      this.noise({ dur: 0.07 + 0.05 * s, vol: 0.22 * s, type: 'bandpass', freq: 1750 + Math.random() * 700, q: 0.9 });
      this.tone({ freq: 150 + Math.random() * 30, to: 62, dur: 0.14, type: 'sine', vol: 0.20 * s });
      this.tone({ freq: 320 + Math.random() * 90, to: 130, dur: 0.05, type: 'square', vol: 0.05 * s, lp: 1200 });
      this.noise({ dur: 0.035, vol: 0.09 * s, type: 'highpass', freq: 3200, delay: 0.012 });
    }

    pinClack(strength) {
      if (!this.ctx || !this.sfxOn) return;
      const n = this.now();
      if (n - this.lastClack < 0.018) return;
      this.lastClack = n;
      const s = Math.max(0.15, Math.min(1.2, strength || 0.6));
      this.noise({ dur: 0.045, vol: 0.11 * s, type: 'bandpass', freq: 2300 + Math.random() * 900, q: 1.3 });
      this.tone({ freq: 560 + Math.random() * 180, to: 260, dur: 0.04, type: 'triangle', vol: 0.06 * s });
    }

    gutter() {
      if (!this.ctx || !this.sfxOn) return;
      this.noise({ dur: 0.55, vol: 0.2, type: 'lowpass', freq: 620, toFreq: 110 });
      this.tone({ freq: 96, to: 48, dur: 0.42, type: 'sine', vol: 0.22 });
    }

    wall() {
      if (!this.ctx || !this.sfxOn) return;
      this.noise({ dur: 0.24, vol: 0.16, type: 'lowpass', freq: 300, toFreq: 70 });
      this.tone({ freq: 76, to: 38, dur: 0.28, type: 'sine', vol: 0.18 });
    }

    _crowd(vol, dur, delay) {
      if (!this.ctx || !this.sfxOn) return;
      const t0 = this.now() + (delay || 0);
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuf; src.loop = true;
      const f = this.ctx.createBiquadFilter();
      f.type = 'bandpass'; f.frequency.value = 1150; f.Q.value = 0.55;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(vol || 0.16, t0 + 0.22);
      g.gain.setValueAtTime(vol || 0.16, t0 + dur * 0.45);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      // wobble LFO for crowd texture
      const lfo = this.ctx.createOscillator();
      lfo.frequency.value = 7.3;
      const lfoG = this.ctx.createGain();
      lfoG.gain.value = (vol || 0.16) * 0.35;
      lfo.connect(lfoG); lfoG.connect(g.gain);
      src.connect(f); f.connect(g); g.connect(this.master);
      src.start(t0, Math.random()); lfo.start(t0);
      lfo.stop(t0 + dur + 0.05);
      src.stop(t0 + dur + 0.05);
    }

    strike() {
      if (!this.ctx || !this.sfxOn) return;
      const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1568.0];
      notes.forEach((f, i) => {
        this.tone({ freq: f, delay: i * 0.065, dur: 0.3, type: 'triangle', vol: 0.15 });
        this.tone({ freq: f * 2, delay: i * 0.065, dur: 0.2, type: 'square', vol: 0.035, lp: 5000 });
      });
      [1046.5, 1318.5, 1568.0, 2093.0].forEach((f) => {
        this.tone({ freq: f, delay: 0.42, dur: 0.7, type: 'triangle', vol: 0.10 });
      });
      this.noise({ delay: 0.38, dur: 0.9, vol: 0.10, type: 'highpass', freq: 5200 });
      this._crowd(0.17, 1.5, 0.1);
    }

    doubleStrike() {
      if (!this.ctx || !this.sfxOn) return;
      const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1568.0, 2093.0];
      notes.forEach((f, i) => {
        this.tone({ freq: f, delay: i * 0.055, dur: 0.32, type: 'triangle', vol: 0.15 });
        this.tone({ freq: f * 1.5, delay: i * 0.055, dur: 0.22, type: 'sine', vol: 0.05 });
      });
      [1318.5, 1568.0, 2093.0].forEach((f) => this.tone({ freq: f, delay: 0.45, dur: 0.8, type: 'triangle', vol: 0.10 }));
      this._crowd(0.19, 1.7, 0.08);
    }

    turkey() {
      if (!this.ctx || !this.sfxOn) return;
      // gobble gobble + huge fanfare
      for (let i = 0; i < 4; i++) {
        this.tone({ freq: 190 + i * 14, to: 300, dur: 0.085, type: 'sawtooth', vol: 0.07, lp: 1300, delay: 0.02 + i * 0.11 });
        this.tone({ freq: 260, to: 160, dur: 0.07, type: 'sawtooth', vol: 0.05, lp: 1000, delay: 0.07 + i * 0.11 });
      }
      const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1568.0, 2093.0, 2637.0];
      notes.forEach((f, i) => {
        this.tone({ freq: f, delay: 0.48 + i * 0.05, dur: 0.34, type: 'triangle', vol: 0.15 });
        this.tone({ freq: f * 2, delay: 0.48 + i * 0.05, dur: 0.2, type: 'sine', vol: 0.05 });
      });
      this.noise({ delay: 0.8, dur: 1.2, vol: 0.11, type: 'highpass', freq: 5200 });
      this._crowd(0.22, 2.0, 0.4);
    }

    spare() {
      if (!this.ctx || !this.sfxOn) return;
      [880, 1108.73, 1318.5].forEach((f, i) => {
        this.tone({ freq: f, delay: i * 0.075, dur: 0.28, type: 'triangle', vol: 0.13 });
        this.tone({ freq: f * 2, delay: i * 0.075, dur: 0.2, type: 'sine', vol: 0.05 });
      });
      this.noise({ delay: 0.05, dur: 0.5, vol: 0.05, type: 'highpass', freq: 4500 });
      this._crowd(0.08, 0.9, 0.08);
    }

    winFanfare() {
      if (!this.ctx || !this.sfxOn) return;
      const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1568.0, 2093.0];
      notes.forEach((f, i) => {
        this.tone({ freq: f, delay: i * 0.09, dur: 0.36, type: 'triangle', vol: 0.14 });
        this.tone({ freq: f * 2, delay: i * 0.09, dur: 0.24, type: 'sine', vol: 0.05 });
      });
      [1046.5, 1318.5, 1568.0, 2093.0].forEach((f) => this.tone({ freq: f, delay: 0.66, dur: 0.9, type: 'triangle', vol: 0.10 }));
      this._crowd(0.14, 1.4, 0.4);
    }

    loseTone() {
      if (!this.ctx || !this.sfxOn) return;
      [440, 392, 329.63, 261.63].forEach((f, i) => {
        this.tone({ freq: f, delay: i * 0.16, dur: 0.42, type: 'triangle', vol: 0.11 });
        this.tone({ freq: f / 2, delay: i * 0.16, dur: 0.38, type: 'sine', vol: 0.08 });
      });
    }

    /* ---------- BGM ---------- */
    _fadeTo(target, ms) {
      if (this.fadeTimer) { clearInterval(this.fadeTimer); this.fadeTimer = null; }
      const from = this.bgm.volume;
      const t0 = performance.now();
      const dur = Math.max(1, ms || 1);
      if (Math.abs(target - from) < 0.001) { try { this.bgm.volume = target; } catch (e) {} return; }
      this.fadeTimer = setInterval(() => {
        const k = Math.min(1, (performance.now() - t0) / dur);
        const v = Math.max(0, Math.min(1, from + (target - from) * k));
        try { this.bgm.volume = v; } catch (e) {}
        if (k >= 1) { clearInterval(this.fadeTimer); this.fadeTimer = null; }
      }, 40);
    }

    _playBgm() {
      if (!this.bgmEnabled) return;
      this.init();
      this.resume();
      const p = this.bgm.play();
      if (p && p.catch) p.catch(function () {});
    }

    startBgm() {
      this.bgmAutoPaused = false;
      if (!this.bgmEnabled) { try { this.bgm.volume = 0; } catch (e) {} return; }
      if (this.bgm.paused) { try { this.bgm.volume = 0; } catch (e) {} this._playBgm(); }
      this._fadeTo(BGM_VOL, 900);
    }

    duck(on) {
      if (!this.bgmEnabled) return;
      if (!this.bgm.paused) this._fadeTo(on ? DUCK_VOL : BGM_VOL, on ? 250 : 650);
    }

    pauseForTab() {
      if (this.bgm.paused) return;
      this.bgmAutoPaused = true;
      try { this.bgm.pause(); } catch (e) {}
      this._fadeTo(0, 1);
    }

    resumeFromTab() {
      if (!this.bgmAutoPaused) return;
      this.bgmAutoPaused = false;
      if (this.bgmEnabled && this.bgm.paused) {
        try { this.bgm.volume = 0; } catch (e) {}
        this._playBgm();
        this._fadeTo(BGM_VOL, 500);
      }
    }

    setBgmEnabled(on) {
      this.bgmEnabled = !!on;
      if (on) {
        if (this.bgm.paused) { this.bgm.volume = 0; this._playBgm(); }
        this._fadeTo(BGM_VOL, 420);
      } else {
        this._fadeTo(0, 120);
        const self = this;
        setTimeout(function () { if (!self.bgmEnabled) { try { self.bgm.pause(); } catch (e) {} } }, 150);
      }
    }

    setSfxOn(on) {
      this.sfxOn = !!on;
      if (!on && this.rollGain) { try { this.rollGain.gain.setTargetAtTime(0.0001, this.now(), 0.03); } catch (e) {} }
    }

    status() {
      return {
        bgmEnabled: this.bgmEnabled,
        bgmPlaying: !!this.bgm && !this.bgm.paused && !this.bgm.ended,
        bgmPaused: !!this.bgm && this.bgm.paused,
        bgmVolume: Math.round((this.bgm ? this.bgm.volume : 0) * 100) / 100,
        bgmTime: this.bgm ? Math.round(this.bgm.currentTime * 100) / 100 : 0,
        bgmDuration: this.bgm && isFinite(this.bgm.duration) ? Math.round(this.bgm.duration * 100) / 100 : 0,
        sfxOn: this.sfxOn,
        ctxState: this.ctx ? this.ctx.state : 'none',
        rolling: this.rolling
      };
    }
  }

  global.StrikeAudio = StrikeAudio;
})(typeof window !== 'undefined' ? window : globalThis);
