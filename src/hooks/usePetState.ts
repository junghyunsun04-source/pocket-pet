import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PersistedPetState, PetCareLog, PetProfile, PetStats, SleepReason } from '../types/pet';
import { loadPetState, savePetState } from '../lib/storage';
import {
  advanceState,
  applyFeed,
  applyPetStroke,
  applyPlay,
  applyVisit,
  applyWake,
  computeTitles,
  createInitialState,
  getMoodMessage,
  getSleepReason,
} from '../lib/petSimulation';

/** 앱이 켜져 있는 동안 스탯을 다시 계산하는 주기 */
const TICK_MS = 15_000;

export interface PetStateApi {
  stats: PetStats;
  log: PetCareLog;
  /** null 이면 깨어 있음 */
  sleepReason: SleepReason;
  isSleeping: boolean;
  titles: [string, string];
  mood: string;
  lastUpdatedAt: number;
  feed: () => void;
  play: () => void;
  /** 문지르기 한 단위. firstInSession=true 면 쓰다듬은 횟수 +1 */
  petStroke: (firstInSession: boolean) => void;
  wake: () => void;
  recordVisit: () => void;
}

function initState(profile: PetProfile | null): PersistedPetState | null {
  if (!profile) return null;
  const saved = loadPetState(profile.id);
  // 저장된 상태가 있으면 꺼져 있던 시간만큼 스탯을 자연 감소시킨 뒤 시작
  return advanceState(saved ?? createInitialState(profile.id));
}

/**
 * 다마고치 핵심 상태 훅
 *  - 3대 스탯(포만감 · 행복도 · 에너지) + lastUpdatedAt 를 localStorage 에 저장
 *  - 앱을 다시 켜면 경과 시간에 비례해 스탯 감소 (자는 동안은 에너지 회복)
 *  - 밤 23시~6시 또는 에너지 20 이하 → 수면 상태
 *  - 양육 로그 기반 자동 성격 칭호 2개
 */
export function usePetState(profile: PetProfile | null): PetStateApi {
  const [state, setState] = useState<PersistedPetState | null>(() => initState(profile));
  /** 현재 시각 (수면 여부를 실시간으로 다시 판단하기 위한 리렌더 트리거) */
  const [now, setNow] = useState(() => Date.now());

  // 펫이 바뀌면 그 펫의 상태로 교체
  const petId = profile?.id ?? null;
  const loadedFor = useRef<string | null>(state?.petId ?? null);
  useEffect(() => {
    if (loadedFor.current === petId) return;
    loadedFor.current = petId;
    setState(initState(profile));
  }, [petId, profile]);

  // 변경될 때마다 저장
  useEffect(() => {
    if (state) savePetState(state);
  }, [state]);

  // 주기적으로 시간 경과 반영 + 화면 복귀 시 즉시 반영
  useEffect(() => {
    if (!petId) return undefined;
    const tick = () => {
      const t = Date.now();
      setNow(t);
      setState((prev) => (prev ? advanceState(prev, t) : prev));
    };
    const id = window.setInterval(tick, TICK_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [petId]);

  const update = useCallback((fn: (prev: PersistedPetState, t: number) => PersistedPetState) => {
    const t = Date.now();
    setNow(t);
    setState((prev) => (prev ? fn(prev, t) : prev));
  }, []);

  const feed = useCallback(() => update((s, t) => applyFeed(s, t)), [update]);
  const play = useCallback(() => update((s, t) => applyPlay(s, t)), [update]);
  const petStroke = useCallback((first: boolean) => update((s, t) => applyPetStroke(s, first, t)), [update]);
  const wake = useCallback(() => update((s, t) => applyWake(s, t)), [update]);
  const recordVisit = useCallback(() => update((s, t) => applyVisit(s, t)), [update]);

  const species = profile?.species ?? 'dog';
  const fallbackState = useMemo(() => createInitialState('none'), []);
  const current = state ?? fallbackState;
  const sleepReason = state ? getSleepReason(current, now) : null;
  const titles = useMemo(() => computeTitles(current.log, species), [current.log, species]);

  return {
    stats: current.stats,
    log: current.log,
    sleepReason,
    isSleeping: sleepReason !== null,
    titles,
    mood: getMoodMessage(current.stats, sleepReason),
    lastUpdatedAt: current.lastUpdatedAt,
    feed,
    play,
    petStroke,
    wake,
    recordVisit,
  };
}
