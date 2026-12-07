import type { MutableRefObject } from 'react';

/* =====================================================================
 * 기본 타입 (1단계)
 * ===================================================================== */

/** 펫 종류 */
export type PetSpecies = 'dog' | 'cat';

/** localStorage에 저장되는 펫 프로필 */
export interface PetProfile {
  id: string;
  species: PetSpecies;
  name: string;
  createdAt: number;
  /** 추후 실제 .glb 모델을 연결할 때 사용 (없으면 프로시저럴 모델) */
  glbUrl?: string;
}

/** 카메라 상태 */
export type CameraStatus =
  | 'idle' // 아직 요청 전
  | 'requesting' // 권한 요청 중
  | 'active' // 영상 송출 중
  | 'denied' // 사용자가 권한 거부
  | 'unavailable' // 카메라 없음 / 비보안 컨텍스트 / 미지원 브라우저
  | 'off'; // 사용자가 직접 끔

/** 배경 모드: 실제 카메라 영상 vs 3D 스튜디오 */
export type SceneMode = 'camera' | 'studio';

/** 앱 화면 단계 */
export type AppPhase = 'start' | 'booting' | 'onboarding' | 'main';

/** 자이로 권한 상태 */
export type OrientationPermission = 'granted' | 'denied' | 'unsupported';

/** 바닥 평면 위 펫 배치 상태 */
export interface PetTransform {
  /** 바닥 평면(y=0) 위 x, z 좌표 */
  x: number;
  z: number;
  /** 균일 스케일 (0.5 ~ 2.0) */
  scale: number;
  /** Y축 회전 (라디안) */
  rotationY: number;
}

export const PET_SCALE_MIN = 0.5;
export const PET_SCALE_MAX = 2.0;
/** 펫 이동 반경 (ContactShadows scale=6 → ±3 영역 안에 펫 몸 전체가 들어오도록) */
export const PET_MOVE_RADIUS = 2.1;

export const DEFAULT_PET_TRANSFORM: PetTransform = {
  x: 0,
  z: 0,
  scale: 1,
  rotationY: 0,
};

/* =====================================================================
 * 2단계: 애니메이션 드라이버
 *  - 행동 컨트롤러(PetActor)가 "목표값"을 쓰고,
 *    PetModel 의 useFrame 이 부드럽게 따라가며 포즈를 만듭니다. (리렌더링 0회)
 * ===================================================================== */
export interface PetAnimDriver {
  /** 0 | 1 : 바닥에 웅크려 눈 감고 자기 */
  sleep: number;
  /** 0 | 1 : 반달 눈 + 몸 들썩 (쓰다듬기, 기쁨) */
  happy: number;
  /** 0 | 1 : 다리를 교차로 움직이며 달리기 */
  run: number;
  /** 0 | 1 : 고개 숙여 냠냠 */
  chew: number;
  /** 몸 기준 고개 좌우 회전 목표 (라디안) */
  lookYaw: number;
  /** 고개 숙이기(+)/들기(-) 목표 (라디안) — 코로 툭 치기 등 */
  lookPitch: number;
  /** 0 ~ 1 : 꼬리 신남 정도 */
  excited: number;
  /** 다리 움직임 속도 (rad/s). 걷기 ≈ 9~10, 뛰기 ≈ 18 */
  gait: number;
  /** 0 | 1 : 눈 뜬 채 바닥에 엎드려 쉬기 */
  lie: number;
  /** 0 | 1 : 앞다리 쭉 + 엉덩이 들기 (강아지 플레이 바우 / 고양이 기지개) */
  bow: number;
  /* ----- 진짜 강아지 같은 추가 동작 (0~1, 없으면 0) ----- */
  /** 실제 이동 속도 (몸길이 단위/초) — 걸음 주기를 실제 이동에 맞춰 발 미끄러짐 제거 */
  speed?: number;
  /** 제자리에서 몸을 돌리는 속도 (rad/s) — 돌 때도 발을 딛게 */
  turn?: number;
  /** 앉기 */
  sit?: number;
  /** 뒷발로 서서 조르기 (앉은 상태에서 앞발 들기) */
  beg?: number;
  /** 고개 갸웃 (-1 ~ 1) */
  tilt?: number;
  /** 배 보이며 발라당 */
  roll?: number;
  /** 앞발 주기 / 손 흔들기 */
  paw?: number;
  /** 몸 털기 (물기 털듯 부르르) */
  shake?: number;
  /** 뒷발로 귀 긁기 */
  scratch?: number;
  /** 하품 */
  yawn?: number;
  /** 기지개 (앞→뒤) */
  stretch?: number;
  /** 바닥 킁킁 */
  sniff?: number;
  /** 입술 핥기 */
  lick?: number;
  /** 쓰다듬는 손 쪽으로 기대기 (-1 ~ 1, 방향) */
  lean?: number;
}

