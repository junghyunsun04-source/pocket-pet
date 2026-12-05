import type {
  PersistedPetState,
  PetCareLog,
  PetSpecies,
  PetStats,
  SleepReason,
} from '../types/pet';
import {
  ACTION_EFFECTS,
  INITIAL_STATS,
  NIGHT_END_HOUR,
  NIGHT_START_HOUR,
  RESTED_ENERGY,
  STAT_RATES_PER_HOUR,
  TIRED_ENERGY,
} from '../types/pet';
import { createEmptyLog } from './storage';

/* =====================================================================
 * 순수 함수 모음 — React 와 무관하게 테스트 가능
 * ===================================================================== */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** 오프라인 경과 시간 계산 간격 (밤/낮 전환과 수면 회복을 반영하기 위해 잘게 나눔) */
const SIM_STEP = 5 * MINUTE;
/** 너무 오래 방치해도 계산량이 폭주하지 않도록 최대 14일까지만 반영 */
const MAX_OFFLINE = 14 * 24 * HOUR;

/** 깨워 줬을 때 유지 시간 */
const WAKE_DURATION_NIGHT = 30 * MINUTE;
const WAKE_DURATION_TIRED = 15 * MINUTE;
/** 놀아 주는 동안은 다시 잠들지 않도록 연장하는 시간 */
const AWAKE_EXTEND_ON_ACTION = 10 * MINUTE;

const clamp = (v: number) => Math.min(100, Math.max(0, v));

export function isNightHour(time: number): boolean {
  const h = new Date(time).getHours();
  return h >= NIGHT_START_HOUR || h < NIGHT_END_HOUR;
}

export function createInitialState(petId: string, now = Date.now()): PersistedPetState {
  return {
    version: 1,
    petId,
    stats: { ...INITIAL_STATS },
    lastUpdatedAt: now,
    log: createEmptyLog(),
    wokeUntil: 0,
    tiredSleep: false,
  };
}

/** 특정 시각에 자고 있는지 + 이유 */
export function getSleepReason(state: PersistedPetState, time: number): SleepReason {
  if (time < state.wokeUntil) return null;
  if (state.tiredSleep || state.stats.energy <= TIRED_ENERGY) return 'tired';
  if (isNightHour(time)) return 'night';
  return null;
}

/**
 * lastUpdatedAt → now 까지 흐른 시간만큼 스탯을 자연스럽게 변화시킵니다.
 *  - 깨어 있을 때 (1시간당) 포만감 -5, 행복도 -4, 에너지 -3
 *  - 자는 동안     (1시간당) 포만감 -3, 행복도 -1.5, 에너지 +12 (푹 자면 회복)
 *  - 배가 많이 고프면(20 이하) 행복도가 1.5배 빨리 떨어짐
 */
export function advanceState(state: PersistedPetState, now = Date.now()): PersistedPetState {
  let elapsed = now - state.lastUpdatedAt;
  if (elapsed <= 0) return state;

  let cursor = state.lastUpdatedAt;
  if (elapsed > MAX_OFFLINE) {
    cursor = now - MAX_OFFLINE;
    elapsed = MAX_OFFLINE;
  }

  const stats: PetStats = { ...state.stats };
  let tiredSleep = state.tiredSleep;

  while (cursor < now) {
    const step = Math.min(SIM_STEP, now - cursor);
    const hours = step / HOUR;

    const awakeByUser = cursor < state.wokeUntil;
    const asleep = !awakeByUser && (tiredSleep || stats.energy <= TIRED_ENERGY || isNightHour(cursor));
    const rates = asleep ? STAT_RATES_PER_HOUR.asleep : STAT_RATES_PER_HOUR.awake;
    const hungerPenalty = stats.hunger <= 20 ? 1.5 : 1;

    stats.hunger = clamp(stats.hunger + rates.hunger * hours);
    stats.happiness = clamp(stats.happiness + rates.happiness * hours * hungerPenalty);
    stats.energy = clamp(stats.energy + rates.energy * hours);

    if (!awakeByUser && stats.energy <= TIRED_ENERGY) tiredSleep = true;
    if (tiredSleep && stats.energy >= RESTED_ENERGY) tiredSleep = false;

    cursor += step;
  }

  return { ...state, stats, tiredSleep, lastUpdatedAt: now };
}

function applyDelta(stats: PetStats, delta: { hunger: number; happiness: number; energy: number }): PetStats {
  return {
    hunger: clamp(stats.hunger + delta.hunger),
    happiness: clamp(stats.happiness + delta.happiness),
    energy: clamp(stats.energy + delta.energy),
  };
}

/** 밤/피곤한 상태에서 교감하면 그동안은 깨어 있도록 연장 */
function extendAwake(state: PersistedPetState, now: number): number {
  if (getSleepReason({ ...state, wokeUntil: 0 }, now) === null) return state.wokeUntil;
  return Math.max(state.wokeUntil, now + AWAKE_EXTEND_ON_ACTION);
}

