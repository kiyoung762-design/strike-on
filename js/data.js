/* STRIKE ON — Game data: balls, spare challenge stages, AI difficulty */
(function (global) {
  'use strict';

  /* ---------- 6 bowling balls (unlockable collection) ---------- */
  const BALLS = [
    {
      id: 'classic',
      name: { ko: '클래식 블랙', en: 'Classic Black', ja: 'クラシックブラック' },
      desc: { ko: '묵직한 기본기. 균형 잡힌 레인 장악력', en: 'Solid all-rounder with a balanced roll', ja: '重厚な基本性能、バランス型' },
      colors: { base: '#0a0c15', mid: '#232838', light: '#7f88a8', accent: '#f2b53f', accent2: '#c98a1e', glow: '#8fd7ff' },
      pattern: 'classic',
      physics: { mass: 6.8, hook: 1.0, power: 1.0 },
      stats: { weight: 4, hook: 3, power: 3 },
      unlock: { type: 'free', n: 0 }
    },
    {
      id: 'neonpink',
      name: { ko: '네온 핑크', en: 'Neon Pink', ja: 'ネオンピンク' },
      desc: { ko: '가볍고 폭발적인 훅! 네온빛 스핀', en: 'Light and whippy — explosive neon hook', ja: '軽やかでキレのあるネオンフック' },
      colors: { base: '#1c0417', mid: '#c41f7c', light: '#ffb0df', accent: '#22e3ff', accent2: '#ff6fc4', glow: '#ff3da6' },
      pattern: 'swirl',
      physics: { mass: 6.2, hook: 1.18, power: 1.02 },
      stats: { weight: 3, hook: 4, power: 4 },
      unlock: { type: 'strikes', n: 3 }
    },
    {
      id: 'galaxy',
      name: { ko: '갤럭시 퍼플', en: 'Galaxy Purple', ja: 'ギャラクシーパープル' },
      desc: { ko: '은하수를 머금은 퍼플 스월', en: 'Deep-space purple swirl with stardust', ja: '銀河を閉じ込めたパープルスワール' },
      colors: { base: '#0b0420', mid: '#5427b8', light: '#c7a5ff', accent: '#ff7be5', accent2: '#5ce1ff', glow: '#a06bff' },
      pattern: 'galaxy',
      physics: { mass: 6.5, hook: 1.10, power: 1.0 },
      stats: { weight: 4, hook: 4, power: 3 },
      unlock: { type: 'score', n: 130 }
    },
    {
      id: 'firegold',
      name: { ko: '파이어 골드', en: 'Fire Gold', ja: 'ファイアゴールド' },
      desc: { ko: '무거운 한 방! 불꽃처럼 밀어붙인다', en: 'Heavy-hitting power with blazing flames', ja: '重い一撃！炎のように押し込む' },
      colors: { base: '#260802', mid: '#e0661a', light: '#ffe89a', accent: '#ff3b1f', accent2: '#ffd23f', glow: '#ff8a2a' },
      pattern: 'flame',
      physics: { mass: 7.4, hook: 0.86, power: 0.95 },
      stats: { weight: 5, hook: 2, power: 5 },
      unlock: { type: 'strikes', n: 15 }
    },
    {
      id: 'ice',
      name: { ko: '아이스 크리스탈', en: 'Ice Crystal', ja: 'アイスクリスタル' },
      desc: { ko: '얼음처럼 차갑고 날카로운 최고의 훅', en: 'Crystal-cold — sharpest hook on the lanes', ja: '氷のように冷たく鋭い極上のフック' },
      colors: { base: '#061a33', mid: '#4bb8e8', light: '#e8fbff', accent: '#9beaff', accent2: '#ffffff', glow: '#8fe9ff' },
      pattern: 'ice',
      physics: { mass: 5.9, hook: 1.26, power: 1.04 },
      stats: { weight: 2, hook: 5, power: 4 },
      unlock: { type: 'score', n: 200 }
    },
    {
      id: 'rainbow',
      name: { ko: '레인보우 프로', en: 'Rainbow Pro', ja: 'レインボープロ' },
      desc: { ko: '무지개빛 궁극의 프로 볼. 스트라이크 30번의 증표', en: 'Iridescent ultimate pro ball — proof of 30 strikes', ja: '虹色の究極プロボール。ストライク30回の証' },
      colors: { base: '#100622', mid: '#e14bd0', light: '#fff3c4', accent: '#5cf2ff', accent2: '#ffe45c', glow: '#ffffff' },
      pattern: 'rainbow',
      physics: { mass: 6.6, hook: 1.15, power: 1.03 },
      stats: { weight: 4, hook: 5, power: 4 },
      unlock: { type: 'strikes', n: 30 }
    }
  ];

  /* ---------- Spare Challenge — 10 stages + Coming Soon ---------- */
  const CHALLENGES = [
    { id: 1, pins: [1], diff: 1, name: { ko: '헤드핀 하나', en: 'Single Head Pin', ja: 'ヘッドピン1本' }, teaser: { ko: '정통파의 첫걸음', en: 'The classic first step', ja: '正統派の第一歩' } },
    { id: 2, pins: [10], diff: 1, name: { ko: '라이트 코너', en: 'Right Corner', ja: '右下コーナー' }, teaser: { ko: '오른쪽 끝 구석 핀', en: 'Far right corner pin', ja: '右端のコーナーピン' } },
    { id: 3, pins: [2, 4, 5], diff: 2, name: { ko: '레프트 트라이앵글', en: 'Left Triangle', ja: '左トライアングル' }, teaser: { ko: '왼쪽에 모인 세 핀', en: 'Three pins on the left', ja: '左に集まった3本' } },
    { id: 4, pins: [3, 6, 9, 10], diff: 2, name: { ko: '라이트 라벨', en: 'Right Label', ja: '右ラベル' }, teaser: { ko: '오른쪽 라인을 쓸어버려라', en: 'Sweep the right line', ja: '右ラインをなぎ倒せ' } },
    { id: 5, pins: [1, 2, 3, 5], diff: 2, name: { ko: '프론트 월', en: 'Front Wall', ja: 'フロントウォール' }, teaser: { ko: '앞줄 벽을 한 번에', en: 'Break the front wall in one ball', ja: 'フロントの壁を一撃で' } },
    { id: 6, pins: [4, 7], diff: 3, name: { ko: '레프트 스플릿', en: 'Left Split', ja: '左スプリット' }, teaser: { ko: '떨어진 두 핀의 왼쪽 스플릿', en: 'A split on the left side', ja: '離れた2本の左スプリット' } },
    { id: 7, pins: [7, 10], diff: 3, name: { ko: '7-10 스플릿', en: '7-10 Split', ja: '7-10スプリット' }, teaser: { ko: '볼링 역사상 가장 어려운 스플릿', en: 'The most famous split in bowling', ja: 'ボウリング史上最も難しいスプリット' } },
    { id: 8, pins: [2, 4, 6, 7, 10], diff: 3, name: { ko: '패스트 레인', en: 'Fast Lane', ja: 'ファストレーン' }, teaser: { ko: '양쪽으로 흩어진 다섯 핀', en: 'Five pins scattered wide', ja: '左右に散った5本' } },
    { id: 9, pins: [1, 2, 4, 6, 7, 10], diff: 4, name: { ko: '6핀 퍼즐', en: 'Six-Pin Puzzle', ja: '6ピンパズル' }, teaser: { ko: '6개 핀, 단 한 번의 기회', en: 'Six pins, one ball to solve it', ja: '6本のピンを1球で' } },
    { id: 10, pins: [4, 6, 7, 8, 9, 10], diff: 4, name: { ko: '그랜드 피니시', en: 'Grand Finish', ja: 'グランドフィニッシュ' }, teaser: { ko: '최후의 6핀, 그랜드 피니시!', en: 'The final six — grand finish!', ja: '最後の6本、グランドフィニッシュ！' } }
  ];

  /* ---------- AI opponents ---------- */
  const AI_DIFF = {
    rookie: { key: 'rookie', strike: 0.22, spare: 0.30, minR: 3, maxR: 8, name: { ko: '아마추어 AI', en: 'Rookie AI', ja: 'アマチュアAI' } },
    pro: { key: 'pro', strike: 0.46, spare: 0.58, minR: 4, maxR: 9, name: { ko: '프로 AI', en: 'Pro AI', ja: 'プロAI' } },
    master: { key: 'master', strike: 0.66, spare: 0.82, minR: 5, maxR: 9, name: { ko: '마스터 AI', en: 'Master AI', ja: 'マスターAI' } }
  };

  const ALL_PINS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

  global.STRIKE_BALLS = BALLS;
  global.STRIKE_CHALLENGES = CHALLENGES;
  global.STRIKE_AI_DIFF = AI_DIFF;
  global.STRIKE_ALL_PINS = ALL_PINS;
})(typeof window !== 'undefined' ? window : globalThis);