export type PetAnimDriverRef = MutableRefObject<PetAnimDriver>;

export function createAnimDriver(): PetAnimDriver {
  return { sleep: 0, happy: 0, run: 0, chew: 0, lookYaw: 0, lookPitch: 0, excited: 0, gait: 18, lie: 0, bow: 0 };
}

/** 펫 3D 모델 컴포넌트 props */
export interface PetModelProps {
  species: PetSpecies;
  /** 실제 .glb 파일 URL. 지정되면 useGLTF + useAnimations로 자동 교체 */
  glbUrl?: string;
  /** glb 사용 시 재생할 애니메이션 이름 (없으면 idle 계열 → 첫 번째 클립) */
  animationName?: string;
  /** 사용자가 들어 올리는 중인지 (살짝 발버둥 치는 연출) */
  lifted?: boolean;
  /** 행동 컨트롤러가 쓰는 포즈 목표값 (없으면 기본 idle) */
  driver?: PetAnimDriverRef;
}

/* =====================================================================
 * 2단계: 다마고치 스탯 & 양육 로그
 * ===================================================================== */
export interface PetStats {
  /** 포만감 0 ~ 100 */
  hunger: number;
  /** 행복도 0 ~ 100 */
  happiness: number;
  /** 에너지 0 ~ 100 */
  energy: number;
}

export type StatKey = keyof PetStats;

export interface PetCareLog {
  feedCount: number;
  petCount: number;
  playCount: number;
  nightVisitCount: number;
  visitCount: number;
  lastVisitAt: number;
  lastNightVisitAt: number;
}

/** localStorage 에 저장되는 펫 상태 */
export interface PersistedPetState {
  version: 1;
  petId: string;
  stats: PetStats;
  lastUpdatedAt: number;
  log: PetCareLog;
  /** 이 시각까지는 깨워 둔 상태 (밤/피곤해도 안 잠) */
  wokeUntil: number;
  /** 에너지가 바닥나서 자는 중 (에너지가 충분히 찰 때까지 유지) */
  tiredSleep: boolean;
}

export type SleepReason = 'night' | 'tired' | null;

/** 교감 액션 */
/** feed: 밥/간식, play: 공놀이, call: 이름 불러 애교 보기 */
export type PetActionType = 'feed' | 'play' | 'call';

/** HUD → 3D 씬으로 내려보내는 명령 (id 가 바뀔 때마다 1회 실행) */
export interface PetCommand {
  type: PetActionType;
  id: number;
}

/** 시간 경과에 따른 스탯 변화량 (1시간 기준) */
export const STAT_RATES_PER_HOUR = {
  awake: { hunger: -5, happiness: -4, energy: -3 },
  asleep: { hunger: -3, happiness: -1.5, energy: 12 },
} as const;

/** 교감 액션 효과 */
export const ACTION_EFFECTS = {
  feed: { hunger: 28, happiness: 6, energy: 3 },
  play: { hunger: -4, happiness: 20, energy: -8 },
  petStroke: { hunger: 0, happiness: 2.5, energy: 0 },
} as const;

export const INITIAL_STATS: PetStats = { hunger: 80, happiness: 80, energy: 85 };

/** 밤 시간대 (23시 ~ 새벽 6시) */
export const NIGHT_START_HOUR = 23;
export const NIGHT_END_HOUR = 6;
/** 이 값 이하로 에너지가 떨어지면 지쳐서 잠듦 */
export const TIRED_ENERGY = 20;
/** 지쳐서 잠든 경우 이 값까지 회복되면 깨어남 */
export const RESTED_ENERGY = 55;

/* =====================================================================
 * 표시용 상수
 * ===================================================================== */
export const SPECIES_LABEL: Record<PetSpecies, string> = {
  dog: '강아지',
  cat: '고양이',
};

export const SPECIES_NAME_PLACEHOLDER: Record<PetSpecies, string> = {
  dog: '예: 콩이',
  cat: '예: 치즈',
};

export const STAT_LABEL: Record<StatKey, string> = {
  hunger: '포만감',
  happiness: '행복도',
  energy: '에너지',
};

export const PET_NAME_MAX_LENGTH = 12;
