/* STRIKE ON — main game controller: screens, flow, gesture input, scoring flow, challenge, AI, collection, save */
(function () {
  'use strict';

  const P = window.BowlingPhysics;
  const SC = window.BowlingScoring;
  const I18N = window.STRIKE_I18N;
  const BALLS = window.STRIKE_BALLS;
  const STAGES = window.STRIKE_CHALLENGES;
  const AI_DIFF = window.STRIKE_AI_DIFF;
  const ALL_PINS = window.STRIKE_ALL_PINS;
  const PIN_SPOTS = P.PIN_SPOTS;

  const $ = function (id) { return document.getElementById(id); };
  const clamp = function (v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); };
  const easeOutCubic = function (k) { return 1 - Math.pow(1 - k, 3); };
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; });
  }

  /* ============================================================
     STATE
     ============================================================ */
  const SAVE_KEY = 'strikeon_save_v1';

  function defaultSave() {
    return {
      v: 1,
      bestScore: 0,
      totalStrikes: 0,
      totalGames: 0,
      unlocked: ['classic'],
      selectedBall: 'classic',
      challengeStars: {},
      bgm: true,
      sfx: true,
      lang: null,
      difficulty: 'pro'
    };
  }
  function loadSave() {
    const d = defaultSave();
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return d;
      const o = JSON.parse(raw);
      if (!o || typeof o !== 'object') return d;
      const s = Object.assign(d, o);
      if (!Array.isArray(s.unlocked) || !s.unlocked.length) s.unlocked = ['classic'];
      if (!s.challengeStars || typeof s.challengeStars !== 'object') s.challengeStars = {};
      s.bestScore = Number(s.bestScore) || 0;
      s.totalStrikes = Number(s.totalStrikes) || 0;
      s.totalGames = Number(s.totalGames) || 0;
      s.bgm = s.bgm !== false;
      s.sfx = s.sfx !== false;
      return s;
    } catch (e) { return d; }
  }
  function saveState() {
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(G.save)); } catch (e) {}
  }

  const G = {
    lang: 'ko',
    save: null,
    screen: 'title',      // title | game | challenge | balls
    phase: 'idle',        // idle | aim | rolling | resolving | sweeping | ai | result
    mode: 'solo',         // solo | ai | challenge
    difficulty: 'pro',
    frames: { player: [], ai: [] },
    frameIdx: 0,
    standing: ALL_PINS.slice(),
    strikeStreak: 0,
    aimPins: [],
    ballX: 0,
    ballDef: null,
    sim: null,
    evIdx: 0,
    trail: [],
    trailAcc: 0,
    timeScale: 1,
    simAcc: 0,
    sweepK: 0,
    sweepResolve: null,
    aimPreview: null,
    flowId: 0,
    chIdx: 0,
    chAttempt: 1,
    warp: 1,
    bgmDuckTimer: null,
    lastResult: null
  };

  const canvas = $('lane');
  const renderer = new window.StrikeRenderer(canvas);
  const audio = new window.StrikeAudio();

  function t(key, vars) { return I18N.t(G.lang, key, vars); }
  function ballById(id) { for (let i = 0; i < BALLS.length; i++) if (BALLS[i].id === id) return BALLS[i]; return BALLS[0]; }
  function ballName(def) { return def.name[G.lang] || def.name.ko; }
  function ballDesc(def) { return def.desc[G.lang] || def.desc.ko; }
  function stageName(st) { return st.name[G.lang] || st.name.ko; }
  function stageTeaser(st) { return st.teaser[G.lang] || st.teaser.ko; }
  function aiName() { const d = AI_DIFF[G.difficulty]; return d.name[G.lang] || d.name.ko; }

  /* ============================================================
     WARP-AWARE TIMERS (tests can speed up the flow)
     ============================================================ */
  const waiters = [];
  function wait(ms) { return new Promise(function (res) { waiters.push({ t: ms, res: res }); }); }
  function tickWaiters(dtMs) {
    for (let i = waiters.length - 1; i >= 0; i--) {
      waiters[i].t -= dtMs;
      if (waiters[i].t <= 0) {
        const w = waiters.splice(i, 1)[0];
        try { w.res(); } catch (e) {}
      }
    }
  }

  /* ============================================================
     UI HELPERS
     ============================================================ */
  let toastTimer = null;
  function showToast(text, ms) {
    const el = $('toast');
    el.textContent = text;
    el.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, ms || 1800);
  }
  function showToastPersist(text) {
    const el = $('toast');
    el.textContent = text;
    el.hidden = false;
  }
  function hideToast() { $('toast').hidden = true; }

  let modalResolve = null;
  let modalActions = {};
  let modalDismissable = true;
  function openModal(html, opts) {
    opts = opts || {};
    $('modalContent').innerHTML = html;
    $('modalBackdrop').hidden = false;
    $('modalX').hidden = !!opts.noX;
    modalActions = opts.actions || {};
    modalDismissable = opts.dismissable !== false;
    $('modalBox').scrollTop = 0;
    if (modalResolve) { const old = modalResolve; modalResolve = null; old(null); }
    return new Promise(function (resolve) {
      modalResolve = resolve;
      if (opts.after) { try { opts.after($('modalContent')); } catch (e) {} }
    });
  }
  function closeModal(value) {
    $('modalBackdrop').hidden = true;
    $('modalContent').innerHTML = '';
    const r = modalResolve;
    modalResolve = null;
    modalActions = {};
    if (r) r(value);
  }
  $('modalX').addEventListener('click', function () { audio.uiClick(); if (modalDismissable) closeModal(null); });
  $('modalBackdrop').addEventListener('click', function (e) {
    if (e.target === $('modalBackdrop') && modalDismissable) closeModal(null);
  });
  $('modalContent').addEventListener('click', function (e) {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const act = btn.getAttribute('data-action');
    audio.uiClick();
    if (act === 'close') { closeModal(null); return; }
    if (modalActions && modalActions[act]) modalActions[act](btn);
  });

  function drawBallCanvas(cv, def, roll, silhouette) {
    const size = cv.width || 160;
    const ctx = cv.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, size, size);
    window.StrikeRenderer.drawBall(ctx, size / 2, size / 2, size * 0.42, def, roll == null ? 0.7 : roll, 0.3, { silhouette: !!silhouette, glow: !silhouette });
  }

  /* ============================================================
     SCREEN SWITCHING
     ============================================================ */
  const SCREEN_IDS = { title: 'screenTitle', game: 'screenGame', challenge: 'screenChallenge', balls: 'screenBalls' };
  function showScreen(name) {
    G.screen = name;
    G.flowId++;
    document.body.className = 'screen-' + name;
    Object.keys(SCREEN_IDS).forEach(function (k) { $(SCREEN_IDS[k]).hidden = k !== name; });
    $('btnBack').hidden = name === 'title';
    $('miniBoardWrap').hidden = name !== 'game';
    if (name === 'title') { renderTitle(); renderer.setViewTarget(1.04, 0, renderer.H * 0.05); }
    if (name === 'challenge') { renderChallengeList(); }
    if (name === 'balls') { renderBallList(); }
    if (name === 'game') { renderer.setViewTarget(1, 0, 0); }
    updateSoundUI();
  }

  function goHome() {
    G.flowId++;
    G.phase = 'idle';
    G.sim = null;
    G.aimPreview = null;
    drag = null;
    audio.stopRoll();
    closeModal(null);
    renderer.clearBanner();
    renderer.shake = 0;
    renderer.flashA = 0;
    hideToast();
    showScreen('title');
  }

  /* ============================================================
     SOUND / LANGUAGE UI
     ============================================================ */
  function updateSoundUI() {
    $('bgmBtn').classList.toggle('off', !G.save.bgm);
    $('bgmBtn').setAttribute('aria-pressed', String(!!G.save.bgm));
    $('bgmIcon').textContent = G.save.bgm ? '🎵' : '🔇';
    $('sfxBtn').classList.toggle('off', !G.save.sfx);
    $('sfxBtn').setAttribute('aria-pressed', String(!!G.save.sfx));
    $('sfxIcon').textContent = G.save.sfx ? '🔊' : '🔈';
    const btns = document.querySelectorAll('.lang-btn');
    btns.forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-lang') === G.lang); });
  }

  function setLang(lang) {
    if (!I18N.STR[lang]) lang = 'ko';
    G.lang = lang;
    G.save.lang = lang;
    saveState();
    I18N.applyI18n(lang);
    updateSoundUI();
    renderTitle();
    if (G.screen === 'challenge') renderChallengeList();
    if (G.screen === 'balls') renderBallList();
    if (G.screen === 'game') { updateHud(); updateScorebar(); updateChHud(); setHint(); }
    if (G.lastResult && !$('modalBackdrop').hidden && G.lastResult.reopen) G.lastResult.reopen();
  }

  /* ============================================================
     TITLE
     ============================================================ */
  function totalStars() {
    let n = 0;
    STAGES.forEach(function (s) { n += G.save.challengeStars[s.id] || 0; });
    return n;
  }
  function renderTitle() {
    $('recBest').textContent = G.save.bestScore || 0;
    $('recStrikes').textContent = G.save.totalStrikes || 0;
    $('recGames').textContent = G.save.totalGames || 0;
    $('chStarTxt').textContent = '★ ' + totalStars() + ' / ' + (STAGES.length * 3);
    $('ballCntTxt').textContent = G.save.unlocked.length + ' / ' + BALLS.length;
    document.querySelectorAll('#diffChips button').forEach(function (b) {
      b.classList.toggle('on', b.getAttribute('data-diff') === G.difficulty);
    });
  }

  /* ============================================================
     MINI SCOREBOARD + FULL SCORECARD
     ============================================================ */
  function miniHeadHTML() {
    let html = '<div class="mb-head">';
    for (let f = 0; f < 10; f++) html += '<span>' + (f + 1) + '</span>';
    html += '</div>';
    return html;
  }

  function miniRowHTML(frames, curFrame, isAi) {
    const sc = SC.scoreFrames(frames);
    let html = '<div class="mb-row' + (isAi ? ' ai-row' : '') + '">';
    for (let f = 0; f < 10; f++) {
      const fr = frames[f] || [];
      const marks = SC.frameMarks(fr, f).join('');
      const cum = sc.frames[f].cumulative;
      const cls = ['mcell'];
      if (f === curFrame) cls.push('cur');
      if (marks.indexOf('X') >= 0) cls.push('strike');
      if (marks.indexOf('/') >= 0) cls.push('spare');
      html += '<div class="' + cls.join(' ') + '" data-frame="' + f + '">' +
        '<span class="mm">' + (marks || '·') + '</span>' +
        '<span class="mt">' + (cum == null ? '' : cum) + '</span>' +
        '</div>';
    }
    html += '</div>';
    return html;
  }

  function updateScorebar() {
    const wrap = $('miniBoard');
    if (!wrap) return;
    if (G.mode === 'challenge') {
      wrap.innerHTML = '<div class="mb-row"><div class="mcell cur" style="width:auto;padding:0 8px"><span class="mm" style="font-size:10px">' + escapeHtml(t('chTitle')) + '</span></div></div>';
      return;
    }
    let html = miniHeadHTML() + miniRowHTML(G.frames.player, G.frameIdx, false);
    if (G.mode === 'ai') html += miniRowHTML(G.frames.ai, G.frameIdx, true);
    wrap.innerHTML = html;
    // scroll current frame into view
    requestAnimationFrame(function () {
      const cur = wrap.querySelector('.mb-row:first-child .mcell.cur');
      if (cur && wrap.scrollWidth > wrap.clientWidth) {
        const target = cur.offsetLeft - wrap.clientWidth / 2 + cur.offsetWidth / 2;
        wrap.scrollLeft = Math.max(0, target);
      }
    });
  }

  function buildScorecardHTML() {
    const showAi = G.mode === 'ai';
    const scP = SC.scoreFrames(G.frames.player);
    const scA = showAi ? SC.scoreFrames(G.frames.ai) : null;
    function gridFor(frames, sc, labelCls, labelText, curFrame) {
      let h = '<div class="sc-head"></div>';
      for (let f = 0; f < 10; f++) h += '<div class="sc-head">' + (f + 1) + '</div>';
      h += '<div class="sc-head">' + escapeHtml(t('hudTotal')) + '</div>';
      h += '<div class="sc-label ' + labelCls + '">' + escapeHtml(labelText) + '</div>';
      for (let f = 0; f < 10; f++) {
        const fr = frames[f] || [];
        const marks = SC.frameMarks(fr, f);
        const cellCls = 'sc-cell ' + labelCls + (f === curFrame ? ' cur' : '');
        let rolls = '';
        for (let k = 0; k < 3; k++) {
          const m = marks[k] == null ? '' : marks[k];
          const mc = m === 'X' ? ' x' : (m === '/' ? ' sp' : (m === '–' ? ' z' : ''));
          rolls += '<span class="sc-roll' + mc + '">' + (m === '–' ? '–' : m) + '</span>';
        }
        h += '<div class="' + cellCls + '"><div class="sc-rolls">' + rolls + '</div><div class="sc-cum">' + (sc.frames[f].cumulative == null ? '' : sc.frames[f].cumulative) + '</div></div>';
      }
      h += '<div class="sc-total ' + labelCls + '">' + (sc.total == null ? '–' : sc.total) + '</div>';
      return h;
    }
    let html = '<div class="m-kicker">' + escapeHtml(t('hudBoard')) + '</div>' +
      '<h3 class="m-title">' + escapeHtml(t('hudBoard')) + '</h3>' +
      '<div class="sc-wrap"><div class="sc-grid">' +
      gridFor(G.frames.player, scP, 'me', t('hudMe'), G.frameIdx) +
      (showAi ? gridFor(G.frames.ai, scA, 'ai', aiName().replace(/\s?AI$/, '').slice(0, 6), G.frameIdx) : '') +
      '</div></div>' +
      '<div class="sc-legend">X = ' + escapeHtml(t('bStrike')) + ' · / = ' + escapeHtml(t('bSpare')) + ' · – = 0</div>' +
      '<div class="m-actions"><button type="button" class="m-btn" data-action="close">' + escapeHtml(t('resClose')) + '</button></div>';
    return html;
  }

  function openScorecard() {
    if (G.screen !== 'game' || G.mode === 'challenge') return;
    openModal(buildScorecardHTML(), { dismissable: true, actions: {} });
  }

  /* ============================================================
     HUD
     ============================================================ */
  function playerLiveTotal() {
    if (G.mode === 'challenge') return null;
    const sc = SC.scoreFrames(G.frames.player);
    for (let f = 9; f >= 0; f--) if (sc.frames[f].cumulative != null) return sc.frames[f].cumulative;
    // partial: sum of pins knocked so far
    let sum = 0;
    for (let f = 0; f < 10; f++) (G.frames.player[f] || []).forEach(function (r) { sum += r; });
    return sum;
  }
  function aiLiveTotal() {
    const sc = SC.scoreFrames(G.frames.ai);
    for (let f = 9; f >= 0; f--) if (sc.frames[f].cumulative != null) return sc.frames[f].cumulative;
    let sum = 0;
    for (let f = 0; f < 10; f++) (G.frames.ai[f] || []).forEach(function (r) { sum += r; });
    return sum;
  }

  function setHint() {
    const el = $('hudHint');
    el.classList.remove('fade');
    if (G.mode === 'challenge') {
      el.textContent = t('hudHint');
    } else {
      const fr = G.frames.player[G.frameIdx] || [];
      if (fr.length >= 1 && G.frameIdx < 9) el.textContent = t('hudHint2');
      else if (G.frameIdx === 9) el.textContent = t('hudHint10');
      else el.textContent = t('hudHint');
    }
  }

  function updateChHud() {
    const hud = $('chHud');
    if (G.mode !== 'challenge' || G.screen !== 'game') { hud.hidden = true; return; }
    hud.hidden = false;
    const st = STAGES[G.chIdx];
    $('chHudStage').textContent = t('chStage') + ' ' + (G.chIdx + 1);
    $('chHudName').textContent = stageName(st);
    $('chHudPins').textContent = t('hudPinsLeft') + ' ' + G.standing.length + t('hudPinsUnit');
    const triesLeft = Math.max(0, 4 - G.chAttempt);
    const dots = $('chHudTries').querySelectorAll('i');
    dots.forEach(function (d, i) { d.classList.toggle('off', i >= triesLeft); });
  }

  function updateHud() {
    if (G.screen !== 'game') return;
    const isCh = G.mode === 'challenge';
    $('hudFrameNum').textContent = isCh ? String(G.chIdx + 1) : String(G.frameIdx + 1);
    $('hudFrameLabel').textContent = isCh ? t('chStage') : t('hudFrame');
    $('hudTotal').parentElement.style.display = isCh ? 'none' : '';
    const fr = isCh ? [] : (G.frames.player[G.frameIdx] || []);
    const ballNo = Math.min(fr.length + 1, 3);
    let turnTxt;
    if (G.phase === 'ai') turnTxt = t('tAiTurn');
    else if (!isCh && SC.frameComplete(fr, G.frameIdx)) turnTxt = t('hudMe') + ' · ✓';
    else turnTxt = t('hudMe') + ' · ' + ballNo + t('hudBall');
    $('hudTurn').textContent = turnTxt;
    const total = playerLiveTotal();
    $('hudTotal').textContent = total == null ? '–' : total;
    // AI pill
    const vs = $('vsPill');
    if (G.mode === 'ai') {
      vs.hidden = false;
      $('vsMe').textContent = aiLiveTotal0(G.frames.player);
      $('vsAi').textContent = aiLiveTotal0(G.frames.ai);
      $('vsAiName').textContent = aiName();
    } else {
      vs.hidden = true;
    }
    updateChHud();
    $('posSlider').value = (G.ballX / 0.405).toFixed(2);
    function aiLiveTotal0(frames) {
      const sc = SC.scoreFrames(frames);
      for (let f = 9; f >= 0; f--) if (sc.frames[f].cumulative != null) return sc.frames[f].cumulative;
      let sum = 0;
      for (let f = 0; f < 10; f++) (frames[f] || []).forEach(function (r) { sum += r; });
      return sum;
    }
  }

  /* ============================================================
     BALL SELECTION / UNLOCKS
     ============================================================ */
  function ballUnlockInfo(def) {
    const u = def.unlock;
    if (u.type === 'free') return { text: t('blCondFree'), cur: 1, max: 1, done: true };
    if (u.type === 'strikes') {
      const cur = Math.min(u.n, G.save.totalStrikes);
      return { text: t('blCondStrikes', { n: u.n }), cur: cur, max: u.n, done: G.save.totalStrikes >= u.n };
    }
    const cur = Math.min(u.n, G.save.bestScore);
    return { text: t('blCondScore', { n: u.n }), cur: cur, max: u.n, done: G.save.bestScore >= u.n };
  }

  function isUnlocked(def) { return G.save.unlocked.indexOf(def.id) >= 0; }

  function checkUnlocks() {
    const newly = [];
    BALLS.forEach(function (def) {
      if (isUnlocked(def)) return;
      const info = ballUnlockInfo(def);
      if (info.done) {
        G.save.unlocked.push(def.id);
        newly.push(def);
      }
    });
    if (newly.length) saveState();
    return newly;
  }

  function selectBall(id, silent) {
    G.save.selectedBall = id;
    G.ballDef = ballById(id);
    saveState();
    if (!silent) showToast(t('toastBallSelected', { name: ballName(G.ballDef) }));
    if (G.screen === 'balls') renderBallList();
  }

  async function showUnlockModal(def) {
    const html = '<div class="m-kicker">BALL COLLECTION</div>' +
      '<div class="m-burst">' + escapeHtml(t('bUnlock')) + '</div>' +
      '<div class="m-unlock-ball"><canvas id="unlockCanvas" width="236" height="236"></canvas></div>' +
      '<h3 class="m-title">' + escapeHtml(ballName(def)) + '</h3>' +
      '<p class="m-sub">' + escapeHtml(ballDesc(def)) + '</p>' +
      '<div class="m-actions">' +
      '<button type="button" class="m-btn primary" data-action="equip">' + escapeHtml(t('resEquip')) + '</button>' +
      '<button type="button" class="m-btn" data-action="later">' + escapeHtml(t('resClose')) + '</button>' +
      '</div>';
    const res = await openModal(html, {
      dismissable: false,
      actions: {
        equip: function () { selectBall(def.id, true); audio.select(); showToast(t('toastUnlockEquip', { name: ballName(def) })); closeModal('equip'); },
        later: function () { closeModal('later'); }
      },
      after: function (root) {
        const cv = root.querySelector('#unlockCanvas');
        if (cv) drawBallCanvas(cv, def, 0.75, false);
      }
    });
    return res;
  }

  /* ============================================================
     CLASSIC / AI GAME
     ============================================================ */
  function resetPinsTo(ids) {
    G.standing = ids.slice().sort(function (a, b) { return a - b; });
    G.aimPins = G.standing.map(function (id) {
      return { id: id, x: PIN_SPOTS[id][0], z: PIN_SPOTS[id][1], state: 'standing', fall: 0, fx: 0, fz: 1, alpha: 1 };
    });
    G.sim = null;
    G.trail = [];
    G.sweepK = 0;
  }

  function beginAim() {
    G.phase = 'aim';
    G.aimPreview = null;
    G.evIdx = 0;
    G.timeScale = 1;
    G.sweepK = 0;
    renderer.setViewTarget(1, 0, 0);
    $('dragPill').hidden = true;
    updateScorebar();
    updateHud();
    setHint();
  }

  function startClassic(opponent) {
    audio.resume();
    G.flowId++;
    G.mode = opponent ? 'ai' : 'solo';
    G.frames = { player: [], ai: [] };
    for (let i = 0; i < 10; i++) { G.frames.player.push([]); G.frames.ai.push([]); }
    G.frameIdx = 0;
    G.strikeStreak = 0;
    G.ballDef = ballById(G.save.selectedBall);
    G.ballX = 0;
    resetPinsTo(ALL_PINS);
    renderer.clearBanner();
    hideToast();
    showScreen('game');
    beginAim();
  }

  function startChallenge(idx) {
    audio.resume();
    G.flowId++;
    G.mode = 'challenge';
    G.chIdx = clamp(idx, 0, STAGES.length - 1);
    G.chAttempt = 1;
    G.ballDef = ballById(G.save.selectedBall);
    G.ballX = 0;
    resetPinsTo(STAGES[G.chIdx].pins);
    renderer.clearBanner();
    hideToast();
    showScreen('game');
    beginAim();
  }

  /* ---------- throwing ---------- */
  function launchThrow(params) {
    if (G.phase !== 'aim') return false;
    G.phase = 'rolling';
    G.ballX = clamp(params.x, -0.405, 0.405);
    G.aimPreview = null;
    G.trail = [];
    G.trailAcc = 0;
    G.evIdx = 0;
    G.sim = new P.RollSim({
      x: G.ballX,
      targetOffset: params.targetOffset || 0,
      spin: params.spin || 0,
      speed: params.speed || 8.6,
      standing: G.standing,
      ball: G.ballDef.physics
    });
    G.lastParams = params;
    G.timeScale = 1;
    G.simAcc = 0;
    $('dragPill').hidden = true;
    $('hudHint').classList.add('fade');
    audio.resume();
    audio.startRoll();
    audio.vibrate(8);
    updateHud();
    return true;
  }

  function quickThrow() {
    if (G.screen !== 'game' || G.phase !== 'aim') return;
    audio.uiClick();
    launchThrow({ x: G.ballX, targetOffset: 0, spin: 0, speed: 8.6 });
  }

  function setBallX(x) {
    G.ballX = clamp(x, -0.405, 0.405);
    $('posSlider').value = (G.ballX / 0.405).toFixed(2);
  }

  /* ---------- gesture input ---------- */
  let drag = null;

  function pointerPos(e) {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  function computeThrowFromDrag(d) {
    const up = d.sy - d.cy;
    const dx = d.cx - d.sx;
    const H = renderer.H;
    const power = clamp((up - 26) / (H * 0.24), 0.05, 1);
    const speed = 6.1 + power * 3.6;
    const aimNorm = clamp(dx / Math.max(70, up), -1, 1);
    const targetOffset = aimNorm * 0.82;
    let spin = 0;
    const cx = dx, cy = d.cy - d.sy;
    const clen = Math.hypot(cx, cy);
    if (d.path.length >= 3 && clen > 36) {
      let best = 0;
      for (let i = 1; i < d.path.length - 1; i++) {
        const px = d.path[i].x - d.sx, py = d.path[i].y - d.sy;
        const cross = (cx * py - cy * px) / clen;
        if (Math.abs(cross) > Math.abs(best)) best = cross;
      }
      spin = clamp(-best / (clen * 0.20), -1, 1);
    }
    return { x: G.ballX, targetOffset: targetOffset, spin: spin, speed: speed, power: power, aimNorm: aimNorm, up: up };
  }

  function updateDragPreview() {
    if (!drag || drag.mode !== 'swipe') return;
    const up = drag.sy - drag.cy;
    if (up < 12) { G.aimPreview = null; $('dragPill').hidden = true; return; }
    const params = computeThrowFromDrag(drag);
    let path = [];
    try { path = P.previewPath({ x: params.x, targetOffset: params.targetOffset, spin: params.spin, speed: params.speed, ball: G.ballDef.physics }); } catch (e) { path = []; }
    G.aimPreview = { path: path, params: params };
    const pill = $('dragPill');
    pill.hidden = false;
    $('dpPowerFill').style.width = Math.round(params.power * 100) + '%';
    $('dpPowerTxt').textContent = t('hudPower') + ' ' + Math.round(params.power * 100) + '%';
    const sp = params.spin;
    $('dpSpinTxt').textContent = sp < -0.12 ? t('hudHookL') : (sp > 0.12 ? t('hudHookR') : t('hudHook0'));
  }

  canvas.addEventListener('pointerdown', function (e) {
    if (G.screen !== 'game' || G.phase !== 'aim') return;
    if (e.button != null && e.button > 0) return;
    audio.resume();
    const p = pointerPos(e);
    drag = { id: e.pointerId, mode: null, sx: p.x, sy: p.y, cx: p.x, cy: p.y, x0: G.ballX, path: [{ x: p.x, y: p.y }] };
    try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    e.preventDefault();
  });
  canvas.addEventListener('pointermove', function (e) {
    if (!drag || e.pointerId !== drag.id) return;
    const p = pointerPos(e);
    drag.cx = p.x; drag.cy = p.y;
    const dx = p.x - drag.sx, dy = p.y - drag.sy;
    if (!drag.mode && Math.hypot(dx, dy) > 9) {
      drag.mode = Math.abs(dy) > Math.abs(dx) * 0.5 ? 'swipe' : 'slide';
      if (drag.mode === 'slide') { $('hudHint').textContent = t('hudHintSlide'); }
    }
    if (drag.path.length < 110) drag.path.push({ x: p.x, y: p.y });
    if (drag.mode === 'slide') {
      const pxPerM = renderer.pxPerM(0);
      setBallX(drag.x0 + dx / pxPerM);
    } else if (drag.mode === 'swipe') {
      updateDragPreview();
    }
    e.preventDefault();
  });
  function endDrag(e) {
    if (!drag || (e && e.pointerId !== drag.id)) return;
    const d = drag;
    drag = null;
    G.aimPreview = null;
    $('dragPill').hidden = true;
    if (d.mode === 'swipe' && G.phase === 'aim' && G.screen === 'game') {
      const up = d.sy - d.cy;
      if (up > 44 && d.cy < d.sy) {
        const params = computeThrowFromDrag(d);
        launchThrow(params);
      } else if (up <= 44) {
        showToast(t('hudHint'), 1500);
      }
    } else if (d.mode === 'slide') {
      setHint();
    }
  }
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  window.addEventListener('keydown', function (e) {
    if (G.screen === 'game' && G.phase === 'aim') {
      if (e.key === 'ArrowLeft') { setBallX(G.ballX - 0.03); e.preventDefault(); }
      else if (e.key === 'ArrowRight') { setBallX(G.ballX + 0.03); e.preventDefault(); }
      else if (e.key === ' ' || e.key === 'Enter') { quickThrow(); e.preventDefault(); }
      else if (e.key === 'r' || e.key === 'R') { setBallX(0); }
    } else if (e.key === 'Escape') {
      if (!$('modalBackdrop').hidden && modalDismissable) closeModal(null);
      else if (G.screen === 'challenge' || G.screen === 'balls') showScreen('title');
    }
  });

  /* ---------- physics events → audio / particles ---------- */
  function drainSimEvents(sim) {
    while (G.evIdx < sim.events.length) {
      const e = sim.events[G.evIdx++];
      if (e.type === 'pinHit') {
        audio.pinHit(e.strength);
        renderer.spawnPinSparks(e.x, e.z, e.strength);
        renderer.addShake(1.2 + e.strength * 2.8);
        audio.vibrate(Math.round(Math.min(30, 8 + e.strength * 14)));
      } else if (e.type === 'pinClack') {
        audio.pinClack(e.strength);
        renderer.spawnClackPuff(e.x, e.z);
      } else if (e.type === 'gutter') {
        audio.gutter();
        renderer.addShake(2);
      } else if (e.type === 'wall') {
        audio.wall();
        renderer.addShake(2.5);
      }
    }
  }

  /* ---------- roll resolution: classic / AI ---------- */
  function isSplit(ids) {
    if (ids.indexOf(1) >= 0 || ids.length < 2) return false;
    const cols = ids.map(function (id) { return Math.round(PIN_SPOTS[id][0] / 0.1524); }).sort(function (a, b) { return a - b; });
    for (let i = 1; i < cols.length; i++) if (cols[i] - cols[i - 1] > 1) return true;
    return false;
  }

  function sweepAway() {
    return new Promise(function (resolve) {
      G.phase = 'sweeping';
      G.sweepK = 0;
      G.sweepResolve = resolve;
      renderer.setViewTarget(1, 0, 0);
      updateHud();
    });
  }

  function duckBgm(ms) {
    audio.duck(true);
    if (G.bgmDuckTimer) clearTimeout(G.bgmDuckTimer);
    G.bgmDuckTimer = setTimeout(function () { audio.duck(false); }, ms || 1800);
  }

  async function onRollFinished() {
    const sim = G.sim;
    const fid = G.flowId;
    const sampled = { n: sim.knockedIds.length, remaining: sim.remainingIds, gutter: sim.gutter };
    const prevStanding = G.standing.slice();
    G.standing = sampled.remaining;
    updateHud();

    if (G.mode === 'challenge') {
      await resolveChallenge(sim, sampled.n, sampled.remaining, prevStanding, fid);
      return;
    }

    const f = G.frameIdx;
    const fr = G.frames.player[f];
    const wasFirst = fr.length === 0;
    fr.push(sampled.n);

    let kind;
    const isStrikeBall = sampled.n === 10 && prevStanding.length === 10;
    if (isStrikeBall) kind = 'strike';
    else if (sampled.remaining.length === 0) kind = 'spare';
    else if (sampled.n === 0) kind = sim.gutter ? 'gutter' : 'miss';
    else kind = 'open';

    if (kind === 'strike') { G.strikeStreak++; G.save.totalStrikes = (G.save.totalStrikes || 0) + 1; }
    else G.strikeStreak = 0;

    const splitNow = wasFirst && kind === 'open' && isSplit(sampled.remaining);
    const newly = checkUnlocks();
    updateScorebar();
    updateHud();

    // ---- celebration FX ----
    if (kind === 'strike') {
      const s = G.strikeStreak;
      let bText = t('bStrike'), bSub = t('sStrike'), bStyle = 'strike';
      if (s >= 5) { bText = t('bFive'); bSub = t('sFive'); bStyle = 'big'; }
      else if (s === 4) { bText = t('bFour'); bSub = t('sFour'); bStyle = 'big'; }
      else if (s === 3) { bText = t('bTurkey'); bSub = t('sTurkey'); bStyle = 'big'; }
      else if (s === 2) { bText = t('bDouble'); bSub = t('sDouble'); bStyle = 'big'; }
      renderer.showBanner(bText, bSub, bStyle, 1.75);
      if (s >= 3) audio.turkey(); else if (s === 2) audio.doubleStrike(); else audio.strike();
      renderer.confetti(s >= 2 ? 'strike' : 'strike');
      renderer.flashScreen('#fff7d0', 0.42 + Math.min(0.25, s * 0.05));
      renderer.addShake(9 + Math.min(6, s * 1.5));
      audio.vibrate([22, 30, 45, 30, 70]);
      duckBgm(1900);
      await wait(1550);
    } else if (kind === 'spare') {
      renderer.showBanner(t('bSpare'), t('sSpare'), 'spare', 1.5);
      audio.spare();
      renderer.confetti('spare');
      renderer.flashScreen('#bff4ff', 0.28);
      renderer.addShake(6);
      audio.vibrate([18, 26, 40]);
      duckBgm(1400);
      await wait(1200);
    } else if (kind === 'gutter' || kind === 'miss') {
      renderer.showBanner(kind === 'gutter' ? t('bGutter') : t('bMiss'), kind === 'gutter' ? t('sGutter') : t('sMiss'), 'cool', 1.35);
      await wait(750);
    } else if (splitNow) {
      renderer.showBanner(t('bSplit'), t('sSplit'), 'cool', 1.35);
      audio.failTone();
      await wait(850);
    } else {
      await wait(650);
    }
    if (fid !== G.flowId) return;

    // ---- sweep knocked pins away ----
    await sweepAway();
    if (fid !== G.flowId) return;

    // ---- unlock popups ----
    if (newly.length) {
      audio.unlockChime();
      for (let i = 0; i < newly.length; i++) {
        await showUnlockModal(newly[i]);
        if (fid !== G.flowId) return;
      }
    }

    const done = SC.frameComplete(G.frames.player[f], f);
    if (!done) {
      // 10th-frame strike resets a fresh rack of ten pins for the bonus ball
      resetPinsTo(sampled.remaining.length === 0 ? ALL_PINS : sampled.remaining);
      beginAim();
      return;
    }

    // frame done → AI turn
    if (G.mode === 'ai') {
      resetPinsTo(ALL_PINS);
      G.phase = 'ai';
      updateHud();
      await runAiFrame(f, fid);
      if (fid !== G.flowId) return;
    }

    if (f >= 9) { await endClassic(fid); return; }

    G.frameIdx = f + 1;
    resetPinsTo(ALL_PINS);
    beginAim();
  }

  async function resolveChallenge(sim, n, remaining, prevStanding, fid) {
    const stage = STAGES[G.chIdx];
    const cleared = remaining.length === 0;
    updateHud();
    if (cleared) {
      const stars = Math.max(1, 4 - G.chAttempt);
      const old = G.save.challengeStars[stage.id] || 0;
      if (stars > old) G.save.challengeStars[stage.id] = stars;
      saveState();
      const isStrike = n === 10 && prevStanding.length === 10;
      if (isStrike) {
        renderer.showBanner(t('bStrike'), t('sStrike'), 'strike', 1.65);
        audio.strike(); renderer.confetti('strike'); renderer.flashScreen('#fff7d0', 0.42);
      } else {
        renderer.showBanner(t('bSpare'), t('sClear'), 'spare', 1.7);
        audio.spare(); renderer.confetti('spare'); renderer.flashScreen('#bff4ff', 0.28);
      }
      renderer.addShake(8);
      audio.vibrate([22, 30, 55]);
      duckBgm(1600);
      await wait(1450);
      if (fid !== G.flowId) return;
      await sweepAway();
      if (fid !== G.flowId) return;
      for (let i = 0; i < stars; i++) { audio.starChime(i); await wait(210); if (fid !== G.flowId) return; }
      G.phase = 'result';
      const res = await showChallengeClearModal(stage, stars);
      if (fid !== G.flowId) return;
      if (res === 'next' && G.chIdx + 1 < STAGES.length) startChallenge(G.chIdx + 1);
      else if (res === 'retry') startChallenge(G.chIdx);
      else showScreen('challenge');
    } else {
      if (n === 0) {
        renderer.showBanner(sim.gutter ? t('bGutter') : t('bMiss'), sim.gutter ? t('sGutter') : t('sMiss'), 'cool', 1.2);
      }
      G.chAttempt++;
      updateHud();
      await wait(800);
      if (fid !== G.flowId) return;
      await sweepAway();
      if (fid !== G.flowId) return;
      if (G.chAttempt > 3) {
        G.phase = 'result';
        renderer.showBanner(t('bFail'), t('sFail'), 'lose', 1.4);
        audio.failTone();
        const res = await showChallengeFailModal(stage);
        if (fid !== G.flowId) return;
        if (res === 'retry') startChallenge(G.chIdx);
        else showScreen('challenge');
      } else {
        resetPinsTo(stage.pins);
        beginAim();
      }
    }
  }

  /* ---------- AI ---------- */
  function aiRollsForFrame(d, f) {
    const R = Math.random;
    function r1() {
      if (R() < d.strike) return 10;
      if (R() < 0.06) return 0;
      return d.minR + Math.floor(R() * (d.maxR - d.minR + 1));
    }
    function r2(rem) {
      if (R() < d.spare) return rem;
      if (R() < 0.08) return 0;
      return Math.floor(R() * rem);
    }
    const rolls = [];
    if (f < 9) {
      const a = r1(); rolls.push(a);
      if (a < 10) rolls.push(r2(10 - a));
    } else {
      const a = r1(); rolls.push(a);
      if (a === 10) {
        const b = r1(); rolls.push(b);
        if (b === 10) rolls.push(r1());
        else rolls.push(r2(10 - b));
      } else {
        const b = r2(10 - a); rolls.push(b);
        if (a + b === 10) rolls.push(Math.min(10, R() < d.strike ? 10 : 4 + Math.floor(R() * 6)));
      }
    }
    return rolls;
  }

  async function runAiFrame(f, fid) {
    const d = AI_DIFF[G.difficulty];
    const rolls = aiRollsForFrame(d, f);
    showToast(t('tAiTurn'), 900);
    await wait(380);
    if (fid !== G.flowId) return;
    for (let i = 0; i < rolls.length; i++) {
      const r = rolls[i];
      G.frames.ai[f].push(r);
      updateScorebar();
      updateHud();
      let msg;
      if (r === 10) msg = '💥 ' + t('bStrike');
      else if (r === 0) msg = '😅 0 ' + t('pinsUnit');
      else msg = r + ' ' + t('pinsUnit');
      showToast('🤖 ' + aiName() + ' · ' + msg, 900);
      if (r === 10) audio.spare(); else audio.pinClack(0.7);
      await wait(560);
      if (fid !== G.flowId) return;
    }
    updateScorebar();
    updateHud();
    await wait(200);
  }

  /* ---------- game end ---------- */
  function countFrameStats(frames) {
    let strikes = 0, spares = 0;
    for (let f = 0; f < 10; f++) {
      const fr = frames[f] || [];
      if (f < 9) {
        if (fr[0] === 10) strikes++;
        else if (fr.length === 2 && fr[0] + fr[1] === 10) spares++;
      } else {
        if (fr[0] === 10) strikes++;
        if (fr.length >= 2 && fr[0] !== 10 && fr[0] + fr[1] === 10) spares++;
      }
    }
    return { strikes: strikes, spares: spares };
  }

  async function endClassic(fid) {
    G.phase = 'result';
    const scP = SC.scoreFrames(G.frames.player);
    const total = scP.total || 0;
    const prevBest = G.save.bestScore;
    const isNewRecord = total > prevBest;
    if (isNewRecord) G.save.bestScore = total;
    G.save.totalGames = (G.save.totalGames || 0) + 1;
    const newly = checkUnlocks();
    saveState();
    updateScorebar();
    updateHud();
    renderTitleSafe();

    let aiTotal = null, verdict = null;
    if (G.mode === 'ai') {
      const scA = SC.scoreFrames(G.frames.ai);
      aiTotal = scA.total || 0;
      verdict = total > aiTotal ? 'win' : (total < aiTotal ? 'lose' : 'draw');
      if (verdict === 'win') { renderer.showBanner(t('bWin'), t('sWin'), 'win', 2.0); audio.winFanfare(); renderer.confetti('win'); renderer.flashScreen('#fff3c4', 0.35); duckBgm(2200); }
      else if (verdict === 'lose') { renderer.showBanner(t('bLose'), t('sLose'), 'lose', 1.8); audio.loseTone(); }
      else { renderer.showBanner(t('bDraw'), t('sDraw'), 'spare', 1.8); audio.spare(); }
    } else {
      if (total >= 300) { renderer.showBanner('PERFECT!', t('resPerfect'), 'win', 2.3); audio.winFanfare(); renderer.confetti('gold'); duckBgm(2400); }
      else if (isNewRecord && total > 0) { renderer.showBanner(t('bRecord'), t('sRecord'), 'win', 2.0); audio.winFanfare(); renderer.confetti('gold'); duckBgm(2200); }
      else if (total >= 160) { renderer.showBanner('GREAT!', '', 'spare', 1.5); audio.spare(); }
      else { audio.uiClick(); }
    }
    await wait(1250);
    if (fid !== G.flowId) return;

    const res = await showResultModal({ total: total, aiTotal: aiTotal, verdict: verdict, isNewRecord: isNewRecord, prevBest: prevBest, newly: newly });
    if (fid !== G.flowId) return;
    if (newly.length) {
      audio.unlockChime();
      for (let i = 0; i < newly.length; i++) {
        await showUnlockModal(newly[i]);
        if (fid !== G.flowId) return;
      }
    }
    if (res === 'again') startClassic(G.mode === 'ai');
    else goHome();
  }

  function renderTitleSafe() {
    try { renderTitle(); } catch (e) {}
  }

  function showResultModal(info) {
    const st = countFrameStats(G.frames.player);
    const perfect = info.total >= 300;
    let html = '<div class="m-kicker">' + escapeHtml(t('resTitle')) + '</div>';
    if (perfect) html += '<div class="m-burst">300</div>';
    if (info.verdict === 'win') html += '<div class="m-verdict win">' + escapeHtml(t('bWin')) + '</div>';
    else if (info.verdict === 'lose') html += '<div class="m-verdict lose">' + escapeHtml(t('bLose')) + '</div>';
    else if (info.verdict === 'draw') html += '<div class="m-verdict draw">' + escapeHtml(t('bDraw')) + '</div>';
    else html += '<h3 class="m-title">' + escapeHtml(t('resTitle')) + '</h3>';

    if (G.mode === 'ai') {
      html += '<div class="m-score-duo">' +
        '<div class="m-score-card me"><span>' + escapeHtml(t('resScoreMe')) + '</span><b>' + info.total + '</b><small>' + escapeHtml(t('resStrikes')) + ' ' + st.strikes + ' · ' + escapeHtml(t('resSpares')) + ' ' + st.spares + '</small></div>' +
        '<div class="m-score-card ai"><span>' + escapeHtml(t('resScoreAi')) + ' · ' + escapeHtml(aiName()) + '</span><b>' + info.aiTotal + '</b><small>' + (info.verdict === 'win' ? '+ ' : '') + (info.total - info.aiTotal) + '</small></div>' +
        '</div>';
    } else {
      html += '<div class="m-score-duo"><div class="m-score-card me" style="flex:1"><span>' + escapeHtml(t('resScoreMe')) + '</span><b>' + info.total + '</b><small>' + escapeHtml(t('resStrikes')) + ' ' + st.strikes + ' · ' + escapeHtml(t('resSpares')) + ' ' + st.spares + '</small></div></div>';
    }
    html += '<div class="m-stats-row">' +
      '<span class="m-stat-pill">' + escapeHtml(t('resBest')) + '<b>' + G.save.bestScore + '</b></span>' +
      '<span class="m-stat-pill">' + escapeHtml(t('recStrikes')) + '<b>' + G.save.totalStrikes + '</b></span>' +
      '</div>';
    if (info.isNewRecord && info.total > 0) html += '<div class="m-record">🏆 ' + escapeHtml(t('resNewRecord')) + ' ' + info.prevBest + ' → ' + info.total + '</div>';
    if (info.newly && info.newly.length) html += '<p class="m-sub">🎁 ' + escapeHtml(t('sUnlock')) + ' ' + escapeHtml(info.newly.map(function (d) { return ballName(d); }).join(', ')) + '</p>';
    html += '<div class="m-verdict" style="display:none"></div>' +
      '<div class="m-actions">' +
      '<button type="button" class="m-btn primary" data-action="again">' + escapeHtml(t('resPlayAgain')) + '</button>' +
      '<button type="button" class="m-btn" data-action="home">' + escapeHtml(t('resHome')) + '</button>' +
      '</div>';
    return openModal(html, {
      noX: true,
      dismissable: false,
      actions: {
        again: function () { closeModal('again'); },
        home: function () { closeModal('home'); }
      }
    });
  }

  /* ---------- challenge modals ---------- */
  function showChallengeClearModal(stage, stars) {
    let starHtml = '';
    for (let i = 0; i < 3; i++) starHtml += i < stars ? '★' : '<span class="off">★</span>';
    const hasNext = G.chIdx + 1 < STAGES.length;
    const html = '<div class="m-kicker">' + escapeHtml(t('chStage')) + ' ' + (G.chIdx + 1) + '</div>' +
      '<div class="m-burst">' + escapeHtml(t('resChCleared')) + '</div>' +
      '<div class="m-stars">' + starHtml + '</div>' +
      '<h3 class="m-title">' + escapeHtml(stageName(stage)) + '</h3>' +
      '<p class="m-sub">' + escapeHtml(stageTeaser(stage)) + '</p>' +
      '<div class="m-actions">' +
      (hasNext ? '<button type="button" class="m-btn primary" data-action="next">' + escapeHtml(t('resNext')) + '</button>' : '') +
      '<button type="button" class="m-btn' + (hasNext ? '' : ' primary') + '" data-action="retry">' + escapeHtml(t('resRetry')) + '</button>' +
      '</div>' +
      '<div class="m-actions"><button type="button" class="m-btn" data-action="list">' + escapeHtml(t('resList')) + '</button></div>';
    return openModal(html, {
      noX: true,
      dismissable: false,
      actions: {
        next: function () { closeModal('next'); },
        retry: function () { closeModal('retry'); },
        list: function () { closeModal('list'); }
      }
    });
  }

  function showChallengeFailModal(stage) {
    const html = '<div class="m-kicker">' + escapeHtml(t('chStage')) + ' ' + (G.chIdx + 1) + '</div>' +
      '<div class="m-burst" style="color:#9aa6d0;text-shadow:none">' + escapeHtml(t('resChFailed')) + '</div>' +
      '<h3 class="m-title">' + escapeHtml(stageName(stage)) + '</h3>' +
      '<p class="m-sub">' + escapeHtml(t('sFail')) + '</p>' +
      '<div class="m-actions">' +
      '<button type="button" class="m-btn primary" data-action="retry">' + escapeHtml(t('resRetry')) + '</button>' +
      '<button type="button" class="m-btn" data-action="list">' + escapeHtml(t('resList')) + '</button>' +
      '</div>';
    return openModal(html, {
      noX: true,
      dismissable: false,
      actions: {
        retry: function () { closeModal('retry'); },
        list: function () { closeModal('list'); }
      }
    });
  }

  /* ============================================================
     CHALLENGE LIST
     ============================================================ */
  function pinDiagramSVG(standing, locked, dimAll) {
    const W = 120, Hh = 100;
    const standSet = {};
    (standing || []).forEach(function (id) { standSet[id] = true; });
    let defs = '<defs>' +
      '<linearGradient id="pg" x1="0" y1="0" x2="1" y2="1">' +
      '<stop offset="0" stop-color="#ffffff"/><stop offset="0.55" stop-color="#fff3c9"/><stop offset="1" stop-color="#ffc25a"/>' +
      '</linearGradient>' +
      '<radialGradient id="deckg" cx="0.5" cy="0.4" r="0.7"><stop offset="0" stop-color="#5a3a14"/><stop offset="1" stop-color="#2a1a0a"/></radialGradient>' +
      '</defs>';
    let s = '<svg viewBox="0 0 120 100" xmlns="http://www.w3.org/2000/svg">' + defs;
    // lane deck trapezoid
    s += '<polygon points="30,10 90,10 108,94 12,94" fill="url(#deckg)" opacity="0.75"/>';
    s += '<line x1="30" y1="10" x2="90" y2="10" stroke="rgba(255,210,63,0.4)" stroke-width="1"/>';
    for (let id = 1; id <= 10; id++) {
      const sp = PIN_SPOTS[id];
      const px = 60 + sp[0] * 98;
      const py = 16 + ((sp[1] - 18) / 0.792) * 62;
      const isStanding = !!standSet[id];
      let fill, stroke, opacity;
      if (locked || dimAll) {
        fill = isStanding ? '#353d6a' : 'rgba(110,120,180,0.13)';
        stroke = isStanding ? 'rgba(160,175,255,0.35)' : 'rgba(160,175,255,0.10)';
        opacity = isStanding ? 0.95 : 0.55;
      } else {
        fill = isStanding ? 'url(#pg)' : 'rgba(130,140,190,0.20)';
        stroke = isStanding ? 'rgba(40,24,60,0.75)' : 'rgba(150,160,210,0.22)';
        opacity = isStanding ? 1 : 0.6;
      }
      const body = 'M' + px + ',' + (py - 11) +
        ' C' + (px + 3.2) + ',' + (py - 11) + ' ' + (px + 4.4) + ',' + (py - 7.5) + ' ' + (px + 3.3) + ',' + (py - 4.2) +
        ' C' + (px + 2.4) + ',' + (py - 1) + ' ' + (px + 5.6) + ',' + (py + 2.4) + ' ' + (px + 5.6) + ',' + (py + 6.5) +
        ' C' + (px + 5.6) + ',' + (py + 9.8) + ' ' + (px + 3.2) + ',' + (py + 11.6) + ' ' + px + ',' + (py + 11.6) +
        ' C' + (px - 3.2) + ',' + (py + 11.6) + ' ' + (px - 5.6) + ',' + (py + 9.8) + ' ' + (px - 5.6) + ',' + (py + 6.5) +
        ' C' + (px - 5.6) + ',' + (py + 2.4) + ' ' + (px - 2.4) + ',' + (py - 1) + ' ' + (px - 3.3) + ',' + (py - 4.2) +
        ' C' + (px - 4.4) + ',' + (py - 7.5) + ' ' + (px - 3.2) + ',' + (py - 11) + ' ' + px + ',' + (py - 11) + ' Z';
      s += '<g opacity="' + opacity + '">';
      if (isStanding) s += '<ellipse cx="' + px + '" cy="' + (py + 12.6) + '" rx="5.6" ry="1.9" fill="rgba(0,0,0,0.45)"/>';
      s += '<path d="' + body + '" fill="' + fill + '" stroke="' + stroke + '" stroke-width="0.9"/>';
      if (isStanding && !locked && !dimAll) {
        s += '<rect x="' + (px - 3.3) + '" y="' + (py - 3.6) + '" width="6.6" height="1.7" rx="0.6" fill="#ff3d5c"/>';
        s += '<rect x="' + (px - 3.0) + '" y="' + (py - 0.6) + '" width="6.0" height="1.5" rx="0.6" fill="#ff3d5c" opacity="0.9"/>';
        s += '<ellipse cx="' + (px - 1.6) + '" cy="' + (py + 4.6) + '" rx="1.1" ry="3.6" fill="rgba(255,255,255,0.55)"/>';
      }
      s += '</g>';
    }
    s += '</svg>';
    return s;
  }

  function stageUnlocked(idx) {
    if (idx <= 0) return true;
    const prev = STAGES[idx - 1];
    return (G.save.challengeStars[prev.id] || 0) > 0;
  }

  function renderChallengeList() {
    const grid = $('challengeGrid');
    let html = '';
    let nextIdx = -1;
    for (let i = 0; i < STAGES.length; i++) {
      if (stageUnlocked(i) && !(G.save.challengeStars[STAGES[i].id] > 0)) { nextIdx = i; break; }
    }
    for (let i = 0; i < STAGES.length; i++) {
      const st = STAGES[i];
      const unlocked = stageUnlocked(i);
      const stars = G.save.challengeStars[st.id] || 0;
      const starHtml = [0, 1, 2].map(function (k) { return k < stars ? '★' : '<span class="off">★</span>'; }).join('');
      const cls = ['ch-card'];
      if (!unlocked) cls.push('locked');
      if (stars > 0) cls.push('cleared');
      if (i === nextIdx) cls.push('next');
      html += '<button type="button" class="' + cls.join(' ') + '" data-stage="' + i + '"' + (unlocked ? '' : ' disabled') + '>' +
        '<div class="ch-top"><span class="ch-no">' + escapeHtml(t('chStage')) + ' ' + (i + 1) + '</span>' +
        '<span class="ch-diff">' + escapeHtml(t('chDiff_' + st.diff)) + '</span></div>' +
        '<div class="ch-diagram">' + pinDiagramSVG(st.pins, !unlocked, false) + '</div>' +
        '<div class="ch-name">' + escapeHtml(stageName(st)) + '</div>' +
        '<div class="ch-teaser">' + (unlocked ? escapeHtml(stageTeaser(st)) : escapeHtml(t('chLocked'))) + '</div>' +
        '<div class="ch-foot">' +
        '<span class="ch-stars">' + starHtml + '</span>' +
        (unlocked ? '<span class="go">' + escapeHtml(stars > 0 ? t('chReplay') : t('chPlay')) + ' ›</span>' : '<span class="lock">🔒 ' + escapeHtml(t('chLockedTag')) + '</span>') +
        '</div>' +
        '</button>';
    }
    // coming soon
    html += '<div class="ch-card coming">' +
      '<div class="cs-tag">' + escapeHtml(t('chComing')) + '</div>' +
      pinDiagramSVG([1, 2, 3, 5, 8, 9, 10], true, true) +
      '<div class="cs-title">' + escapeHtml(t('chComingTitle')) + '</div>' +
      '<div class="cs-desc">' + escapeHtml(t('chComingDesc')) + '</div>' +
      '</div>';
    grid.innerHTML = html;
    $('chStarsTotal').textContent = '★ ' + totalStars() + ' / ' + (STAGES.length * 3);
  }

  $('challengeGrid').addEventListener('click', function (e) {
    const card = e.target.closest('.ch-card');
    if (!card || card.classList.contains('coming') || card.classList.contains('locked')) return;
    const idx = Number(card.getAttribute('data-stage'));
    audio.resume(); audio.select();
    startChallenge(idx);
  });

  /* ============================================================
     BALL COLLECTION LIST
     ============================================================ */
  function renderBallList() {
    const grid = $('ballGrid');
    let html = '';
    BALLS.forEach(function (def) {
      const unlocked = isUnlocked(def);
      const using = G.save.selectedBall === def.id;
      const info = ballUnlockInfo(def);
      const pct = Math.round(100 * clamp(info.cur / info.max, 0, 1));
      html += '<div class="ball-card' + (unlocked ? '' : ' locked') + '">' +
        '<div class="ball-preview-wrap"><canvas class="ball-preview" width="200" height="200" data-ball-canvas="' + def.id + '"></canvas>' + (unlocked ? '' : '<span class="ball-lock-ico" aria-hidden="true">🔒</span>') + '</div>' +
        '<div class="ball-name"><b>' + escapeHtml(ballName(def)) + '</b>' +
        '<span class="ball-tag ' + (unlocked ? 'owned' : 'locked') + '">' + escapeHtml(unlocked ? (using ? t('blUsing') : t('blUnlocked')) : t('blLocked')) + '</span></div>' +
        '<div class="ball-desc">' + escapeHtml(ballDesc(def)) + '</div>' +
        '<div class="ball-stats">' +
        statRow(t('blStatWeight'), def.stats.weight) +
        statRow(t('blStatHook'), def.stats.hook) +
        statRow(t('blStatPower'), def.stats.power) +
        '</div>' +
        '<div class="ball-unlock">' + escapeHtml(unlocked ? (using ? t('blUsing') : t('blUnlocked')) : info.text) +
        (unlocked || def.unlock.type === 'free' ? '' : ' <b style="color:#ffd23f">' + info.cur + ' / ' + info.max + '</b>') +
        '</div>' +
        (unlocked || def.unlock.type === 'free' ? '' : '<div class="ball-progress"><i style="width:' + pct + '%"></i></div>') +
        '<button type="button" class="bl-btn' + (using ? ' using' : '') + (unlocked ? '' : ' locked') + '" data-ball="' + def.id + '"' + (using ? ' disabled' : '') + '>' +
        escapeHtml(unlocked ? (using ? '✓ ' + t('blUsing') : t('blUse')) : '🔒 ' + t('blLocked')) +
        '</button>' +
        '</div>';
    });
    grid.innerHTML = html;
    $('ballsProgress').textContent = G.save.unlocked.length + ' / ' + BALLS.length;
    $('ballsStats').textContent = t('recBest') + ' ' + G.save.bestScore + ' · ' + t('recStrikes') + ' ' + G.save.totalStrikes;
    // draw previews
    requestAnimationFrame(function () {
      const canvases = grid.querySelectorAll('canvas[data-ball-canvas]');
      canvases.forEach(function (cv) {
        const def = ballById(cv.getAttribute('data-ball-canvas'));
        drawBallCanvas(cv, def, 0.7, !isUnlocked(def));
      });
    });
    function statRow(label, v) {
      const pct2 = Math.round(clamp(v / 5, 0, 1) * 100);
      return '<div class="stat"><span>' + escapeHtml(label) + '</span><i><b style="width:' + pct2 + '%"></b></i></div>';
    }
  }

  $('ballGrid').addEventListener('click', function (e) {
    const btn = e.target.closest('.bl-btn');
    if (!btn) return;
    const id = btn.getAttribute('data-ball');
    const def = ballById(id);
    if (!isUnlocked(def)) {
      showToast(t('blUnlockAt') + ': ' + ballUnlockInfo(def).text, 1800);
      return;
    }
    if (G.save.selectedBall === id) return;
    audio.resume(); audio.select();
    selectBall(id, false);
  });

  /* ============================================================
     MAIN LOOP
     ============================================================ */
  let lastNow = 0;
  let ATTRACT_PINS = null;
  function buildAttractPins() {
    return ALL_PINS.map(function (id) {
      return { id: id, x: PIN_SPOTS[id][0], z: PIN_SPOTS[id][1], state: 'standing', fall: 0, fx: 0, fz: 1, alpha: 1 };
    });
  }

  function buildScene() {
    if (G.screen !== 'game') {
      if (!ATTRACT_PINS) ATTRACT_PINS = buildAttractPins();
      return { pins: ATTRACT_PINS, ball: null, ballDef: G.ballDef, trail: null, aim: null, sweep: 0, hideSign: true };
    }
    const scene = { pins: [], ball: null, ballDef: G.ballDef, trail: null, aim: null, sweep: 0 };
    if (G.phase === 'rolling' || G.phase === 'resolving' || G.phase === 'sweeping') {
      if (G.sim) {
        const k = easeOutCubic(clamp(G.sweepK, 0, 1));
        scene.pins = G.sim.pins.map(function (p) {
          const knocked = p.state !== 'standing';
          return {
            id: p.id, x: p.x, z: p.z + (knocked ? k * 0.35 : 0),
            state: p.state, fall: p.fall, fx: p.fx, fz: p.fz,
            alpha: knocked ? Math.max(0, 1 - k) : 1
          };
        });
        const b = G.sim.ball;
        scene.ball = { x: b.x, z: b.z, roll: b.roll, spin: 0.3, inGutter: b.inGutter, visible: b.z < 19.05 };
        scene.trail = G.phase === 'rolling' ? G.trail : null;
        scene.sweep = G.phase === 'sweeping' ? Math.sin(Math.min(1, G.sweepK) * Math.PI) : 0;
      } else {
        scene.pins = G.aimPins;
      }
      return scene;
    }
    // aim / ai / result / idle
    scene.pins = G.aimPins || [];
    if (G.phase === 'aim') {
      scene.ball = { x: G.ballX, z: 0.04, roll: 0.35, spin: 0.3, inGutter: false, visible: true };
      if (G.aimPreview) scene.aim = { path: G.aimPreview.path, hook: G.aimPreview.params.spin };
    }
    return scene;
  }

  function update(gdt, rawDt) {
    // attract camera drift
    if (G.screen !== 'game') {
      const tt = renderer.time;
      renderer.setViewTarget(1.035 + 0.012 * Math.sin(tt * 0.45), Math.sin(tt * 0.27) * 0.035, renderer.H * 0.05);
    }

    if (G.screen === 'game' && G.phase === 'rolling' && G.sim) {
      const sim = G.sim;
      // drama zoom / slow-mo on the last 1-2 pins
      let standingNow = 0, sxSum = 0;
      for (let i = 0; i < sim.pins.length; i++) {
        const p = sim.pins[i];
        if (p.state === 'standing') { standingNow++; sxSum += p.x; }
      }
      const b = sim.ball;
      const approaching = !b.inGutter && b.z > 10.5 && b.z < 18.2;
      const drama = standingNow > 0 && standingNow <= 2 && approaching && (b.z > 12 || sim.impactCount > 0);
      const targetScale = drama ? 0.45 : 1;
      G.timeScale += (targetScale - G.timeScale) * Math.min(1, rawDt * 8);
      if (drama) {
        renderer.setViewTarget(1.52, clamp((sxSum / standingNow) * 0.78, -0.32, 0.32), 0);
      } else if (b.z > 3.5) {
        renderer.setViewTarget(1.0, b.x * 0.05, 0);
      }

      // fixed-step accumulator: identical results to pure RollSim.runToEnd regardless of frame rate
      G.simAcc += gdt * G.timeScale;
      let guard = 0;
      while (G.simAcc >= 1 / 240 && !sim.finished && guard < 3000) {
        sim.step(1 / 240);
        G.simAcc -= 1 / 240;
        guard++;
      }
      if (G.simAcc > 0.2) G.simAcc = 0;
      drainSimEvents(sim);

      G.trailAcc += gdt;
      if (G.trailAcc > 0.035) {
        G.trailAcc = 0;
        G.trail.push({ x: b.x, z: b.z });
        if (G.trail.length > 46) G.trail.shift();
      }
      audio.setRoll(clamp(b.vz / 9.5, 0, 1), b.inGutter);

      if (sim.finished) {
        audio.stopRoll();
        G.phase = 'resolving';
        onRollFinished();
      }
    } else if (G.phase === 'sweeping') {
      G.sweepK += gdt / 0.42;
      if (G.sweepK >= 1) {
        G.sweepK = 1;
        const r = G.sweepResolve;
        G.sweepResolve = null;
        G.phase = 'resolving';
        if (r) r();
      }
    } else if (G.phase !== 'rolling') {
      G.timeScale += (1 - G.timeScale) * Math.min(1, rawDt * 8);
    }
  }

  function loop(now) {
    if (!lastNow) lastNow = now;
    let dt = (now - lastNow) / 1000;
    lastNow = now;
    if (!(dt > 0)) dt = 0.016;
    if (dt > 0.05) dt = 0.05;
    const gdt = dt * G.warp;
    tickWaiters(gdt * 1000);
    update(gdt, dt);
    const scene = buildScene();
    renderer.render(scene, dt);
    requestAnimationFrame(loop);
  }

  /* ============================================================
     EVENT WIRING
     ============================================================ */
  function bind() {
    $('btnSolo').addEventListener('click', function () { audio.resume(); audio.select(); startClassic(false); });
    $('btnAi').addEventListener('click', function () { audio.resume(); audio.select(); startClassic(true); });
    document.querySelectorAll('#diffChips button').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        G.difficulty = b.getAttribute('data-diff');
        G.save.difficulty = G.difficulty;
        saveState();
        audio.uiClick();
        renderTitle();
      });
    });
    $('btnChallenge').addEventListener('click', function () { audio.resume(); audio.select(); showScreen('challenge'); });
    $('btnBalls').addEventListener('click', function () { audio.resume(); audio.select(); showScreen('balls'); });
    $('btnBack').addEventListener('click', async function () {
      audio.resume(); audio.uiClick();
      if (G.screen === 'game') {
        if (G.phase === 'rolling' || G.phase === 'resolving' || G.phase === 'sweeping') { showToast(t('tAiTurn'), 700); return; }
        const r = await openModal(
          '<h3 class="m-title">' + escapeHtml(t('home')) + '</h3>' +
          '<p class="m-sub">' + escapeHtml(t('confirmQuit')) + '</p>' +
          '<div class="m-actions">' +
          '<button type="button" class="m-btn primary" data-action="stay">' + escapeHtml(t('confirmQuitNo')) + '</button>' +
          '<button type="button" class="m-btn" data-action="leave">' + escapeHtml(t('confirmQuitYes')) + '</button>' +
          '</div>',
          { actions: { stay: function () { closeModal('stay'); }, leave: function () { closeModal('leave'); } } }
        );
        if (r === 'leave') goHome();
      } else {
        showScreen('title');
      }
    });
    $('btnBoard').addEventListener('click', function () { audio.uiClick(); openScorecard(); });
    $('btnBoard2').addEventListener('click', function () { audio.uiClick(); openScorecard(); });
    $('btnPosReset').addEventListener('click', function () { audio.uiClick(); setBallX(0); });
    $('posSlider').addEventListener('input', function () {
      const v = parseFloat($('posSlider').value) || 0;
      setBallX(v * 0.405);
    });
    $('btnQuick').addEventListener('click', function () { quickThrow(); });

    document.querySelectorAll('.lang-btn').forEach(function (b) {
      b.addEventListener('click', function () { audio.uiClick(); setLang(b.getAttribute('data-lang')); });
    });
    $('bgmBtn').addEventListener('click', function () {
      G.save.bgm = !G.save.bgm;
      saveState();
      audio.resume();
      audio.setBgmEnabled(G.save.bgm);
      if (G.save.bgm) audio.startBgm();
      updateSoundUI();
    });
    $('sfxBtn').addEventListener('click', function () {
      G.save.sfx = !G.save.sfx;
      saveState();
      audio.setSfxOn(G.save.sfx);
      updateSoundUI();
      if (G.save.sfx) audio.select();
    });

    // first gesture unlocks audio + starts BGM
    const unlockAudio = function () {
      audio.resume();
      if (G.save.bgm) audio.startBgm();
      window.removeEventListener('pointerdown', unlockAudio);
      window.removeEventListener('keydown', unlockAudio);
    };
    window.addEventListener('pointerdown', unlockAudio);
    window.addEventListener('keydown', unlockAudio);

    document.addEventListener('visibilitychange', function () {
      if (document.hidden) audio.pauseForTab(); else audio.resumeFromTab();
    });
    window.addEventListener('resize', function () { renderer.resize(); });
    if (window.ResizeObserver) {
      try { new ResizeObserver(function () { renderer.resize(); }).observe(canvas); } catch (e) {}
    }
    window.addEventListener('orientationchange', function () { setTimeout(function () { renderer.resize(); }, 150); });
  }

  /* ============================================================
     BOOT
     ============================================================ */
  function boot() {
    G.save = loadSave();
    G.difficulty = G.save.difficulty || 'pro';
    if (!I18N.STR[G.save.lang]) {
      const nav = (navigator.language || 'ko').toLowerCase();
      G.save.lang = nav.indexOf('ja') === 0 ? 'ja' : (nav.indexOf('en') === 0 ? 'en' : 'ko');
    }
    G.lang = G.save.lang;
    G.ballDef = ballById(G.save.selectedBall);
    audio.bgmEnabled = !!G.save.bgm;
    audio.sfxOn = !!G.save.sfx;

    I18N.applyI18n(G.lang);
    renderer.resize();
    bind();
    renderTitle();
    updateSoundUI();
    showScreen('title');

    // PWA service worker
    if ('serviceWorker' in navigator && /^https?:/.test(location.protocol)) {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('./sw.js').catch(function () {});
      });
    }
    requestAnimationFrame(loop);
  }

  /* ============================================================
     PUBLIC (tests / debugging)
     ============================================================ */
  window.StrikeOn = {
    G: G,
    renderer: renderer,
    audio: audio,
    t: t,
    startClassic: startClassic,
    startChallenge: startChallenge,
    launchThrow: launchThrow,
    setBallX: setBallX,
    quickThrow: quickThrow,
    showScreen: showScreen,
    openScorecard: openScorecard,
    setWarp: function (w) { G.warp = clamp(Number(w) || 1, 1, 12); },
    debugThrow: function (params) {
      if (G.phase !== 'aim') return false;
      return launchThrow(Object.assign({ x: G.ballX, targetOffset: 0, spin: 0, speed: 8.6 }, params || {}));
    },
    state: function () {
      return {
        screen: G.screen, phase: G.phase, mode: G.mode, frameIdx: G.frameIdx,
        playerRolls: JSON.parse(JSON.stringify(G.frames.player)),
        aiRolls: JSON.parse(JSON.stringify(G.frames.ai)),
        playerScore: SC.scoreFrames(G.frames.player),
        aiScore: SC.scoreFrames(G.frames.ai),
        standing: G.standing.slice(),
        ballX: G.ballX,
        selectedBall: G.save.selectedBall,
        save: JSON.parse(JSON.stringify(G.save)),
        lang: G.lang,
        chIdx: G.chIdx, chAttempt: G.chAttempt,
        audio: audio.status(),
        modalOpen: !$('modalBackdrop').hidden,
        timeScale: G.timeScale,
        view: { zoom: renderer.view.zoom, camX: renderer.view.camX },
        banner: renderer.banner ? renderer.banner.text : null
      };
    },
    simulate: function (params, standing) {
      const sim = P.simulateRoll(params, standing);
      return sim.summary();
    }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
