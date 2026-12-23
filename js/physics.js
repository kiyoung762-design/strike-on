/* STRIKE ON — 2.5D bowling physics engine.
   World: x = lateral (m, 0 = lane center, lane half width 0.527 m), z = distance down lane (m, foul line = 0, head pin = 18.0 m).
   Simulates ball hook/roll, ball-pin and pin-pin collisions, toppling, gutters. Deterministic fixed-step. */
(function (global) {
  'use strict';

  const LANE_HALF = 0.527;       // 41.5 in lane → half width in metres
  const DECK_BACK = 19.78;       // back of pin deck
  const BALL_R = 0.1085;         // 21.7 cm diameter
  const PIN_R = 0.058;           // pin belly radius (collision circle)
  const PIN_H = 0.38;            // pin height (m)
  const PIN_MASS = 1.55;         // kg
  const HEAD_Z = 18.0;           // head pin distance (60 ft)
  const HALF_SP = 0.1524;        // 6 in between pin columns
  const ROW_DZ = 0.264;          // 10.39 in between rows

  // Standard pin numbering 1..10 (7-8-9-10 back row, 1 head pin)
  const PIN_SPOTS = [
    null,
    [0, HEAD_Z],
    [-HALF_SP, HEAD_Z + ROW_DZ],
    [HALF_SP, HEAD_Z + ROW_DZ],
    [-HALF_SP * 2, HEAD_Z + ROW_DZ * 2],
    [0, HEAD_Z + ROW_DZ * 2],
    [HALF_SP * 2, HEAD_Z + ROW_DZ * 2],
    [-HALF_SP * 3, HEAD_Z + ROW_DZ * 3],
    [-HALF_SP, HEAD_Z + ROW_DZ * 3],
    [HALF_SP, HEAD_Z + ROW_DZ * 3],
    [HALF_SP * 3, HEAD_Z + ROW_DZ * 3]
  ];

  const FIXED_DT = 1 / 240;
  // Tunable physical constants (exposed for tests/tuning)
  const TUNE = {
    HOOK_ACCEL: 0.46,      // m/s² at spin 1 / hookFactor 1
    HOOK_SKID: 0.25,       // fraction of hook applied on the front lane
    HOOK_BITE: 1.65,       // extra hook at the back end
    ROLL_FRICTION: 0.16,   // m/s² along the lane
    GUTTER_FRICTION: 1.1,
    TOPPLE_SPEED: 0.30,    // pin speed (m/s) that knocks a pin over
    FALL_TIME: 0.30,       // seconds to topple
    PIN_FRICTION: 7.2,     // m/s² slide friction while toppling
    PIN_MAX_SPEED: 6.6,    // cap so pins scatter hard but stay on the deck
    BALL_RESTI: 0.46,
    PIN_RESTI: 0.58,
    PIN_FALL_RADIUS: 1.15, // collision radius multiplier for a falling pin (body sweep)
    PIN_FALL_MIN_D: 1.75,  // pin-pin minimum distance multiplier when either is falling
    PIN_REACH: 0.40,       // length of the pin body that sweeps neighbours while toppling
    PIN_HEAD_R: 0.07,      // radius of the head sweeping arc
    PIN_SWEEP_KICK: 1.0    // m/s imparted to a standing pin clipped by a toppling pin's body
  };

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function hypot(x, z) { return Math.sqrt(x * x + z * z); }
  function capPinSpeed(p, max) {
    const sp = hypot(p.vx, p.vz);
    if (sp > max) { const k = max / sp; p.vx *= k; p.vz *= k; }
  }

  function makePin(id) {
    const s = PIN_SPOTS[id];
    return {
      id: id, x: s[0], z: s[1], sx: s[0], sz: s[1],
      vx: 0, vz: 0,
      state: 'standing',   // standing | falling | gone
      fall: 0,             // 0..1 tilt progress
      fx: 0, fz: 1,        // fall direction (world xz, unit)
      age: 0,
      hits: 0
    };
  }

  function isCollidable(p) {
    if (p.state === 'standing') return true;
    if (p.state === 'falling') return p.age < 0.62;
    return false;
  }

  class RollSim {
    constructor(opt) {
      opt = opt || {};
      const ballOpt = opt.ball || {};
      const standing = (opt.standing || [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]).slice().sort(function (a, b) { return a - b; });
      this.standingIds = standing;
      this.pins = standing.map(makePin);

      const speedFactor = ballOpt.power == null ? 1 : ballOpt.power;
      const hookFactor = ballOpt.hook == null ? 1 : ballOpt.hook;
      const mass = ballOpt.mass == null ? 6.8 : ballOpt.mass;

      const speed = clamp(opt.speed == null ? 8.2 : opt.speed, 4.5, 13) * speedFactor;
      const targetOffset = clamp(opt.targetOffset || 0, -1.6, 1.6); // lateral shift (m) reached at head-pin depth
      this.ball = {
        x: clamp(opt.x == null ? 0 : opt.x, -0.415, 0.415),
        z: 0,
        vx: 0, vz: 0,
        r: BALL_R,
        mass: mass,
        hookFactor: hookFactor,
        spin: clamp(opt.spin || 0, -1, 1),
        roll: 0,
        inGutter: false,
        gutterSide: 0,
        active: true,
        done: false,
        v0: speed,
        speedFactor: speedFactor
      };
      const slope = targetOffset / HEAD_Z;
      this.ball.vz = speed / Math.sqrt(1 + slope * slope);
      this.ball.vx = this.ball.vz * slope;

      this.time = 0;
      this.events = [];
      this.impactCount = 0;
      this.lastImpact = -10;
      this.finished = false;
      this.settleTime = 0;
      this.firstHitTime = -1;
      this.gutter = false;
      this.ballStepAcc = 0;
    }

    get knockedIds() {
      const out = [];
      for (let i = 0; i < this.pins.length; i++) if (this.pins[i].state !== 'standing') out.push(this.pins[i].id);
      return out;
    }

    get remainingIds() {
      const out = [];
      for (let i = 0; i < this.pins.length; i++) if (this.pins[i].state === 'standing') out.push(this.pins[i].id);
      return out;
    }

    topple(p, fx, fz) {
      if (p.state === 'standing') {
        p.state = 'falling';
        p.age = 0;
        p.fall = 0;
      }
      if (fx !== 0 || fz !== 0) {
        const l = Math.hypot(fx, fz) || 1;
        p.fx = fx / l; p.fz = fz / l;
      }
    }

    step(dt) {
      if (this.finished) return;
      this.time += dt;
      const b = this.ball;

      /* ---------------- ball ---------------- */
      if (!b.done) {
        if (b.inGutter) {
          b.vz = Math.max(0, b.vz - TUNE.GUTTER_FRICTION * dt);
          const targetX = b.gutterSide * (LANE_HALF + 0.108);
          b.x += (targetX - b.x) * Math.min(1, dt * 12);
          b.vx = 0;
          b.roll += b.vz * dt / b.r;
        } else {
          b.vz = Math.max(0.15, b.vz - TUNE.ROLL_FRICTION * dt);
          // Real hook shape: skid through the front lane, then bite hard in the back end
          const zf = Math.min(1, Math.max(0, b.z / 18));
          const bite = TUNE.HOOK_SKID + TUNE.HOOK_BITE * Math.pow(zf, 1.6);
          b.vx += b.spin * TUNE.HOOK_ACCEL * b.hookFactor * bite * dt;
          b.x += b.vx * dt;
          b.z += b.vz * dt;
          b.roll += (b.vz + Math.abs(b.vx) * 0.4) * dt / b.r;
        }

        // Gutter entry
        if (!b.inGutter && Math.abs(b.x) > LANE_HALF - 0.04 && b.z < 19.35) {
          b.inGutter = true;
          b.gutterSide = b.x >= 0 ? 1 : -1;
          this.gutter = true;
          this.events.push({ type: 'gutter', t: this.time, x: b.x, z: b.z });
        }

        // Back cushion of the pit
        if (b.z >= 19.62) {
          b.z = 19.62;
          b.done = true;
          b.active = false;
          this.events.push({ type: 'wall', t: this.time, strength: clamp(b.vz / 9, 0.1, 1) });
        }
        if (b.vz <= 0.16 && b.z > 0.2) {
          b.done = true;
          b.active = false;
        }
      }

      /* ---------------- pins motion ---------------- */
      const pins = this.pins;
      for (let i = 0; i < pins.length; i++) {
        const p = pins[i];
        if (p.state !== 'falling') continue;
        p.age += dt;
        p.fall = Math.min(1, p.age / TUNE.FALL_TIME);
        const sp = hypot(p.vx, p.vz);
        if (sp > 0) {
          const dec = TUNE.PIN_FRICTION * dt;
          const k = sp > dec ? (sp - dec) / sp : 0;
          p.vx *= k; p.vz *= k;
          p.x += p.vx * dt;
          p.z += p.vz * dt;
        }
        // pin falls into the pit / off deck
        if (p.z > 19.72) { p.z = 19.72; p.vz = 0; }
        if (p.z < 17.3) { p.z = 17.3; p.vz = 0; }
        if (Math.abs(p.x) > 0.95) {
          // stays as fallen (rendered lying); mark gone only when far off lane
          if (Math.abs(p.x) > 0.95) p.state = 'gone';
        }
      }

      /* ---------------- ball vs pins ---------------- */
      if (!b.inGutter && !b.done && b.z > -0.5 && b.z < 19.3) {
        for (let i = 0; i < pins.length; i++) {
          const p = pins[i];
          if (!isCollidable(p)) continue;
          const dx = p.x - b.x;
          const dz = p.z - b.z;
          const pr = p.state === 'standing' ? PIN_R : PIN_R * TUNE.PIN_FALL_RADIUS;
          const minD = BALL_R + pr;
          const d2 = dx * dx + dz * dz;
          if (d2 >= minD * minD || d2 < 1e-9) continue;
          const d = Math.sqrt(d2);
          const nx = dx / d, nz = dz / d;
          const overlap = minD - d;
          const invB = 1 / b.mass;
          const invP = 1 / PIN_MASS;
          const invTot = invB + invP;
          b.x -= nx * overlap * (invB / invTot);
          b.z -= nz * overlap * (invB / invTot);
          p.x += nx * overlap * (invP / invTot);
          p.z += nz * overlap * (invP / invTot);

          const rvx = p.vx - b.vx;
          const rvz = p.vz - b.vz;
          const vn = rvx * nx + rvz * nz;
          if (vn < 0) {
            const j = -(1 + TUNE.BALL_RESTI) * vn / invTot;
            b.vx -= j * invB * nx;
            b.vz -= j * invB * nz;
            p.vx += j * invP * nx;
            p.vz += j * invP * nz;

            // tangential grip: ball rotation drags the pin a little sideways
            const tx = -nz, tz = nx;
            const vt = rvx * tx + rvz * tz;
            p.vx += tx * vt * 0.10;
            p.vz += tz * vt * 0.10;
            capPinSpeed(p, TUNE.PIN_MAX_SPEED);

            p.hits++;
            this.impactCount++;
            this.lastImpact = this.time;
            if (this.firstHitTime < 0) this.firstHitTime = this.time;
            const strength = clamp(j / 7.5, 0.08, 1.7);
            this.events.push({ type: 'pinHit', t: this.time, strength: strength, x: p.x, z: p.z, id: p.id });
            if (p.state === 'standing') {
              const sp = hypot(p.vx, p.vz);
              if (sp > TUNE.TOPPLE_SPEED) this.topple(p, p.vx, p.vz);
            }
          }
        }
      }

      /* ---------------- pin vs pin ---------------- */
      for (let i = 0; i < pins.length; i++) {
        const a = pins[i];
        if (!isCollidable(a)) continue;
        for (let k = i + 1; k < pins.length; k++) {
          const p = pins[k];
          if (!isCollidable(p)) continue;
          // A toppling pin's head sweeps an arc — its body clips standing neighbours.
          if (a.state === 'falling' || p.state === 'falling') {
            const f = a.state === 'falling' ? a : p;
            const q = f === a ? p : a;
            if (q.state === 'standing' && f.age <= TUNE.FALL_TIME + 0.08) {
              const tilt = Math.sin(Math.min(1, f.age / TUNE.FALL_TIME) * Math.PI * 0.5);
              const reach = TUNE.PIN_REACH * tilt;
              const hx = f.x + f.fx * reach;
              const hz = f.z + f.fz * reach;
              const qdx = q.x - hx;
              const qdz = q.z - hz;
              const rr = PIN_R + TUNE.PIN_HEAD_R;
              const qd2 = qdx * qdx + qdz * qdz;
              if (qd2 < rr * rr && qd2 > 1e-9) {
                const qd = Math.sqrt(qd2);
                const knx = qdx / qd;
                const knz = qdz / qd;
                q.vx += knx * TUNE.PIN_SWEEP_KICK;
                q.vz += knz * TUNE.PIN_SWEEP_KICK;
                f.vx -= knx * TUNE.PIN_SWEEP_KICK * 0.15;
                f.vz -= knz * TUNE.PIN_SWEEP_KICK * 0.15;
                this.lastImpact = this.time;
                this.events.push({ type: 'pinClack', t: this.time, strength: 0.7, x: hx, z: hz });
                if (hypot(q.vx, q.vz) > TUNE.TOPPLE_SPEED) this.topple(q, q.vx, q.vz);
              }
            }
          }
          const dx = p.x - a.x;
          const dz = p.z - a.z;
          const minD = PIN_R * (a.state === 'falling' || p.state === 'falling' ? TUNE.PIN_FALL_MIN_D : 2.0);
          const d2 = dx * dx + dz * dz;
          if (d2 >= minD * minD || d2 < 1e-9) continue;
          const d = Math.sqrt(d2);
          const nx = dx / d, nz = dz / d;
          const overlap = minD - d;
          a.x -= nx * overlap * 0.5; a.z -= nz * overlap * 0.5;
          p.x += nx * overlap * 0.5; p.z += nz * overlap * 0.5;
          const rvx = p.vx - a.vx;
          const rvz = p.vz - a.vz;
          const vn = rvx * nx + rvz * nz;
          if (vn < 0) {
            const j = -(1 + TUNE.PIN_RESTI) * vn * 0.5;
            a.vx -= j * nx; a.vz -= j * nz;
            p.vx += j * nx; p.vz += j * nz;
            capPinSpeed(a, TUNE.PIN_MAX_SPEED); capPinSpeed(p, TUNE.PIN_MAX_SPEED);
            this.lastImpact = this.time;
            const strength = clamp(j / 3.2, 0, 1.25);
            if (strength > 0.1) {
              this.events.push({ type: 'pinClack', t: this.time, strength: strength, x: (a.x + p.x) * 0.5, z: (a.z + p.z) * 0.5 });
            }
            if (a.state === 'standing' && hypot(a.vx, a.vz) > TUNE.TOPPLE_SPEED) this.topple(a, a.vx, a.vz);
            if (p.state === 'standing' && hypot(p.vx, p.vz) > TUNE.TOPPLE_SPEED) this.topple(p, p.vx, p.vz);
          }
        }
      }

      /* ---------------- settle detection ---------------- */
      if (!this.finished) {
        const ballOut = b.done || b.z > 19.05 || (b.inGutter && b.z > 18.5);
        let moving = false;
        for (let i = 0; i < pins.length; i++) {
          const p = pins[i];
          if (p.state === 'falling' && (hypot(p.vx, p.vz) > 0.12 || p.age < TUNE.FALL_TIME)) { moving = true; break; }
        }
        const quiet = (this.time - this.lastImpact) > 0.55;
        if (ballOut && !moving && quiet) {
          this.settleTime += dt;
          if (this.settleTime > 0.22) { this.finished = true; }
        } else {
          this.settleTime = 0;
        }
        if (this.time > 16) this.finished = true;
      }
    }

    /** Advance by real seconds (fixed substeps). */
    advance(seconds) {
      let t = seconds;
      while (t > 1e-6 && !this.finished) {
        const s = Math.min(FIXED_DT, t);
        this.step(s);
        t -= s;
      }
    }

    /** Fast-forward to the end (for tests / previews). */
    runToEnd(maxSeconds) {
      const lim = maxSeconds || 16;
      while (!this.finished && this.time < lim) this.step(FIXED_DT);
      return this;
    }

    summary() {
      const knocked = this.knockedIds;
      const remaining = this.remainingIds;
      return {
        knocked: knocked,
        remaining: remaining,
        count: knocked.length,
        gutter: this.gutter,
        time: Math.round(this.time * 100) / 100,
        events: this.events.length,
        ball: { x: Math.round(this.ball.x * 1000) / 1000, z: Math.round(this.ball.z * 100) / 100, vx: Math.round(this.ball.vx * 100) / 100, vz: Math.round(this.ball.vz * 100) / 100 }
      };
    }

    /** Trajectory preview (ignores pins) for the aiming guide. */
    static previewPath(opt) {
      const sim = new RollSim(Object.assign({}, opt, { standing: [] }));
      const pts = [];
      const b = sim.ball;
      let t = 0;
      while (b.z < 18.6 && t < 6 && Math.abs(b.x) < LANE_HALF + 0.05) {
        pts.push({ x: b.x, z: b.z });
        sim.step(FIXED_DT * 3);
        t += FIXED_DT * 3;
        if (b.inGutter) { pts.push({ x: b.x, z: b.z }); break; }
      }
      pts.push({ x: b.x, z: b.z });
      return pts;
    }
  }

  function simulateRoll(opt, standing) {
    const sim = new RollSim(Object.assign({}, opt, { standing: standing || [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] }));
    sim.runToEnd(16);
    return sim;
  }

  const api = {
    LANE_HALF: LANE_HALF,
    BALL_R: BALL_R,
    PIN_R: PIN_R,
    PIN_H: PIN_H,
    PIN_MASS: PIN_MASS,
    HEAD_Z: HEAD_Z,
    TUNE: TUNE,
    DECK_BACK: DECK_BACK,
    PIN_SPOTS: PIN_SPOTS,
    RollSim: RollSim,
    simulateRoll: simulateRoll,
    previewPath: RollSim.previewPath,
    HALF_SP: HALF_SP,
    ROW_DZ: ROW_DZ
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.BowlingPhysics = api;
})(typeof window !== 'undefined' ? window : globalThis);
