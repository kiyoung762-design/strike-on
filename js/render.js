/* STRIKE ON — 2.5D perspective renderer (Canvas 2D, DPR aware)
   Stylised one-point perspective lane with glossy wood, gutters, neon rails, 3D pins & glossy balls, FX. */
(function (global) {
  'use strict';

  const TAU = Math.PI * 2;
  const PERSP = 0.075;     // perspective strength
  const ZREF = 1.5;        // reference offset for the depth curve
  const LANE_HALF = 0.527;
  const GUTTER_OUT = 0.755;
  const RAIL_OUT = 0.815;
  const PIN_H = 0.38;
  const BALL_R = 0.1085;
  const LANE_END = 19.45;
  const DECK_START = 17.82;

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function lerp(a, b, k) { return a + (b - a) * k; }
  function easeOutCubic(k) { return 1 - Math.pow(1 - k, 3); }
  function easeOutBack(k) { const c = 1.70158; return 1 + (c + 1) * Math.pow(k - 1, 3) + c * Math.pow(k - 1, 2); }

  // deterministic pseudo random
  function seeded(seed) {
    let s = seed >>> 0;
    return function () { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  }
  const LCG = seeded(20261223);

  const WOOD_LANE = ['#e2ac63', '#d9a259', '#cf9850', '#e6b36c', '#d6a05a', '#cd964e', '#dfa95f', '#d49c54', '#ca924c', '#e4b067'];
  const WOOD_APPROACH = ['#b3833f', '#aa7a3a', '#a17135', '#b68843', '#aa7c3c', '#9e6f33', '#b2823e'];

  const STYLE_PRESETS = {
    strike: { c1: '#fff6c2', c2: '#ffd23f', c3: '#ff7a1a', glow: '#ff3da6', subBg: 'rgba(40,6,40,.72)' },
    big: { c1: '#fff2b0', c2: '#ffb62e', c3: '#ff2f8e', glow: '#ff2f8e', subBg: 'rgba(46,4,54,.78)' },
    spare: { c1: '#e8fdff', c2: '#4fe8ff', c3: '#2a7bff', glow: '#22e3ff', subBg: 'rgba(4,22,46,.72)' },
    cool: { c1: '#dfe6ff', c2: '#95a6d8', c3: '#5a6a9c', glow: '#6b7dff', subBg: 'rgba(10,14,34,.72)' },
    win: { c1: '#fff8d6', c2: '#ffd84a', c3: '#ff8a2a', glow: '#ffd84a', subBg: 'rgba(40,22,4,.78)' },
    lose: { c1: '#dfe4f2', c2: '#9aa6c4', c3: '#5b6788', glow: '#8a96c0', subBg: 'rgba(12,14,32,.78)' },
    clear: { c1: '#eaffef', c2: '#6bffb0', c3: '#1ec8a0', glow: '#4dffc4', subBg: 'rgba(4,34,28,.75)' }
  };

  class StrikeRenderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.W = 0; this.H = 0; this.dpr = 1; this.baseS = 300;
      this.bgLayer = document.createElement('canvas');
      this.bgKey = '';
      this.view = { zoom: 1, camX: 0, panY: 0, tZoom: 1, tCamX: 0, tPanY: 0 };
      this.pinSprite = null;
      this.time = 0;
      this.particles = [];
      this.banner = null;
      this.flashA = 0; this.flashColor = '#fff';
      this.shake = 0;
      this.attractT = 0;
      this.attract = false;
      this.neonPhase = 0;
      this._buildPinSprite();
    }

    resize() {
      const rect = this.canvas.getBoundingClientRect();
      const W = Math.max(300, Math.round(rect.width || window.innerWidth));
      const H = Math.max(420, Math.round(rect.height || window.innerHeight));
      const dpr = Math.min(2.5, window.devicePixelRatio || 1);
      if (W === this.W && H === this.H && dpr === this.dpr) return;
      this.W = W; this.H = H; this.dpr = dpr;
      this.canvas.width = Math.round(W * dpr);
      this.canvas.height = Math.round(H * dpr);
      this.baseS = Math.min(W * 0.70, H * 0.98);
      this.bgKey = '';
      this._dust = null;
    }

    /* ---------------- projection ---------------- */
    ds(z) { return 1 / (1 + (z + ZREF) * PERSP); }
    // visual depth stretch for the pin deck zone so the 10-pin triangle reads clearly
    vz(z) {
      const Z0 = 16.5;
      if (z <= Z0) return z;
      const d = z - Z0;
      return z + 2.6 * (d - (1 - Math.exp(-2.2 * d)) / 2.2);
    }
    get S() { return this.baseS * this.view.zoom; }
    get horizonY() { return this.H * 0.085 + this.view.panY; }
    get K() { return (this.H * 0.715) / this.ds(0); }
    proj(x, y, z) {
      const d = this.ds(this.vz(z));
      const s = this.S * d;
      return {
        x: this.W * 0.5 + (x - this.view.camX) * s,
        y: this.horizonY + this.K * d - y * s,
        s: s, d: d
      };
    }
    pxPerM(z) { return this.S * this.ds(this.vz(z)); }

    setViewTarget(zoom, camX, panY) {
      this.view.tZoom = zoom;
      this.view.tCamX = camX || 0;
      this.view.tPanY = panY == null ? this.view.tPanY : panY;
    }
    snapView() {
      this.view.zoom = this.view.tZoom;
      this.view.camX = this.view.tCamX;
      this.view.panY = this.view.tPanY;
    }

    /* ---------------- pin sprite ---------------- */
    _buildPinSprite() {
      const PW = 240, PH = 480;
      const c = document.createElement('canvas');
      c.width = PW; c.height = PH;
      const g = c.getContext('2d');
      // right side profile (x, y) from top centre, clockwise
      const pts = [
        [120, 14], [140, 18], [154, 34], [161, 58], [161, 82], [147, 112], [138, 140], [141, 166],
        [155, 194], [174, 232], [181, 292], [181, 348], [172, 402], [156, 440], [138, 463], [120, 470]
      ];
      const left = pts.slice(1, -1).reverse().map(function (p) { return [240 - p[0], p[1]]; });
      const all = pts.concat(left);
      g.beginPath();
      g.moveTo(all[0][0], all[0][1]);
      for (let i = 1; i < all.length - 1; i++) {
        const mx = (all[i][0] + all[i + 1][0]) / 2;
        const my = (all[i][1] + all[i + 1][1]) / 2;
        g.quadraticCurveTo(all[i][0], all[i][1], mx, my);
      }
      const last = all[all.length - 1];
      g.lineTo(last[0], last[1]);
      g.closePath();
      const pinPath = new Path2D();
      // rebuild path into Path2D for clipping
      pinPath.moveTo(all[0][0], all[0][1]);
      for (let i = 1; i < all.length - 1; i++) {
        const mx = (all[i][0] + all[i + 1][0]) / 2;
        const my = (all[i][1] + all[i + 1][1]) / 2;
        pinPath.quadraticCurveTo(all[i][0], all[i][1], mx, my);
      }
      pinPath.lineTo(last[0], last[1]);
      pinPath.closePath();

      // base white glossy gradient
      const grad = g.createLinearGradient(58, 0, 182, 0);
      grad.addColorStop(0.0, '#7f8398');
      grad.addColorStop(0.10, '#c2c6d6');
      grad.addColorStop(0.28, '#ffffff');
      grad.addColorStop(0.50, '#f7f8fd');
      grad.addColorStop(0.72, '#d6dae8');
      grad.addColorStop(0.90, '#a2a6bc');
      grad.addColorStop(1.0, '#73778d');
      g.fillStyle = grad;
      g.fill(pinPath);

      g.save();
      g.clip(pinPath);
      // vertical ambient shading
      const vg = g.createLinearGradient(0, 0, 0, PH);
      vg.addColorStop(0, 'rgba(255,255,255,0.30)');
      vg.addColorStop(0.28, 'rgba(255,255,255,0.0)');
      vg.addColorStop(0.72, 'rgba(40,28,80,0.06)');
      vg.addColorStop(1, 'rgba(24,14,56,0.42)');
      g.fillStyle = vg;
      g.fillRect(0, 0, PW, PH);

      // soft specular streak down the left shoulder / belly
      const sg = g.createLinearGradient(80, 0, 118, 0);
      sg.addColorStop(0, 'rgba(255,255,255,0)');
      sg.addColorStop(0.45, 'rgba(255,255,255,0.75)');
      sg.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = sg;
      g.beginPath();
      g.ellipse(96, 250, 13, 150, 0.02, 0, TAU);
      g.fill();

      // red neck stripes (two classic bands)
      function stripe(y0, y1) {
        const rg = g.createLinearGradient(70, 0, 170, 0);
        rg.addColorStop(0, '#6e0a1e');
        rg.addColorStop(0.18, '#c41432');
        rg.addColorStop(0.42, '#ff4a64');
        rg.addColorStop(0.62, '#e01b3c');
        rg.addColorStop(0.86, '#a80f29');
        rg.addColorStop(1, '#5c0718');
        g.fillStyle = rg;
        g.beginPath();
        g.moveTo(60, y0 + 5);
        g.quadraticCurveTo(120, y0 - 7, 180, y0 + 5);
        g.lineTo(180, y1 + 5);
        g.quadraticCurveTo(120, y1 - 7, 60, y1 + 5);
        g.closePath();
        g.fill();
        g.fillStyle = 'rgba(255,255,255,0.22)';
        g.beginPath();
        g.ellipse(100, (y0 + y1) / 2, 9, (y1 - y0) * 0.34, 0, 0, TAU);
        g.fill();
      }
      stripe(104, 126);
      stripe(140, 162);

      // subtle side shadow near the base
      const bg = g.createLinearGradient(0, 400, 0, 480);
      bg.addColorStop(0, 'rgba(10,6,30,0)');
      bg.addColorStop(1, 'rgba(10,6,30,0.55)');
      g.fillStyle = bg;
      g.fillRect(0, 400, PW, 80);
      g.restore();

      // crisp rim outline
      g.lineWidth = 3;
      g.strokeStyle = 'rgba(22,14,52,0.50)';
      g.stroke(pinPath);
      // inner bright rim top left
      g.lineWidth = 1.5;
      g.strokeStyle = 'rgba(255,255,255,0.35)';
      g.stroke(pinPath);

      this.pinSprite = c;
    }

    /* ---------------- background ---------------- */
    _drawBackground(ctx, hideSign, staticMode) {
      const W = this.W, H = this.H, t = staticMode ? 5.2 : this.time;
      const hy = this.horizonY;
      const pinBaseY = this.proj(0, 0, 18.4).y;
      const g = ctx.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, '#05041a');
      g.addColorStop(0.22, '#120a33');
      g.addColorStop(0.44, '#2a0f4e');
      g.addColorStop(0.62, '#160a30');
      g.addColorStop(1, '#05030f');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);

      // big arena glow behind the pin deck
      const gy = pinBaseY - (pinBaseY - hy) * 0.25;
      let rg = ctx.createRadialGradient(W * 0.5, gy, 10, W * 0.5, gy, W * 0.72);
      rg.addColorStop(0, 'rgba(255,90,190,0.34)');
      rg.addColorStop(0.35, 'rgba(130,70,255,0.22)');
      rg.addColorStop(0.7, 'rgba(40,20,110,0.10)');
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = rg;
      ctx.fillRect(0, 0, W, H);

      // side neon wash
      let sg = ctx.createRadialGradient(-W * 0.1, H * 0.44, 10, -W * 0.1, H * 0.44, W * 0.55);
      sg.addColorStop(0, 'rgba(255,61,166,0.22)');
      sg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = sg; ctx.fillRect(0, 0, W, H * 0.8);
      sg = ctx.createRadialGradient(W * 1.1, H * 0.44, 10, W * 1.1, H * 0.44, W * 0.55);
      sg.addColorStop(0, 'rgba(34,227,255,0.20)');
      sg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = sg; ctx.fillRect(0, 0, W, H * 0.8);

      // ceiling spotlight beams
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 5; i++) {
        const bx = W * (0.1 + i * 0.2) + Math.sin(t * 0.3 + i) * 6;
        const bw = W * 0.045;
        const tx = W * 0.5 + (i - 2) * W * 0.14;
        const beam = ctx.createLinearGradient(0, 0, 0, pinBaseY);
        beam.addColorStop(0, i % 2 ? 'rgba(120,225,255,0.13)' : 'rgba(255,120,210,0.11)');
        beam.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = beam;
        ctx.beginPath();
        ctx.moveTo(bx - bw, 0);
        ctx.lineTo(bx + bw, 0);
        ctx.lineTo(tx + W * 0.10, pinBaseY);
        ctx.lineTo(tx - W * 0.10, pinBaseY);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();

      // marquee bulbs arc (always)
      const size = Math.min(W * 0.125, H * 0.082);
      const signY = hy + (pinBaseY - hy) * 0.30;
      if (!hideSign) {
      // neon marquee sign on the back wall
      ctx.save();
      ctx.translate(W * 0.5, signY);
      ctx.rotate(-0.035);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '900 italic ' + size + 'px "Arial Black", "Pretendard", "Noto Sans KR", "Noto Sans JP", sans-serif';
      const flick = 0.86 + 0.14 * Math.sin(t * 9.7) * Math.sin(t * 3.1 + 1.2);
      ctx.shadowColor = 'rgba(255,61,166,' + (0.95 * flick) + ')';
      ctx.shadowBlur = size * 0.55;
      ctx.lineWidth = Math.max(2, size * 0.09);
      ctx.strokeStyle = 'rgba(255,80,190,' + (0.85 * flick) + ')';
      ctx.strokeText('STRIKE ON', 0, 0);
      ctx.shadowColor = 'rgba(34,227,255,0.9)';
      ctx.shadowBlur = size * 0.22;
      const tg = ctx.createLinearGradient(0, -size * 0.5, 0, size * 0.5);
      tg.addColorStop(0, '#fffbe0');
      tg.addColorStop(0.45, '#ffd23f');
      tg.addColorStop(1, '#ff7a3c');
      ctx.fillStyle = tg;
      ctx.fillText('STRIKE ON', 0, 0);
      // underline neon bar
      ctx.shadowColor = 'rgba(34,227,255,0.95)';
      ctx.shadowBlur = 14;
      ctx.fillStyle = 'rgba(120,240,255,0.85)';
      const bw2 = size * 4.6;
      ctx.beginPath();
      ctx.roundRect(-bw2 / 2, size * 0.72, bw2, Math.max(2, size * 0.07), 4);
      ctx.fill();
      ctx.restore();

      }
      // marquee bulbs arc
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const bulbs = 13;
      for (let i = 0; i < bulbs; i++) {
        const k = i / (bulbs - 1);
        const bx = W * (0.14 + k * 0.72);
        const arc = Math.sin(k * Math.PI);
        const by = signY - size * 1.05 - arc * size * 0.42;
        const on = 0.55 + 0.45 * Math.sin(t * 5 - i * 0.6);
        const col = i % 2 ? '255,90,190' : '90,230,255';
        ctx.fillStyle = 'rgba(' + col + ',' + (0.35 + 0.55 * on) + ')';
        ctx.shadowColor = 'rgba(' + col + ',0.9)';
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.arc(bx, by, Math.max(1.8, size * 0.055), 0, TAU);
        ctx.fill();
      }
      ctx.restore();

      // twinkling dust motes
      if (!this._dust) {
        const r = seeded(777);
        this._dust = [];
        for (let i = 0; i < 42; i++) this._dust.push({ x: r(), y: r() * 0.55, r: 0.6 + r() * 1.4, ph: r() * TAU, sp: 0.5 + r() });
      }
      ctx.save();
      for (let i = 0; i < this._dust.length; i++) {
        const d = this._dust[i];
        const a = 0.18 + 0.28 * (0.5 + 0.5 * Math.sin(t * d.sp * 2 + d.ph));
        ctx.fillStyle = 'rgba(220,230,255,' + a + ')';
        ctx.beginPath();
        ctx.arc(d.x * W, hy * 0.5 + d.y * (pinBaseY - hy * 0.5) * 1.05, d.r, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
    }

    /* ---------------- cached backdrop (background + world + vignette) ---------------- */
    _ensureBackdrop() {
      const v = this.view;
      const key = this.W + '|' + this.H + '|' + this.dpr + '|' + v.zoom.toFixed(2) + '|' + v.camX.toFixed(2) + '|' + v.panY.toFixed(0) + '|' + (this.attract ? 'a' : 'g');
      if (key === this.bgKey) return;
      this.bgKey = key;
      const dpr = this.dpr, W = this.W, H = this.H;
      const bc = this.bgLayer;
      if (bc.width !== Math.round(W * dpr) || bc.height !== Math.round(H * dpr)) {
        bc.width = Math.round(W * dpr);
        bc.height = Math.round(H * dpr);
      }
      const c = bc.getContext('2d');
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.clearRect(0, 0, W, H);
      this._drawBackground(c, this.attract, true);
      this._paintWorld(c);
      // vignette baked in
      const vg = c.createRadialGradient(W / 2, H * 0.42, Math.min(W, H) * 0.36, W / 2, H * 0.5, Math.max(W, H) * 0.78);
      vg.addColorStop(0, 'rgba(0,0,0,0)');
      vg.addColorStop(1, 'rgba(0,0,6,0.52)');
      c.fillStyle = vg;
      c.fillRect(0, 0, W, H);
    }

    _paintWorld(c) {
      const W = this.W, H = this.H;
      const view = this.view;
      const S = this.S;
      const P = (x, y, z) => this.proj(x, y, z);
      const quad = (a, b, d, e, fill) => {
        c.beginPath();
        c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.lineTo(d.x, d.y); c.lineTo(e.x, e.y);
        c.closePath();
        c.fillStyle = fill;
        c.fill();
      };

      // --- dark carpet floor around the lane ---
      quad(P(-3.2, 0, -3.2), P(3.2, 0, -3.2), P(3.2, 0, 20.8), P(-3.2, 0, 20.8), '#0b0820');
      // subtle carpet glow near lane
      const cg = c.createLinearGradient(0, P(0, 0, 20).y, 0, P(0, 0, 0).y);
      cg.addColorStop(0, 'rgba(60,30,120,0.30)');
      cg.addColorStop(1, 'rgba(20,10,50,0.05)');
      quad(P(-2.2, 0, -3), P(2.2, 0, -3), P(2.2, 0, 20.5), P(-2.2, 0, 20.5), cg);

      const BOARDS = 39;
      const bw = (LANE_HALF * 2) / BOARDS; // 0.02703 m
      const rnd = seeded(424242);

      // --- approach boards (z -3.0 .. 0) ---
      for (let i = 0; i < BOARDS; i++) {
        const x0 = -LANE_HALF + i * bw;
        const x1 = x0 + bw;
        const col = WOOD_APPROACH[Math.floor(rnd() * WOOD_APPROACH.length)];
        quad(P(x0, 0, -3.0), P(x1, 0, -3.0), P(x1, 0, 0), P(x0, 0, 0), col);
        // board seam
        c.strokeStyle = 'rgba(50,24,6,0.35)';
        c.lineWidth = 1;
        c.beginPath();
        const a = P(x0, 0, -3.0), b = P(x0, 0, 0);
        c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
      }
      // approach dark gradient + sheen
      let ag = c.createLinearGradient(0, P(0, 0, 0).y, 0, P(0, 0, -3).y);
      ag.addColorStop(0, 'rgba(10,4,24,0.05)');
      ag.addColorStop(1, 'rgba(8,3,20,0.55)');
      quad(P(-LANE_HALF, 0, -3.0), P(LANE_HALF, 0, -3.0), P(LANE_HALF, 0, 0), P(-LANE_HALF, 0, 0), ag);

      // --- lane boards (z 0 .. LANE_END) ---
      for (let i = 0; i < BOARDS; i++) {
        const x0 = -LANE_HALF + i * bw;
        const x1 = x0 + bw;
        const col = WOOD_LANE[Math.floor(rnd() * WOOD_LANE.length)];
        quad(P(x0, 0, 0), P(x1, 0, 0), P(x1, 0, LANE_END), P(x0, 0, LANE_END), col);
        c.strokeStyle = 'rgba(70,36,10,0.30)';
        c.lineWidth = 1;
        c.beginPath();
        const a = P(x0, 0, 0), b = P(x0, 0, LANE_END);
        c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
        // wood grain streaks (2 per board)
        for (let k = 0; k < 2; k++) {
          const gx = x0 + bw * (0.25 + 0.5 * rnd());
          const za = rnd() * 3, zb = LANE_END - rnd() * 3;
          const g1 = P(gx, 0, za), g2 = P(gx, 0, zb);
          c.strokeStyle = k === 0 ? 'rgba(96,52,14,0.20)' : 'rgba(255,228,170,0.13)';
          c.lineWidth = 1;
          c.beginPath();
          c.moveTo(g1.x, g1.y); c.lineTo(g2.x, g2.y); c.stroke();
        }
      }

      // --- lane oil sheen & neon reflection ---
      const lg = c.createLinearGradient(0, P(0, 0, LANE_END).y, 0, P(0, 0, 0).y);
      lg.addColorStop(0.0, 'rgba(255,215,170,0.12)');
      lg.addColorStop(0.16, 'rgba(255,235,205,0.05)');
      lg.addColorStop(0.40, 'rgba(255,255,255,0.16)');
      lg.addColorStop(0.68, 'rgba(255,255,255,0.06)');
      lg.addColorStop(1.0, 'rgba(6,2,18,0.24)');
      quad(P(-LANE_HALF, 0, 0), P(LANE_HALF, 0, 0), P(LANE_HALF, 0, LANE_END), P(-LANE_HALF, 0, LANE_END), lg);

      // long glossy streak reflections inside the lane
      function streak(x0, x1, z0, z1, col) {
        quad(P(x0, 0, z0), P(x1, 0, z0), P(x1, 0, z1), P(x0, 0, z1), col);
      }
      streak(-0.38, -0.30, 2.2, 16.8, 'rgba(255,255,255,0.075)');
      streak(-0.22, -0.19, 3.5, 15.2, 'rgba(255,255,255,0.055)');
      streak(0.24, 0.31, 2.8, 16.2, 'rgba(140,235,255,0.075)');
      streak(0.37, 0.42, 4.2, 14.0, 'rgba(255,120,210,0.06)');

      // pin deck (darker, glossy, with edge line)
      quad(P(-LANE_HALF, 0, DECK_START), P(LANE_HALF, 0, DECK_START), P(LANE_HALF, 0, LANE_END), P(-LANE_HALF, 0, LANE_END), 'rgba(20,8,44,0.26)');
      {
        const d1 = P(-LANE_HALF, 0, DECK_START), d2 = P(LANE_HALF, 0, DECK_START);
        c.strokeStyle = 'rgba(255,220,140,0.35)';
        c.lineWidth = 1.5;
        c.beginPath(); c.moveTo(d1.x, d1.y); c.lineTo(d2.x, d2.y); c.stroke();
      }

      if (!this.attract) {
        // pit behind the deck
        quad(P(-0.95, 0, LANE_END), P(0.95, 0, LANE_END), P(0.95, 0, 20.9), P(-0.95, 0, 20.9), '#04030c');
        // pit back cushion
        quad(P(-0.9, 0, 20.7), P(0.9, 0, 20.7), P(0.9, 0.55, 20.7), P(-0.9, 0.55, 20.7), 'rgba(26,18,66,0.9)');
        const c1 = P(-0.9, 0.55, 20.7), c2 = P(0.9, 0.55, 20.7);
        c.strokeStyle = 'rgba(255,90,190,0.45)';
        c.lineWidth = 2;
        c.beginPath(); c.moveTo(c1.x, c1.y); c.lineTo(c2.x, c2.y); c.stroke();
      }

      // --- gutters ---
      [-1, 1].forEach((side) => {
        const xi = side * LANE_HALF, xo = side * GUTTER_OUT;
        const a = P(xi, 0, 0), b = P(xo, 0, 0), d = P(xo, 0, LANE_END), e = P(xi, 0, LANE_END);
        const gg = c.createLinearGradient(a.x, a.y, b.x, b.y);
        gg.addColorStop(0, '#0a0e22');
        gg.addColorStop(0.35, '#1a2246');
        gg.addColorStop(0.65, '#2a3566');
        gg.addColorStop(1, '#10162f');
        quad(a, b, d, e, gg);
        // inner shadow strip
        quad(P(xi, 0, 0), P(xi + side * 0.045, 0, 0), P(xi + side * 0.045, 0, LANE_END), P(xi, 0, LANE_END), 'rgba(0,0,0,0.45)');
        // glossy highlight
        const h1 = P(xi + side * 0.17, 0, 0.5), h2 = P(xi + side * 0.17, 0, LANE_END - 0.4);
        c.strokeStyle = 'rgba(160,190,255,0.30)';
        c.lineWidth = 2;
        c.beginPath(); c.moveTo(h1.x, h1.y); c.lineTo(h2.x, h2.y); c.stroke();
        // gutter end wall
        quad(P(xi, 0, LANE_END), P(xo, 0, LANE_END), P(xo, 0.06, LANE_END), P(xi, 0.06, LANE_END), '#0a0d1d');
      });

      // --- outer rails with neon LED tubes ---
      [-1, 1].forEach((side) => {
        const xi = side * GUTTER_OUT, xo = side * RAIL_OUT;
        const neon = side < 0 ? '#ff3da6' : '#22e3ff';
        // side face
        quad(P(xi, 0, 0), P(xi, 0, LANE_END), P(xi, 0.05, LANE_END), P(xi, 0.05, 0), '#090c1c');
        // top face
        const t1 = P(xi, 0.05, 0), t2 = P(xo, 0.05, 0), t3 = P(xo, 0.05, LANE_END), t4 = P(xi, 0.05, LANE_END);
        const rg = c.createLinearGradient(t1.x, t1.y, t2.x, t2.y);
        rg.addColorStop(0, '#1c2447');
        rg.addColorStop(1, '#2f3b6e');
        quad(t1, t2, t3, t4, rg);
        // neon tube
        const n1 = P(side * (GUTTER_OUT + 0.022), 0.056, 0.1), n2 = P(side * (GUTTER_OUT + 0.022), 0.056, LANE_END - 0.1);
        c.save();
        c.shadowColor = neon;
        c.shadowBlur = 18;
        c.strokeStyle = neon;
        c.lineWidth = 3.2;
        c.lineCap = 'round';
        c.beginPath(); c.moveTo(n1.x, n1.y); c.lineTo(n2.x, n2.y); c.stroke();
        c.shadowBlur = 6;
        c.strokeStyle = 'rgba(255,255,255,0.85)';
        c.lineWidth = 1.1;
        c.beginPath(); c.moveTo(n1.x, n1.y); c.lineTo(n2.x, n2.y); c.stroke();
        c.restore();
      });

      // --- foul line ---
      quad(P(-LANE_HALF, 0, -0.025), P(LANE_HALF, 0, -0.025), P(LANE_HALF, 0, 0.025), P(-LANE_HALF, 0, 0.025), '#ef4553');
      {
        const f1 = P(-LANE_HALF, 0, 0.025), f2 = P(LANE_HALF, 0, 0.025);
        c.strokeStyle = 'rgba(255,180,190,0.55)';
        c.lineWidth = 1.5;
        c.beginPath(); c.moveTo(f1.x, f1.y); c.lineTo(f2.x, f2.y); c.stroke();
      }

      // --- approach dots ---
      [-0.36, -0.18, 0, 0.18, 0.36].forEach((dx) => {
        const p = P(dx, 0, -0.82);
        c.fillStyle = 'rgba(56,30,10,0.85)';
        c.beginPath();
        c.ellipse(p.x, p.y, p.s * 0.024, p.s * 0.011, 0, 0, TAU);
        c.fill();
      });

      // --- 7 lane arrows (aiming arrows) ---
      const offs = [0, 0.135, 0.27, 0.405];
      for (let k = 0; k < 4; k++) {
        for (const sgn of (k === 0 ? [1] : [-1, 1])) {
          const ax = offs[k] * sgn;
          const az = 4.62 - k * 0.26;
          const hl = 0.30, hw = 0.034;
          const tip = P(ax, 0, az + hl);
          const rb = P(ax + hw, 0, az - hl);
          const notch = P(ax, 0, az - hl + 0.14);
          const lb = P(ax - hw, 0, az - hl);
          c.beginPath();
          c.moveTo(tip.x, tip.y); c.lineTo(rb.x, rb.y); c.lineTo(notch.x, notch.y); c.lineTo(lb.x, lb.y);
          c.closePath();
          c.fillStyle = 'rgba(58,32,12,0.82)';
          c.fill();
          c.strokeStyle = 'rgba(255,214,140,0.35)';
          c.lineWidth = 1;
          c.stroke();
        }
      }

      // --- pinsetter masking hood above the deck ---
      if (!this.attract) {
        const yb = 0.46, yt = 0.70, zf = 19.95;
        const bl = P(-0.95, yb, zf), br = P(0.95, yb, zf), tr = P(0.95, yt, zf), tl = P(-0.95, yt, zf);
        const hg = c.createLinearGradient(0, tr.y, 0, bl.y);
        hg.addColorStop(0, 'rgba(16,12,44,0.96)');
        hg.addColorStop(1, 'rgba(38,24,86,0.96)');
        quad(bl, br, tr, tl, hg);
        // neon underline
        c.save();
        c.shadowColor = 'rgba(120,240,255,0.9)';
        c.shadowBlur = 12;
        c.strokeStyle = 'rgba(150,245,255,0.9)';
        c.lineWidth = 2.4;
        c.beginPath(); c.moveTo(bl.x + 6, bl.y); c.lineTo(br.x - 6, br.y); c.stroke();
        c.restore();
        // tiny hull lights
        for (let i = 0; i < 5; i++) {
          const k = (i + 0.5) / 5;
          const px = lerp(bl.x, br.x, k), py = lerp(bl.y, tl.y, 0.55);
          c.fillStyle = i % 2 ? 'rgba(255,120,210,0.85)' : 'rgba(130,240,255,0.85)';
          c.beginPath(); c.arc(px, py, 1.8, 0, TAU); c.fill();
        }
      }

      // vignette on the layer bottom (approach fades into dark)
      const vg = c.createLinearGradient(0, H * 0.72, 0, H);
      vg.addColorStop(0, 'rgba(4,2,12,0)');
      vg.addColorStop(1, 'rgba(4,2,12,0.82)');
      c.fillStyle = vg;
      c.fillRect(0, H * 0.72, W, H * 0.28);
    }

    /* ---------------- ball drawing (shared with UI previews) ---------------- */
    static drawBall(ctx, cx, cy, R, def, roll, spin, opts) {
      opts = opts || {};
      const col = def.colors;
      const silhouette = !!opts.silhouette;
      ctx.save();
      ctx.translate(cx, cy);
      if (R < 3) { ctx.restore(); return; }

      if (silhouette) {
        ctx.beginPath(); ctx.arc(0, 0, R, 0, TAU);
        const sg = ctx.createRadialGradient(-R * 0.3, -R * 0.35, R * 0.1, 0, 0, R);
        sg.addColorStop(0, '#2a2a4a'); sg.addColorStop(1, '#0a0a18');
        ctx.fillStyle = sg; ctx.fill();
        ctx.strokeStyle = 'rgba(140,150,210,0.25)'; ctx.lineWidth = Math.max(1, R * 0.04); ctx.stroke();
        // lock-ish highlight
        ctx.globalAlpha = 0.25;
        ctx.beginPath(); ctx.ellipse(-R * 0.32, -R * 0.4, R * 0.32, R * 0.2, -0.5, 0, TAU);
        ctx.fillStyle = '#8f96c8'; ctx.fill();
        ctx.restore();
        return;
      }

      // outer glow
      if (opts.glow !== false) {
        ctx.save();
        ctx.shadowColor = col.glow || col.accent;
        ctx.shadowBlur = R * 0.55;
        ctx.beginPath(); ctx.arc(0, 0, R * 0.98, 0, TAU);
        ctx.fillStyle = col.base; ctx.fill();
        ctx.restore();
      }

      // base sphere
      const g = ctx.createRadialGradient(-R * 0.36, -R * 0.42, R * 0.05, 0, 0, R * 1.08);
      g.addColorStop(0.0, col.light);
      g.addColorStop(0.26, col.mid);
      g.addColorStop(0.70, col.base);
      g.addColorStop(1.0, '#02020a');
      ctx.beginPath(); ctx.arc(0, 0, R, 0, TAU);
      ctx.fillStyle = g; ctx.fill();

      // pattern inside the clip
      ctx.save();
      ctx.beginPath(); ctx.arc(0, 0, R, 0, TAU); ctx.clip();
      ctx.rotate(roll || 0);

      if (def.pattern === 'classic') {
        // dark marble + gold pinstripes
        ctx.strokeStyle = 'rgba(255,206,92,0.85)';
        ctx.lineWidth = R * 0.09;
        ctx.lineCap = 'round';
        ctx.beginPath(); ctx.arc(-R * 0.9, R * 0.1, R * 1.45, -0.55, 0.25); ctx.stroke();
        ctx.beginPath(); ctx.arc(-R * 0.9, R * 0.1, R * 1.62, -0.52, 0.2); ctx.stroke();
        ctx.strokeStyle = 'rgba(120,140,200,0.35)';
        ctx.lineWidth = R * 0.16;
        ctx.beginPath(); ctx.arc(R * 0.75, R * 0.6, R * 1.15, 2.7, 3.9); ctx.stroke();
      } else if (def.pattern === 'swirl') {
        // neon pink swirl with cyan ribbon
        ctx.lineCap = 'round';
        ctx.strokeStyle = col.accent2 || '#ff6fc4';
        ctx.lineWidth = R * 0.34;
        ctx.beginPath(); ctx.arc(-R * 0.2, R * 0.9, R * 1.2, -2.0, -0.35); ctx.stroke();
        ctx.strokeStyle = col.accent || '#22e3ff';
        ctx.lineWidth = R * 0.11;
        ctx.beginPath(); ctx.arc(-R * 0.25, R * 0.95, R * 1.38, -1.9, -0.3); ctx.stroke();
        ctx.strokeStyle = 'rgba(255,255,255,0.55)';
        ctx.lineWidth = R * 0.07;
        ctx.beginPath(); ctx.arc(R * 0.5, -R * 0.7, R * 1.0, 1.3, 2.4); ctx.stroke();
      } else if (def.pattern === 'galaxy') {
        const r = seeded(9911);
        const ng = ctx.createRadialGradient(-R * 0.3, R * 0.1, 2, 0, 0, R * 1.2);
        ng.addColorStop(0, 'rgba(255,123,229,0.75)');
        ng.addColorStop(0.35, 'rgba(120,70,255,0.45)');
        ng.addColorStop(1, 'rgba(10,4,40,0)');
        ctx.fillStyle = ng; ctx.fillRect(-R, -R, R * 2, R * 2);
        for (let i = 0; i < 26; i++) {
          const a = r() * TAU, d = Math.sqrt(r()) * R * 0.92;
          const sz = R * (0.02 + r() * 0.05);
          ctx.fillStyle = r() > 0.72 ? 'rgba(130,225,255,0.95)' : 'rgba(255,255,255,0.9)';
          ctx.beginPath(); ctx.arc(Math.cos(a) * d, Math.sin(a) * d, sz, 0, TAU); ctx.fill();
        }
        ctx.strokeStyle = 'rgba(200,160,255,0.35)';
        ctx.lineWidth = R * 0.12;
        ctx.beginPath(); ctx.arc(0, R * 0.9, R * 1.3, -2.2, -0.6); ctx.stroke();
      } else if (def.pattern === 'flame') {
        const flame = (ox, oy, sc) => {
          ctx.beginPath();
          ctx.moveTo(ox - R * 0.28 * sc, oy);
          ctx.quadraticCurveTo(ox - R * 0.42 * sc, oy - R * 0.55 * sc, ox - R * 0.05 * sc, oy - R * 0.95 * sc);
          ctx.quadraticCurveTo(ox + R * 0.02 * sc, oy - R * 0.5 * sc, ox + R * 0.22 * sc, oy - R * 0.62 * sc);
          ctx.quadraticCurveTo(ox + R * 0.36 * sc, oy - R * 0.2 * sc, ox + R * 0.26 * sc, oy);
          ctx.closePath();
          ctx.fill();
        };
        ctx.fillStyle = 'rgba(255,59,31,0.85)';
        flame(-R * 0.35, R * 0.95, 1.5); flame(R * 0.45, R * 0.85, 1.3);
        ctx.fillStyle = 'rgba(255,180,50,0.85)';
        flame(-R * 0.28, R * 0.95, 1.0); flame(R * 0.5, R * 0.9, 0.9);
        ctx.fillStyle = 'rgba(255,250,200,0.9)';
        flame(-R * 0.2, R * 0.97, 0.55); flame(R * 0.55, R * 0.92, 0.5);
      } else if (def.pattern === 'ice') {
        ctx.fillStyle = 'rgba(255,255,255,0.30)';
        for (let i = 0; i < 6; i++) {
          const a = i * (TAU / 6) + 0.25;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(Math.cos(a) * R * 1.1, Math.sin(a) * R * 1.1);
          ctx.lineTo(Math.cos(a + 0.54) * R * 1.1, Math.sin(a + 0.54) * R * 1.1);
          ctx.closePath();
          ctx.globalAlpha = i % 2 ? 0.34 : 0.14;
          ctx.fill();
        }
        ctx.globalAlpha = 1;
        ctx.strokeStyle = 'rgba(255,255,255,0.8)';
        ctx.lineWidth = R * 0.05;
        for (let i = 0; i < 5; i++) {
          const a = i * 1.31;
          ctx.beginPath();
          ctx.moveTo(Math.cos(a) * R * 0.15, Math.sin(a) * R * 0.15);
          ctx.lineTo(Math.cos(a + 0.3) * R * 0.62, Math.sin(a + 0.3) * R * 0.62);
          ctx.lineTo(Math.cos(a + 0.18) * R * 0.95, Math.sin(a + 0.18) * R * 0.95);
          ctx.stroke();
        }
      } else if (def.pattern === 'rainbow') {
        ctx.lineCap = 'round';
        const cols = ['#ff3d6e', '#ff9a2e', '#ffe45c', '#4dff9a', '#3cc8ff', '#9a6bff', '#ff5ad2'];
        for (let i = 0; i < cols.length; i++) {
          ctx.strokeStyle = cols[i];
          ctx.globalAlpha = 0.82;
          ctx.lineWidth = R * 0.16;
          ctx.beginPath();
          ctx.arc(-R * 0.15, R * 1.05, R * (1.72 - i * 0.085), -2.15, -0.45);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
        ctx.strokeStyle = 'rgba(255,255,255,0.75)';
        ctx.lineWidth = R * 0.06;
        ctx.beginPath(); ctx.arc(-R * 0.15, R * 1.05, R * 1.82, -2.1, -0.5); ctx.stroke();
      }
      ctx.restore();

      // finger holes (orbit with roll)
      const holes = [0, 0.55, -0.55];
      for (let i = 0; i < 3; i++) {
        const a = (spin || 0) + roll * 0.62 + holes[i] - 0.9;
        const hd = R * 0.40;
        const hx = Math.cos(a) * hd - R * 0.05;
        const hy = Math.sin(a) * hd - R * 0.12;
        const hr = R * 0.14;
        const hg = ctx.createRadialGradient(hx - hr * 0.25, hy - hr * 0.25, hr * 0.1, hx, hy, hr);
        hg.addColorStop(0, '#000006');
        hg.addColorStop(0.7, '#0c0c1c');
        hg.addColorStop(1, '#2a2c48');
        ctx.beginPath(); ctx.arc(hx, hy, hr, 0, TAU);
        ctx.fillStyle = hg; ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.16)';
        ctx.lineWidth = Math.max(0.6, R * 0.03);
        ctx.stroke();
      }

      // bottom shading inside sphere
      ctx.save();
      ctx.beginPath(); ctx.arc(0, 0, R, 0, TAU); ctx.clip();
      const bsh = ctx.createRadialGradient(-R * 0.3, -R * 0.36, R * 0.2, 0, 0, R * 1.12);
      bsh.addColorStop(0, 'rgba(0,0,0,0)');
      bsh.addColorStop(0.72, 'rgba(0,0,0,0.12)');
      bsh.addColorStop(1, 'rgba(0,0,0,0.62)');
      ctx.fillStyle = bsh; ctx.fillRect(-R, -R, R * 2, R * 2);
      ctx.restore();

      // glossy highlight
      const hl = ctx.createRadialGradient(-R * 0.38, -R * 0.44, 0, -R * 0.38, -R * 0.44, R * 0.56);
      hl.addColorStop(0, 'rgba(255,255,255,0.92)');
      hl.addColorStop(0.28, 'rgba(255,255,255,0.30)');
      hl.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.save();
      ctx.beginPath(); ctx.ellipse(-R * 0.34, -R * 0.42, R * 0.44, R * 0.28, -0.55, 0, TAU);
      ctx.fillStyle = hl; ctx.fill();
      // sharp specular dot
      ctx.beginPath(); ctx.ellipse(-R * 0.44, -R * 0.5, R * 0.10, R * 0.055, -0.6, 0, TAU);
      ctx.fillStyle = 'rgba(255,255,255,0.95)'; ctx.fill();
      ctx.restore();

      // neon rim light (bottom-right arc)
      ctx.save();
      ctx.beginPath(); ctx.arc(0, 0, R * 0.93, 0.15, 1.25);
      ctx.strokeStyle = col.glow || 'rgba(120,220,255,0.8)';
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = Math.max(1, R * 0.075);
      ctx.lineCap = 'round';
      ctx.shadowColor = col.glow || '#7fe3ff';
      ctx.shadowBlur = R * 0.35;
      ctx.stroke();
      ctx.restore();

      // crisp outline
      ctx.beginPath(); ctx.arc(0, 0, R - 0.5, 0, TAU);
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = Math.max(0.8, R * 0.03);
      ctx.stroke();
      ctx.restore();
    }

    /* ---------------- frame render ---------------- */
    render(scene, dt) {
      dt = dt || 0.016;
      this.time += dt;
      // ease view
      const v = this.view;
      const k = 1 - Math.exp(-dt * 5.5);
      v.zoom += (v.tZoom - v.zoom) * k;
      v.camX += (v.tCamX - v.camX) * k;
      v.panY += (v.tPanY - v.panY) * k;
      // decay shake/flash
      this.shake = Math.max(0, this.shake - dt * 26);
      this.flashA = Math.max(0, this.flashA - dt * 2.6);
      this.updateParticles(dt);

      const ctx = this.ctx;
      const W = this.W, H = this.H;
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      // shake offset
      let shx = 0, shy = 0;
      if (this.shake > 0.05) {
        shx = (Math.random() * 2 - 1) * this.shake;
        shy = (Math.random() * 2 - 1) * this.shake;
      }

      ctx.save();
      ctx.translate(shx, shy);

      this.attract = !!scene.hideSign;
      this._ensureBackdrop();
      ctx.drawImage(this.bgLayer, 0, 0, W, H);
      this._drawTwinkle(ctx);

      // animated neon pulses on the rails
      this._drawNeonPulse(ctx);

      // aim guide (under ball, over lane)
      if (scene.aim && scene.aim.path && scene.aim.path.length > 1) this._drawAimGuide(ctx, scene, dt);

      // ball trail
      if (scene.trail && scene.trail.length) this._drawTrail(ctx, scene.trail, scene.ballDef);

      // drawables sorted far → near
      const list = [];
      if (scene.pins) {
        for (let i = 0; i < scene.pins.length; i++) {
          const p = scene.pins[i];
          if (p.state === 'gone') continue;
          list.push({ kind: 'pin', z: p.z, p: p });
        }
      }
      if (scene.ball && scene.ball.visible !== false) list.push({ kind: 'ball', z: scene.ball.z - 0.001, b: scene.ball });
      list.sort(function (a, b) { return b.z - a.z; });
      for (let i = 0; i < list.length; i++) {
        if (list[i].kind === 'pin') this._drawPin(ctx, list[i].p, scene);
        else this._drawSceneBall(ctx, list[i].b, scene.ballDef, scene);
      }

      // translucent sweep shadow (pinsetter) — subtle dark band over deck while pins clear
      if (scene.sweep && scene.sweep > 0) {
        const p1 = this.proj(-LANE_HALF, 0, 18.9), p2 = this.proj(LANE_HALF, 0, 18.9);
        const hh = p1.s * 0.5;
        ctx.save();
        ctx.globalAlpha = 0.35 * scene.sweep;
        const g = ctx.createLinearGradient(0, p1.y - hh, 0, p1.y);
        g.addColorStop(0, 'rgba(8,6,24,0)');
        g.addColorStop(1, 'rgba(8,6,24,0.9)');
        ctx.fillStyle = g;
        ctx.fillRect(p1.x, p1.y - hh, p2.x - p1.x, hh);
        ctx.restore();
      }

      this._drawParticles(ctx);
      ctx.restore();

      // flash
      if (this.flashA > 0.01) {
        ctx.save();
        ctx.globalAlpha = Math.min(1, this.flashA);
        ctx.fillStyle = this.flashColor;
        ctx.fillRect(0, 0, W, H);
        ctx.restore();
      }

      // banner
      if (this.banner) this._drawBanner(ctx, dt);
    }

    _drawTwinkle(ctx) {
      const W = this.W, H = this.H, t = this.time, hy = this.horizonY;
      const pinBaseY = this.proj(0, 0, 18.4).y;
      const size = Math.min(W * 0.125, H * 0.082);
      const signY = hy + (pinBaseY - hy) * 0.30;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const bulbs = 13;
      for (let i = 0; i < bulbs; i++) {
        const k = i / (bulbs - 1);
        const bx = W * (0.14 + k * 0.72);
        const arc = Math.sin(k * Math.PI);
        const by = signY - size * 1.05 - arc * size * 0.42;
        const on = 0.55 + 0.45 * Math.sin(t * 5 - i * 0.6);
        const col = i % 2 ? '255,90,190' : '90,230,255';
        ctx.fillStyle = 'rgba(' + col + ',' + (0.22 + 0.4 * on) + ')';
        ctx.beginPath();
        ctx.arc(bx, by, Math.max(1.8, size * 0.06), 0, TAU);
        ctx.fill();
      }
      if (this._dust) {
        for (let i = 0; i < this._dust.length; i++) {
          const d = this._dust[i];
          const a = 0.10 + 0.2 * (0.5 + 0.5 * Math.sin(t * d.sp * 2 + d.ph));
          ctx.fillStyle = 'rgba(220,230,255,' + a + ')';
          ctx.beginPath();
          ctx.arc(d.x * W, hy * 0.5 + d.y * (pinBaseY - hy * 0.5) * 1.05, d.r, 0, TAU);
          ctx.fill();
        }
      }
      ctx.restore();
    }

    _drawNeonPulse(ctx) {
      const t = this.time;
      const sides = [-1, 1];
      for (const side of sides) {
        const x = side * (GUTTER_OUT + 0.022);
        const a = this.proj(x, 0.056, 0.1), b = this.proj(x, 0.056, LANE_END - 0.1);
        const pulse = 0.55 + 0.45 * Math.sin(t * 2.6 + (side < 0 ? 0 : Math.PI));
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = side < 0 ? 'rgba(255,61,166,' + (0.20 + 0.2 * pulse) + ')' : 'rgba(34,227,255,' + (0.20 + 0.2 * pulse) + ')';
        ctx.lineWidth = 6;
        ctx.lineCap = 'round';
        ctx.shadowColor = side < 0 ? '#ff3da6' : '#22e3ff';
        ctx.shadowBlur = 20;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
        // travelling spark
        const k = ((t * 0.28 + (side < 0 ? 0 : 0.5)) % 1);
        const px = lerp(a.x, b.x, k), py = lerp(a.y, b.y, k);
        ctx.fillStyle = 'rgba(255,255,255,0.9)';
        ctx.beginPath(); ctx.arc(px, py, Math.max(1.5, 2.2 * (1 - Math.abs(k - 0.5))), 0, TAU); ctx.fill();
        ctx.restore();
      }
    }

    _drawAimGuide(ctx, scene, dt) {
      const path = scene.aim.path;
      const W = this.W;
      ctx.save();
      // dotted glowing guide
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const col = scene.aim.hook != null ? (scene.aim.hook < -0.12 ? '#ff7ad9' : scene.aim.hook > 0.12 ? '#7cf0ff' : '#9df5ff') : '#9df5ff';
      ctx.strokeStyle = col;
      ctx.shadowColor = col;
      ctx.shadowBlur = 14;
      ctx.globalAlpha = 0.9;
      ctx.lineWidth = Math.max(2.2, W * 0.0075);
      ctx.setLineDash([W * 0.024, W * 0.022]);
      ctx.lineDashOffset = -this.time * W * 0.16;
      ctx.beginPath();
      for (let i = 0; i < path.length; i++) {
        const pt = this.proj(path[i].x, 0.015, path[i].z);
        if (i === 0) ctx.moveTo(pt.x, pt.y); else ctx.lineTo(pt.x, pt.y);
      }
      ctx.stroke();
      ctx.setLineDash([]);
      // target ring at the head pin line
      const end = path[path.length - 1];
      const ep = this.proj(end.x, 0, Math.min(end.z, 18.05));
      const rr = ep.s * 0.055 * (1 + 0.12 * Math.sin(this.time * 8));
      ctx.globalAlpha = 0.95;
      ctx.strokeStyle = col;
      ctx.lineWidth = Math.max(2, W * 0.006);
      ctx.beginPath(); ctx.ellipse(ep.x, ep.y, rr * 1.5, rr * 0.6, 0, 0, TAU); ctx.stroke();
      ctx.beginPath(); ctx.ellipse(ep.x, ep.y, rr * 0.5, rr * 0.2, 0, 0, TAU); ctx.fillStyle = col; ctx.fill();
      ctx.restore();
    }

    _drawTrail(ctx, trail, def) {
      const glow = (def && def.colors && def.colors.glow) || '#7fe3ff';
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      for (let i = 1; i < trail.length; i++) {
        const a = trail[i - 1], b = trail[i];
        const pa = this.proj(a.x, 0.02, a.z), pb = this.proj(b.x, 0.02, b.z);
        const life = i / trail.length;
        ctx.strokeStyle = glow;
        ctx.globalAlpha = 0.025 + 0.10 * life;
        ctx.lineWidth = Math.max(2, pa.s * 0.048 * (0.35 + 0.65 * life));
        ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.stroke();
      }
      ctx.restore();
    }

    _drawPin(ctx, p, scene) {
      const s = this.S * this.ds(this.vz(p.z));
      const w = 0.19 * s; // sprite aspect is 1:2
      const tilt = (p.state === 'standing' ? 0 : (p.fall == null ? 1 : p.fall)) * 1.37;
      const fx = p.fx || 0, fz = p.fz || 1;
      const B = this.proj(p.x, 0, p.z);
      const T = this.proj(p.x + Math.sin(tilt) * fx * PIN_H, Math.cos(tilt) * PIN_H, p.z + Math.sin(tilt) * fz * PIN_H);
      const len = Math.hypot(T.x - B.x, T.y - B.y);
      const ang = Math.atan2(T.x - B.x, B.y - T.y);
      const alpha = p.alpha == null ? 1 : p.alpha;

      // contact shadow
      ctx.save();
      const shA = (p.state === 'standing' ? 0.55 : 0.38) * alpha;
      const sg = ctx.createRadialGradient(B.x, B.y + w * 0.05, 1, B.x, B.y + w * 0.05, w * 1.0);
      sg.addColorStop(0, 'rgba(2,1,12,' + shA + ')');
      sg.addColorStop(0.6, 'rgba(2,1,12,' + (shA * 0.55) + ')');
      sg.addColorStop(1, 'rgba(2,1,12,0)');
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.ellipse(B.x + (p.state === 'standing' ? w * 0.16 : Math.sin(tilt) * fx * w * 0.2), B.y + w * 0.04, w * (0.95 + (p.state === 'standing' ? 0 : 0.25)), w * 0.34, 0, 0, TAU);
      ctx.fill();
      ctx.restore();

      if (alpha <= 0.01 || len < 0.5) return;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(B.x, B.y);
      ctx.rotate(ang);
      // tiny bounce for freshly hit pins: skip (physics covers)
      const stretch = 1;
      ctx.drawImage(this.pinSprite, -w * 0.5 * stretch, -len, w * stretch, len);
      ctx.restore();
    }

    _drawSceneBall(ctx, b, def, scene) {
      if (!def) return;
      const s = this.S * this.ds(this.vz(b.z));
      const R = BALL_R * s;
      const p = this.proj(b.x, BALL_R, b.z);
      const alpha = b.alpha == null ? 1 : b.alpha;
      // shadow on lane
      const g = this.proj(b.x, 0, b.z);
      ctx.save();
      ctx.globalAlpha = alpha;
      const sg = ctx.createRadialGradient(g.x + R * 0.25, g.y + R * 0.05, 1, g.x + R * 0.25, g.y + R * 0.05, R * 1.35);
      sg.addColorStop(0, 'rgba(2,1,10,0.62)');
      sg.addColorStop(0.55, 'rgba(2,1,10,0.32)');
      sg.addColorStop(1, 'rgba(2,1,10,0)');
      ctx.fillStyle = sg;
      ctx.beginPath(); ctx.ellipse(g.x + R * 0.28, g.y + R * 0.02, R * 1.3, R * 0.45, 0, 0, TAU); ctx.fill();
      // reflection glow on the glossy lane
      if (!b.inGutter) {
        const rg = ctx.createRadialGradient(p.x, g.y + R * 0.35, 1, p.x, g.y + R * 0.35, R * 1.6);
        rg.addColorStop(0, (def.colors.glow || '#7fe3ff') + '55');
        rg.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = rg;
        ctx.beginPath(); ctx.ellipse(p.x, g.y + R * 0.3, R * 1.5, R * 0.5, 0, 0, TAU); ctx.fill();
      }
      const cy = b.inGutter ? p.y + R * 0.32 : p.y;
      StrikeRenderer.drawBall(ctx, p.x, cy, R, def, b.roll || 0, b.spin || 0, { glow: true });
      ctx.restore();
    }

    /* ---------------- FX ---------------- */
    worldToScreen(x, z, y) {
      return this.proj(x, y || 0, z);
    }

    spawnPinSparks(x, z, strength) {
      const p = this.proj(x, 0.18, z);
      const n = Math.min(26, Math.round(5 + strength * 9));
      const cols = ['#fff8d0', '#ffd23f', '#ff9a3c', '#ff6fc4', '#9fe8ff'];
      for (let i = 0; i < n; i++) {
        const a = Math.random() * TAU;
        const sp = (40 + Math.random() * 220) * (0.5 + strength * 0.5);
        this.particles.push({
          x: p.x, y: p.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 60,
          life: 0, max: 0.35 + Math.random() * 0.45, size: 1.5 + Math.random() * 2.6,
          color: cols[Math.floor(Math.random() * cols.length)], shape: 'spark', grav: 520, drag: 0.96
        });
      }
    }

    spawnClackPuff(x, z) {
      const p = this.proj(x, 0.2, z);
      this.particles.push({ x: p.x, y: p.y, vx: 0, vy: 0, life: 0, max: 0.22, size: 4, color: '#ffffff', shape: 'ring', grav: 0, drag: 1, grow: 26 });
    }

    confetti(kind) {
      const W = this.W, H = this.H;
      const palettes = {
        strike: ['#ffd23f', '#ff7a1a', '#ff3da6', '#22e3ff', '#ffffff', '#fff2a8'],
        spare: ['#4fe8ff', '#2a7bff', '#9df5ff', '#ffffff', '#7cf0ff'],
        win: ['#ffd84a', '#ff8a2a', '#ffffff', '#ff3da6', '#22e3ff'],
        clear: ['#6bffb0', '#ffd84a', '#4fe8ff', '#ffffff'],
        gold: ['#ffd23f', '#fff2a8', '#ff9a3c', '#ffffff']
      };
      const pal = palettes[kind] || palettes.strike;
      const n = kind === 'gold' ? 90 : 130;
      for (let i = 0; i < n; i++) {
        this.particles.push({
          x: Math.random() * W, y: -H * 0.08 - Math.random() * H * 0.25,
          vx: (Math.random() * 2 - 1) * 120, vy: 140 + Math.random() * 260,
          life: 0, max: 1.6 + Math.random() * 1.3, size: 4 + Math.random() * 6,
          color: pal[Math.floor(Math.random() * pal.length)], shape: 'rect',
          grav: 260, drag: 0.995, rot: Math.random() * TAU, vr: (Math.random() * 2 - 1) * 9, sway: Math.random() * TAU
        });
      }
      // burst sparks from top centre
      const bx = W * 0.5, by = H * 0.3;
      for (let i = 0; i < 36; i++) {
        const a = Math.random() * TAU, sp = 120 + Math.random() * 420;
        this.particles.push({
          x: bx, y: by, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 80,
          life: 0, max: 0.5 + Math.random() * 0.5, size: 2 + Math.random() * 3,
          color: pal[Math.floor(Math.random() * pal.length)], shape: 'spark', grav: 380, drag: 0.94
        });
      }
    }

    burstAt(sx, sy, kind) {
      const pal = kind === 'spare' ? ['#4fe8ff', '#ffffff', '#9df5ff'] : ['#ffd23f', '#ff7a1a', '#ffffff', '#ff3da6'];
      for (let i = 0; i < 28; i++) {
        const a = Math.random() * TAU, sp = 80 + Math.random() * 320;
        this.particles.push({
          x: sx, y: sy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
          life: 0, max: 0.4 + Math.random() * 0.5, size: 2 + Math.random() * 3,
          color: pal[Math.floor(Math.random() * pal.length)], shape: 'spark', grav: 300, drag: 0.95
        });
      }
      this.particles.push({ x: sx, y: sy, vx: 0, vy: 0, life: 0, max: 0.4, size: 12, color: pal[0], shape: 'ring', grav: 0, drag: 1, grow: 150 });
    }

    showBanner(text, sub, style, dur) {
      this.banner = { text: text, sub: sub || '', style: style || 'strike', t: 0, dur: dur || 1.8 };
    }

    clearBanner() { this.banner = null; }

    flashScreen(color, alpha) {
      this.flashColor = color || '#ffffff';
      this.flashA = alpha == null ? 0.55 : alpha;
    }

    addShake(amp) { this.shake = Math.max(this.shake, Math.min(16, amp)); }

    updateParticles(dt) {
      const ps = this.particles;
      for (let i = ps.length - 1; i >= 0; i--) {
        const p = ps[i];
        p.life += dt;
        if (p.life >= p.max) { ps.splice(i, 1); continue; }
        p.vy += (p.grav || 0) * dt;
        if (p.drag) { p.vx *= Math.pow(p.drag, dt * 60); p.vy *= Math.pow(p.drag, dt * 60); }
        if (p.shape === 'rect') {
          p.sway += dt * 6;
          p.x += (p.vx + Math.sin(p.sway) * 40) * dt;
          p.rot += p.vr * dt;
        } else {
          p.x += p.vx * dt;
        }
        p.y += p.vy * dt;
      }
      if (ps.length > 320) ps.splice(0, ps.length - 320);
    }

    _drawParticles(ctx) {
      const ps = this.particles;
      if (!ps.length) return;
      ctx.save();
      for (let i = 0; i < ps.length; i++) {
        const p = ps[i];
        const k = p.life / p.max;
        const a = k < 0.75 ? 1 : Math.max(0, 1 - (k - 0.75) / 0.25);
        if (p.shape === 'spark') {
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = a;
          ctx.fillStyle = p.color;
          ctx.beginPath(); ctx.arc(p.x, p.y, p.size * (1 - k * 0.5), 0, TAU); ctx.fill();
        } else if (p.shape === 'rect') {
          ctx.globalCompositeOperation = 'source-over';
          ctx.globalAlpha = a;
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.size * 0.5, -p.size * 0.28, p.size, p.size * 0.56);
          ctx.restore();
        } else if (p.shape === 'ring') {
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = a * 0.8;
          ctx.strokeStyle = p.color;
          ctx.lineWidth = Math.max(1.5, 3 * (1 - k));
          ctx.beginPath(); ctx.arc(p.x, p.y, p.size + (p.grow || 100) * k, 0, TAU); ctx.stroke();
        }
      }
      ctx.restore();
    }

    _drawBanner(ctx, dt) {
      const b = this.banner;
      if (!b) return;
      b.t += dt;
      const W = this.W, H = this.H;
      if (b.t >= b.dur) { this.banner = null; return; }
      const st = STYLE_PRESETS[b.style] || STYLE_PRESETS.strike;
      const inK = Math.min(1, b.t / 0.2);
      const outK = b.t > b.dur - 0.25 ? (b.dur - b.t) / 0.25 : 1;
      const scale = 0.55 + 0.45 * easeOutBack(inK) + Math.sin(b.t * 11) * 0.018 * Math.max(0, 1 - b.t * 2);
      const alpha = Math.max(0, Math.min(1, outK));

      // measure & fit
      let size = Math.min(W * 0.185, H * 0.115);
      ctx.save();
      ctx.font = '900 italic ' + size + 'px "Arial Black", "Pretendard", "Noto Sans KR", "Noto Sans JP", sans-serif';
      let tw = ctx.measureText(b.text).width;
      if (tw > W * 0.9) { size *= (W * 0.9) / tw; ctx.font = '900 italic ' + size + 'px "Arial Black", "Pretendard", "Noto Sans KR", "Noto Sans JP", sans-serif'; }

      const cx = W * 0.5;
      const cy = H * 0.275;
      ctx.translate(cx, cy);
      ctx.rotate(-0.075);
      ctx.scale(scale, scale);
      ctx.globalAlpha = alpha;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';

      // dark backing smear for readability
      const bgW = Math.min(W * 0.98, tw + size * 1.2);
      const bgG = ctx.createLinearGradient(-bgW / 2, 0, bgW / 2, 0);
      bgG.addColorStop(0, 'rgba(4,2,16,0)');
      bgG.addColorStop(0.18, 'rgba(4,2,16,0.55)');
      bgG.addColorStop(0.82, 'rgba(4,2,16,0.55)');
      bgG.addColorStop(1, 'rgba(4,2,16,0)');
      ctx.fillStyle = bgG;
      ctx.fillRect(-bgW / 2, -size * 0.68, bgW, size * 1.36);

      // glow stroke layers
      ctx.shadowColor = st.glow;
      ctx.shadowBlur = size * 0.5;
      ctx.strokeStyle = st.glow;
      ctx.lineWidth = size * 0.16;
      ctx.strokeText(b.text, 0, 0);
      ctx.shadowBlur = 0;
      ctx.strokeStyle = 'rgba(8,4,22,0.95)';
      ctx.lineWidth = size * 0.12;
      ctx.strokeText(b.text, 0, 0);

      // gradient fill
      const tg = ctx.createLinearGradient(0, -size * 0.55, 0, size * 0.55);
      tg.addColorStop(0, st.c1);
      tg.addColorStop(0.48, st.c2);
      tg.addColorStop(1, st.c3);
      ctx.fillStyle = tg;
      ctx.fillText(b.text, 0, 0);

      // shine sweep
      const sw = ((b.t * 1.6) % 1);
      ctx.save();
      ctx.beginPath();
      ctx.rect(-tw / 2 + sw * tw * 1.2 - size, -size * 0.7, size * 0.55, size * 1.4);
      ctx.clip();
      ctx.globalAlpha = alpha * 0.5;
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.fillText(b.text, 0, 0);
      ctx.restore();

      // sub text pill
      if (b.sub) {
        const subSize = Math.max(12, size * 0.27);
        ctx.font = '800 ' + subSize + 'px "Pretendard", "Noto Sans KR", "Noto Sans JP", sans-serif';
        const sw2 = ctx.measureText(b.sub).width + subSize * 1.5;
        ctx.fillStyle = st.subBg;
        ctx.beginPath();
        ctx.roundRect(-sw2 / 2, size * 0.66, sw2, subSize * 1.7, subSize * 0.85);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.22)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.fillText(b.sub, 0, size * 0.66 + subSize * 0.88);
      }
      ctx.restore();
    }
  }

  StrikeRenderer.easeOutCubic = easeOutCubic;
  global.StrikeRenderer = StrikeRenderer;
})(typeof window !== 'undefined' ? window : globalThis);
