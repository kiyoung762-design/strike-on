/* STRIKE ON — Official 10-pin bowling score engine (pure functions, KO/EN/JA mark helpers) */
(function (global) {
  'use strict';

  const MAX_FRAMES = 10;

  /** Convert a flat list of pins knocked per ball into 10 frames (arrays of rolls). */
  function framesFromRolls(flat) {
    const frames = [];
    let i = 0;
    for (let f = 0; f < MAX_FRAMES; f++) {
      const fr = [];
      if (i >= flat.length) { frames.push(fr); continue; }
      if (f < 9) {
        fr.push(flat[i++]);
        if (fr[0] !== 10 && i < flat.length) fr.push(flat[i++]);
      } else {
        const r1 = flat[i++];
        fr.push(r1);
        if (i < flat.length) {
          const r2 = flat[i++];
          fr.push(r2);
          if ((r1 === 10 || r1 + r2 === 10) && i < flat.length) fr.push(flat[i++]);
        }
      }
      frames.push(fr);
    }
    return frames;
  }

  /**
   * Score 10 frames. frames = array (up to 10) of arrays with pins per roll.
   * Returns { frames: [{ rolls, score, cumulative }], total, complete }.
   */
  function scoreFrames(frames) {
    const flat = [];
    const start = [];
    for (let f = 0; f < MAX_FRAMES; f++) {
      start[f] = flat.length;
      const fr = frames[f] || [];
      for (let k = 0; k < fr.length; k++) flat.push(fr[k]);
    }
    const out = [];
    let running = 0;
    let alive = true;
    for (let f = 0; f < MAX_FRAMES; f++) {
      const fr = (frames[f] || []).slice();
      const s = start[f];
      let fs = null;
      if (f < 9) {
        if (fr.length > 0) {
          if (fr[0] === 10) {
            if (flat.length >= s + 3) fs = 10 + flat[s + 1] + flat[s + 2];
          } else if (fr.length >= 2) {
            if (fr[0] + fr[1] === 10) {
              if (flat.length >= s + 3) fs = 10 + flat[s + 2];
            } else {
              fs = fr[0] + fr[1];
            }
          }
        }
      } else {
        const complete = fr.length === 3 ||
          (fr.length === 2 && fr[0] !== 10 && fr[0] + fr[1] < 10);
        if (complete) fs = fr.reduce(function (a, b) { return a + b; }, 0);
      }
      if (fs !== null && alive) running += fs; else alive = false;
      out.push({
        rolls: fr,
        score: fs,
        cumulative: (fs !== null && alive) ? running : null
      });
    }
    const total = out[9].cumulative;
    return { frames: out, total: total, complete: total !== null };
  }

  /** Convenience: score directly from a flat roll list. */
  function scoreFromRolls(flat) {
    return scoreFrames(framesFromRolls(flat));
  }

  /** Display marks for one frame's rolls: X, /, –, numbers. */
  function frameMarks(fr, f) {
    const out = [];
    if (!fr) return out;
    if (f < 9) {
      if (fr.length >= 1) out.push(fr[0] === 10 ? 'X' : (fr[0] === 0 ? '–' : String(fr[0])));
      if (fr.length >= 2) out.push((fr[0] + fr[1] === 10) ? '/' : (fr[1] === 10 ? 'X' : (fr[1] === 0 ? '–' : String(fr[1]))));
    } else {
      if (fr.length >= 1) out.push(fr[0] === 10 ? 'X' : (fr[0] === 0 ? '–' : String(fr[0])));
      if (fr.length >= 2) {
        const spare = fr[0] !== 10 && fr[0] + fr[1] === 10;
        out.push(fr[1] === 10 ? 'X' : (spare ? '/' : (fr[1] === 0 ? '–' : String(fr[1]))));
      }
      if (fr.length >= 3) {
        const spare = fr[1] !== 10 && fr[1] + fr[2] === 10;
        out.push(fr[2] === 10 ? 'X' : (spare ? '/' : (fr[2] === 0 ? '–' : String(fr[2]))));
      }
    }
    return out;
  }

  /** Is this frame (0-9) finished given the rolls recorded so far? */
  function frameComplete(fr, f) {
    if (!fr || fr.length === 0) return false;
    if (f < 9) return fr[0] === 10 || fr.length >= 2;
    if (fr.length >= 3) return true;
    if (fr.length === 2 && fr[0] !== 10 && fr[0] + fr[1] < 10) return true;
    return false;
  }

  /** Does the 10th frame allow another ball after the current rolls? */
  function tenthNeedsMore(fr) {
    if (!fr || fr.length === 0) return true;
    if (fr.length >= 3) return false;
    if (fr.length === 1) return true; // always at least two balls
    // length 2
    if (fr[0] === 10) return true; // got strike → one more bonus ball
    if (fr[0] + fr[1] === 10) return true; // spare → one more
    return false;
  }

  /** Classify a single roll for banners. */
  function classifyRoll(isFirstBallOfFrame, knocked, isTenth) {
    if (knocked === 10 && isFirstBallOfFrame) return 'strike';
    return 'pins';
  }

  const api = {
    MAX_FRAMES: MAX_FRAMES,
    framesFromRolls: framesFromRolls,
    scoreFrames: scoreFrames,
    scoreFromRolls: scoreFromRolls,
    frameMarks: frameMarks,
    frameComplete: frameComplete,
    tenthNeedsMore: tenthNeedsMore,
    classifyRoll: classifyRoll
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.BowlingScoring = api;
})(typeof window !== 'undefined' ? window : globalThis);
