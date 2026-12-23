# 🎳 스트라이크ON — STRIKE ON

다온소프트(DAONSOFT) 5번째 공식 게임 — **한 손으로 즐기는 스토어급 2.5D 네온 볼링 아케이드**.
정적 사이트(외부 유료 API·서버 0) · 100% 무료 · 광고 0 · 가입 0.

- **라이브**: https://kiyoung762-design.github.io/strike-on/
- **개인정보처리방침**: https://kiyoung762-design.github.io/strike-on/privacy.html

## 게임 특징

- **2.5D 퍼스펙티브 레인** — Canvas 2D(DPR 대응)로 광택 있는 원목 레인(39보드 우드 그레인·오일 시인·어프로치 도트·7개 화살표), 양쪽 거터, 네온 LED 레일(핑크/시안), 핀셋터 마스킹 후드.
- **진짜 물리 엔진** (`js/physics.js`) — 공의 속도·마찰·백엔드에서 강하게 무는 좌우 훅(스킵→바이트), 공-핀 및 핀-핀 연쇄 충돌(질량·반발·접선 마찰), 쓰러지는 핀의 몸체가 이웃 핀을 쓸어내는 스윕, 거터, 핀덱 낙하. 240Hz 고정 스텝으로 결정적.
- **정규 10프레임 스코어링** (`js/scoring.js`) — 스트라이크 X · 스페어 / · 오픈 · 10프레임 보너스 3구까지 100% 국제 규칙. 상단 미니 스코어바 + 펼침 전체 스코어카드.
- **모드 2종**
  1. **클래식 10프레임** — 혼자 하기 / AI 대전(아마추어·프로·마스터 3난이도, 실제 10프레임 점수 대결)
  2. **스페어 챌린지** — 10스테이지(입문~전문가), 도전 기회 3번·첫 투구 클리어 시 ★★★, 이전 클리어로 다음 스테이지 해금, **Coming Soon(스테이지 팩 2)** 기대감 카드.
- **볼 컬렉션 6종** — 클래식 블랙 / 네온 핑크(스트라이크 3) / 갤럭시 퍼플(최고 130) / 파이어 골드(스트라이크 15) / 아이스 크리스탈(최고 200) / 레인보우 프로(스트라이크 30). 무게·훅·파워가 실제 물리에 반영되며 실루엣 잠금·해금 목표·진행 바·미리보기 제공.
- **연출** — STRIKE!/DOUBLE!/TURKEY!/FOUR-BAGGER!/FIVE-BAGGER!/SPARE!/SPLIT! 네온·골드 파티클 배너, 컨페티, 카메라 쉐이크, 화면 플래시, 마지막 1~2핀을 향할 때의 **긴장감 줌(1.52×)·슬로우모션(0.45×)**, 핀 타격 스파크·진동.
- **조작** — 공을 좌우로 슬라이드(드래그 또는 `←/→`, 하단 슬라이더) → 레인 앞으로 **스와이프**(속도=파워, 방향=조준, 휘어 그으면 훅) → 점선·목표 링 궤적 가이드 실시간 미리보기. PC: `←/→` 이동, `Space/Enter` 빠른 투구, `R` 위치 리셋.
- **3개국어** KO / EN / JA (⚡ 즉시 전환), **PWA**(manifest + service worker, 오프라인 플레이), **localStorage** 저장.

## 배경음악 (기본 탑재 · 🎵/🔊 개별 토글)

- `assets/bgm-strike.mp3` — **75초** · 192 kbps 스테레오 48 kHz · 1.8 MB · **AI `music` 명령으로 생성한 오리지널 인스트루멘털** (레트로-모던 볼링장 펑키·신스 그루브, 112 BPM, 75초 루프).
- 효과음은 `js/audio.js`에서 Web Audio로 실시간 합성: 공 구름 마찰음(속도·거터 연동), 핀 타격음(충돌 강도 연동), 핀 연쇄 클랙, 거터·백월 사운드, 스트라이크 팡파르+관중 함성, 더블/터키(고블+팡파르), 스페어 차임, 별 획득음, 해금 차임, 승/패 팡파르 + `navigator.vibrate` 진동.

## 파일 구조

```
index.html        타이틀 · 게임 HUD · 챌린지/볼 목록 · 모달
styles.css        네온 볼링 UI (모바일 우선, 데스크톱 대응)
js/data.js        볼 6종 · 챌린지 10스테이지 · AI 난이도
js/i18n.js        KO/EN/JA 문자열
js/scoring.js     정규 10프레임 스코어 엔진 (순수 함수)
js/physics.js     240Hz 볼링 물리 (RollSim · simulateRoll · previewPath)
js/audio.js       Web Audio SFX 합성 + BGM 컨트롤러
js/render.js      2.5D 원근 렌더러 (레인·핀·공·파티클·배너)
js/game.js        화면·흐름·제스처·AI·챌린지·해금·저장
assets/           bgm-strike.mp3 · 아이콘 · OG 이미지
manifest.json · sw.js · privacy.html · .nojekyll
```

## 로컬에서 열기

```bash
python3 -m http.server 8791 --directory .
# http://127.0.0.1:8791/index.html
```

## 테스트용 공개 API (`window.StrikeOn`)

- `StrikeOn.state()` — 화면·페이즈·프레임·점수·저장·오디오 상태 스냅샷
- `StrikeOn.debugThrow({ x, targetOffset, spin, speed })` — 조준 상태에서 지정 투구 즉시 실행
- `StrikeOn.simulate(params, standing)` — 물리 단독 시뮬레이션 결과
- `StrikeOn.setWarp(n)` — 테스트용 시간 가속(1~12×)

## 라이선스 / 문의

© 2026 다온소프트 (DAONSOFT) · 문의: kiyoung762@gmail.com
