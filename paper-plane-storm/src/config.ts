// 모든 튜닝 수치는 이 파일 한 곳에 모은다 (기획서 3장·4장).
// 값은 전부 플레이테스트 전 초기 가정값이고, ?debug=1 패널에서 실시간으로 바꿀 수 있다.
// 좌표·거리 단위는 360×640 논리 px.

export const W = 360;
export const H = 640;
export const STEP = 1 / 120; // 초당 120번 고정 간격 물리

export type DashMode = 'A' | 'B';
export type SunEndMode = 'A' | 'B' | 'C';
export type SunRain = 'evaporate' | 'collide';
/** 조작 방식: 종이비행기는 엔진이 없으니 바람과 공기 흐름으로만 움직인다 */
export type FlightMode = 'hybrid' | 'wind' | 'thermal';

/** [시각, 값] 키프레임. 시각 사이는 선형 보간, 마지막 이후는 extra(초당 증가량)를 더함. */
export type Keyframes = [number, number][];

export function defaultConfig() {
  return {
    plane: {
      drawSize: 32,
      radius: 10, // 판정 반지름
      minSwipe: 20, // 이보다 짧으면 대시 아님
      dashMode: 'A' as DashMode, // A: 거리 고정, B: 스와이프 길이 비례
      dashDist: 140, // 보송 상태 대시 거리
      decay: 7, // 바람에 밀린 속도 = 초기속도 × e^(−decay×t) (부드럽게 밀림)
      bMin: 80, // 방식 B 최소 거리
      bMax: 200, // 방식 B 최대 거리
      bSwipeCap: 200, // 방식 B에서 이 길이 이상 스와이프는 최대 거리
      bufferTime: 0.15, // 쿨다운 중 스와이프 보관 시간
      startX: 110,
      startY: 300,
      homeX: 110, // 대시가 끝나면 천천히 돌아가는 기본 가로 위치
      homeDrift: 25, // 기본 위치로 돌아가는 속도 px/s
    },
    // 나는 방식. 스와이프 = 내가 부는 바람(push 배율), 중력 = 늘 천천히 가라앉음
    flight: {
      mode: 'hybrid' as FlightMode,
      pushHybrid: 0.85,
      gravHybrid: 22,
      pushWind: 1.0,
      gravWind: 15,
      pushThermal: 0.5,
      gravThermal: 32,
      thermalEvery: 5, // 공기 기둥 평균 간격(초)
      thermalLift: 75, // 상승기류 안에서 위로 뜨는 속도 px/s
      thermalSink: 45, // 하강기류 안에서 눌리는 속도 px/s
      downAfter: 30, // 이 시각부터 하강기류도 섞여 나옴
      seaWet: 50, // 바다에 닿아 있으면 초당 젖음 %
    },
    // 횡스크롤: 비행기는 오른쪽으로 날고 세상이 왼쪽으로 흐른다
    world: {
      seaTop: 600, // 바다 수면 (이 아래로는 못 내려감)
      sunDrift: 0.25, // 햇살 구멍은 구름과 함께 세상보다 느리게 흐름
    },
    wet: {
      // 단계: 보송 0~24 / 축축 25~49 / 흠뻑 50~74 / 한계 75~99 / 100 추락
      thresholds: [25, 50, 75, 100],
      distMul: [1.0, 0.85, 0.7, 0.55],
      cooldown: [0.15, 0.2, 0.25, 0.3],
      sag: [0, 10, 25, 40], // 아래로 처지는 속도 px/s
      perHit: 8, // 빗방울 1회 피격
      invuln: 0.5, // 피격 직후 빗방울 무적
    },
    bolt: {
      width: 70,
      strikeTime: 0.15, // 낙뢰 판정 시간
      scorchTime: 0.8, // 그을린 잔상(판정 없음)
      reaction: 0.25, // 사람 반응 시간 가정
      inputLag: 0.05, // 터치 입력 지연 가정
      margin: 8, // 최소 안전 여유
      minGap: 36, // 두 기둥 사이 최소 간격
      chainGap: 0.4, // 연쇄 시간차
      maxCover: 0.6, // 동시에 덮는 최대 폭 비율
      nearExperience: 120, // "실제로 겪음" 판정 가로 거리
      retries: 10,
    },
    sun: {
      warn: 1.0,
      r0: 50,
      endMode: 'A' as SunEndMode,
      // A: shrinkTime 동안 r0→minR, 그 뒤 holdA초 유지 후 닫힘
      shrinkTime: 6,
      minR: 20,
      holdA: 2,
      // B: r0→0을 더 길게
      shrinkTimeB: 9,
      // C: r0→0, 대신 회복 속도↑
      dryRate: 25, // 초당 젖음 감소 %
      dryRateC: 40,
      ring: 30, // 테두리 위험 띠 폭
      ringMul: 2, // 띠 빗방울 밀도 배율
      sagBlend: 0.3, // 처짐 전환 시간
      rainInside: 'evaporate' as SunRain,
      firstAt: 15,
      jitter: 3, // 출현 간격 ±
    },
    gust: {
      warn: 1.0,
      durMin: 2,
      durMax: 3,
      fade: 0.5,
      force: 60, // 초당 밀려나는 px (위/아래 기류)
    },
    rain: {
      speedMin: 250,
      speedMax: 400,
      radius: 4,
      wind: 70, // 빗방울이 맞바람에 밀리는 가로 속도(스크롤에 더해짐)
      lineEvery: 6, // 빗줄기 패턴 간격(초)
      curtainEvery: 10, // 소나기 커튼 간격(초)
      curtainGapW: 110, // 비의 벽 사이 빈틈 높이
    },
    // 4장 난이도 테이블. 새 요소 등장 시각은 실제 생존 시간 기준.
    intro: {
      bolt1: 30,
      lines: 60,
      gust: 75,
      bolt2: 120,
      curtain: 135,
      chain: 180,
      grace: 15, // 신규 요소 유예
      experienceWait: 30, // 첫 경험 최대 대기
    },
    // 강도 시계 기준 키프레임 (변수마다 독립)
    curve: {
      scroll: [[0, 110], [180, 150]] as Keyframes, // 세상이 흐르는 속도 px/s
      rainRate: [[0, 2], [30, 4], [60, 5], [120, 7], [180, 9]] as Keyframes,
      rainRateExtra: 1 / 30, // 180초 이후 30초마다 +1
      rainRateMax: 16,
      rainScale: 1, // 빗방울 양 전체 배율(튜닝용)
      boltInterval: [[30, 8], [60, 8], [120, 6]] as Keyframes,
      telegraph: [[30, 1.2], [60, 1.2], [120, 1.0], [150, 1.0], [180, 0.9], [300, 0.7]] as Keyframes,
      gustInterval: [[75, 20], [120, 20], [180, 15], [240, 12]] as Keyframes,
      sunInterval: [[0, 15], [120, 18]] as Keyframes,
    },
    debug: {
      seed: 0, // 0이면 매 판 무작위
      startWet: 0,
      startTime: 0,
      invincible: false,
      showHitboxes: false,
      showSafePath: true,
    },
  };
}

export type Config = ReturnType<typeof defaultConfig>;

export function sample(kf: Keyframes, t: number, extraPerSec = 0, max = Infinity): number {
  if (t <= kf[0][0]) return kf[0][1];
  for (let i = 1; i < kf.length; i++) {
    const [t1, v1] = kf[i];
    const [t0, v0] = kf[i - 1];
    if (t <= t1) return v0 + ((v1 - v0) * (t - t0)) / (t1 - t0);
  }
  const [tl, vl] = kf[kf.length - 1];
  return Math.min(max, vl + (t - tl) * extraPerSec);
}

export function wetStage(cfg: Config, wet: number): number {
  const th = cfg.wet.thresholds;
  for (let i = 0; i < th.length; i++) if (wet < th[i]) return i;
  return 4;
}

export function flightParams(cfg: Config) {
  const f = cfg.flight;
  if (f.mode === 'wind') return { push: f.pushWind, gravity: f.gravWind, thermals: false };
  if (f.mode === 'thermal') return { push: f.pushThermal, gravity: f.gravThermal, thermals: true };
  return { push: f.pushHybrid, gravity: f.gravHybrid, thermals: true };
}