export function applyFeed(state: PersistedPetState, now = Date.now()): PersistedPetState {
  const s = advanceState(state, now);
  return {
    ...s,
    stats: applyDelta(s.stats, ACTION_EFFECTS.feed),
    log: { ...s.log, feedCount: s.log.feedCount + 1 },
    wokeUntil: extendAwake(s, now),
  };
}

export function applyPlay(state: PersistedPetState, now = Date.now()): PersistedPetState {
  const s = advanceState(state, now);
  return {
    ...s,
    stats: applyDelta(s.stats, ACTION_EFFECTS.play),
    log: { ...s.log, playCount: s.log.playCount + 1 },
    wokeUntil: extendAwake(s, now),
  };
}

/** 쓰다듬기 1회(문지르기 한 단위). firstInSession 이면 '쓰다듬은 횟수' 로그 +1 */
export function applyPetStroke(state: PersistedPetState, firstInSession: boolean, now = Date.now()): PersistedPetState {
  const s = advanceState(state, now);
  return {
    ...s,
    stats: applyDelta(s.stats, ACTION_EFFECTS.petStroke),
    log: firstInSession ? { ...s.log, petCount: s.log.petCount + 1 } : s.log,
    wokeUntil: extendAwake(s, now),
  };
}

export function applyWake(state: PersistedPetState, now = Date.now()): PersistedPetState {
  const s = advanceState(state, now);
  const reason = getSleepReason(s, now);
  if (!reason) return s;
  return {
    ...s,
    tiredSleep: false,
    wokeUntil: now + (reason === 'night' ? WAKE_DURATION_NIGHT : WAKE_DURATION_TIRED),
    stats: applyDelta(s.stats, { hunger: 0, happiness: 2, energy: 0 }),
  };
}

/** 접속 기록 (새로고침 연타로 부풀지 않도록 간격 제한) */
export function applyVisit(state: PersistedPetState, now = Date.now()): PersistedPetState {
  const s = advanceState(state, now);
  const log: PetCareLog = { ...s.log };
  if (now - log.lastVisitAt > 30 * MINUTE) {
    log.visitCount += 1;
    log.lastVisitAt = now;
  }
  if (isNightHour(now) && now - log.lastNightVisitAt > HOUR) {
    log.nightVisitCount += 1;
    log.lastNightVisitAt = now;
  }
  return { ...s, log };
}

/* =====================================================================
 * 자동 성격 칭호
 * ===================================================================== */
interface TitleRule {
  label: string;
  score: (log: PetCareLog) => number;
}

/** 행동마다 빈도가 달라서 가중치로 균형을 맞춤 */
const TITLE_RULES: TitleRule[] = [
  { label: '#먹보대장', score: (l) => l.feedCount * 1.0 },
  { label: '#애교만점', score: (l) => l.petCount * 0.9 },
  { label: '#에너자이저', score: (l) => l.playCount * 1.2 },
  { label: '#올빼미', score: (l) => l.nightVisitCount * 2.5 },
  { label: '#집사바라기', score: (l) => l.visitCount * 0.7 },
];

const DEFAULT_TITLES: Record<PetSpecies, [string, string]> = {
  dog: ['#아기댕댕', '#꼬리살랑'],
  cat: ['#아기냥이', '#새침도도'],
};

/** 가장 높은 성향 2개를 해시태그 칭호로 (기록이 부족하면 기본 칭호로 채움) */
export function computeTitles(log: PetCareLog, species: PetSpecies): [string, string] {
  const ranked = TITLE_RULES.map((rule, index) => ({ label: rule.label, score: rule.score(log), index }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((r) => r.label);

  const result: string[] = ranked.slice(0, 2);
  for (const fallback of DEFAULT_TITLES[species]) {
    if (result.length >= 2) break;
    if (!result.includes(fallback)) result.push(fallback);
  }
  return [result[0], result[1]];
}

/* =====================================================================
 * 상태 한 줄 메시지
 * ===================================================================== */
export function getMoodMessage(stats: PetStats, sleep: SleepReason): string {
  if (sleep === 'night') return '쿨쿨… 꿈나라 여행 중';
  if (sleep === 'tired') return '너무 피곤해서 잠들었어요';
  if (stats.hunger < 25) return '배고파요… 간식 주세요!';
  if (stats.happiness < 25) return '심심해요… 놀아 주세요!';
  if (stats.energy < 30) return '조금 졸려요';
  if (stats.hunger > 75 && stats.happiness > 75 && stats.energy > 60) return '기분 최고예요!';
  if (stats.happiness > 60) return '같이 있어서 좋아요';
  return '오늘도 반가워요!';
}
