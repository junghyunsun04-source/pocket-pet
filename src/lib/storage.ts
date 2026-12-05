import type { PersistedPetState, PetCareLog, PetProfile, PetSpecies, PetStats } from '../types/pet';
import { PET_NAME_MAX_LENGTH } from '../types/pet';

const PROFILE_KEY = 'pocket-pet:profile:v1';
const STATE_KEY = 'pocket-pet:state:v1';
const MUTED_KEY = 'pocket-pet:muted:v1';

function isSpecies(value: unknown): value is PetSpecies {
  return value === 'dog' || value === 'cat';
}

function createId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `pet-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/* ---------------------------------------------------------------------
 * localStorage 는 iOS 사파리 개인정보 보호 모드 등에서 예외를 던질 수 있으므로
 * 모든 접근을 try/catch 로 감쌉니다.
 * ------------------------------------------------------------------- */
function readJSON<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJSON(key: string, value: unknown): boolean {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function remove(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    /* 저장소 접근 불가 시 무시 */
  }
}

/* =====================================================================
 * 펫 프로필
 * ===================================================================== */
export function loadPetProfile(): PetProfile | null {
  const parsed = readJSON<Partial<PetProfile>>(PROFILE_KEY);
  if (!parsed || !isSpecies(parsed.species) || typeof parsed.name !== 'string') return null;
  const name = parsed.name.trim().slice(0, PET_NAME_MAX_LENGTH);
  if (!name) return null;
  return {
    id: typeof parsed.id === 'string' ? parsed.id : createId(),
    species: parsed.species,
    name,
    createdAt: typeof parsed.createdAt === 'number' ? parsed.createdAt : Date.now(),
    glbUrl: typeof parsed.glbUrl === 'string' && parsed.glbUrl ? parsed.glbUrl : undefined,
  };
}

export function createPetProfile(species: PetSpecies, name: string): PetProfile {
  return {
    id: createId(),
    species,
    name: name.trim().slice(0, PET_NAME_MAX_LENGTH),
    createdAt: Date.now(),
  };
}

export function savePetProfile(profile: PetProfile): boolean {
  return writeJSON(PROFILE_KEY, profile);
}

/** 펫 프로필과 다마고치 상태를 함께 삭제 */
export function clearPetProfile(): void {
  remove(PROFILE_KEY);
  remove(STATE_KEY);
}

/* =====================================================================
 * 다마고치 상태 (스탯 · 양육 로그 · lastUpdatedAt)
 * ===================================================================== */
function num(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function clampStat(v: number): number {
  return Math.min(100, Math.max(0, v));
}

export function createEmptyLog(): PetCareLog {
  return {
    feedCount: 0,
    petCount: 0,
    playCount: 0,
    nightVisitCount: 0,
    visitCount: 0,
    lastVisitAt: 0,
    lastNightVisitAt: 0,
  };
}

/** 저장된 상태를 불러오되, 다른 펫의 상태이거나 손상된 경우 null */
export function loadPetState(petId: string): PersistedPetState | null {
  const parsed = readJSON<Partial<PersistedPetState>>(STATE_KEY);
  if (!parsed || parsed.petId !== petId || !parsed.stats) return null;

  const s = parsed.stats as Partial<PetStats>;
  const l = (parsed.log ?? {}) as Partial<PetCareLog>;
  const empty = createEmptyLog();

  return {
    version: 1,
    petId,
    stats: {
      hunger: clampStat(num(s.hunger, 80)),
      happiness: clampStat(num(s.happiness, 80)),
      energy: clampStat(num(s.energy, 85)),
    },
    // 기기 시계가 과거로 돌아간 경우 등 비정상 값 방어
    lastUpdatedAt: Math.min(num(parsed.lastUpdatedAt, Date.now()), Date.now()),
    log: {
      feedCount: num(l.feedCount, empty.feedCount),
      petCount: num(l.petCount, empty.petCount),
      playCount: num(l.playCount, empty.playCount),
      nightVisitCount: num(l.nightVisitCount, empty.nightVisitCount),
      visitCount: num(l.visitCount, empty.visitCount),
      lastVisitAt: num(l.lastVisitAt, empty.lastVisitAt),
      lastNightVisitAt: num(l.lastNightVisitAt, empty.lastNightVisitAt),
    },
    wokeUntil: num(parsed.wokeUntil, 0),
    tiredSleep: parsed.tiredSleep === true,
  };
}

export function savePetState(state: PersistedPetState): boolean {
  return writeJSON(STATE_KEY, state);
}

/* =====================================================================
 * 사운드 음소거 설정
 * ===================================================================== */
export function loadMuted(): boolean {
  return readJSON<boolean>(MUTED_KEY) === true;
}

export function saveMuted(muted: boolean): void {
  writeJSON(MUTED_KEY, muted);
}
