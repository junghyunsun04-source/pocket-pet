import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { PetActionType, PetAnimDriver, PetCommand, PetProfile, PetStats, PetTransform } from '../types/pet';
import { DEFAULT_PET_TRANSFORM, INITIAL_STATS, PET_MOVE_RADIUS, PET_SCALE_MAX, PET_SCALE_MIN, createAnimDriver } from '../types/pet';
import { petRegistry } from '../lib/petRegistry';
import { activeSurface } from '../lib/surfaceMap';
import { arProps, blockedByProps, bowlRadius } from '../lib/arProps';
import { handState } from '../lib/handState';
import { clampToArea, usePetGestures, wrapAngle, type PetGestureHandlers } from '../hooks/usePetGestures';
import { sound } from '../utils/sound';
import { PetModel } from './PetModel';
import { Particles, type ParticleApi } from './Particles';
import { TOY_RADIUS, TREAT_REST_Y, Toy3D, Treat3D } from './PlayProps';

/* =====================================================================
 * PetActor — 펫 한 마리의 "몸과 마음"
 *  - 배치 제스처 (이동/크기/회전) + 쓰다듬기
 *  - 행동 상태머신: idle · feed(간식) · play(장난감)
 *  - 수면 포즈 + Zzz, 하트/반짝이 파티클, 효과음 타이밍
 * ===================================================================== */

/** 펫을 들어 올렸을 때 높이 (스케일 1 기준) */
const LIFT_HEIGHT = 0.14;
/** 펫 원점 → 입(주둥이)까지 거리 (스케일 1 기준) — 강아지는 주둥이가 길어서 더 멂 */
const MOUTH_REACH = { dog: 0.6, cat: 0.47 } as const;
/** 머리 위치 (파티클 기준점, 스케일 1 기준) */
const HEAD_POS = { dog: { y: 0.9, z: 0.42 }, cat: { y: 0.8, z: 0.4 } } as const;
/** 간식 비행 시간 / 중력 */
const TREAT_FLIGHT = 0.8;
const TREAT_GRAVITY = -7;
/** 장난감 물리 */
const TOY_GRAVITY = -9;
const TOY_RESTITUTION = 0.58;
const TOY_BOUNDS = 2.5;

export interface PetActorProps {
  profile: PetProfile;
  resetSignal: number;
  command: PetCommand | null;
  isSleeping: boolean;
  onInteract?: () => void;
  /** 쓰다듬기 1단위 (firstInGesture: 이번 쓰다듬기의 첫 단위 → 양육 로그용) */
  onPetStroke?: (firstInGesture: boolean) => void;
  /** 자는 펫을 쓰다듬어 깨웠을 때 */
  onWakeByTouch?: () => void;
  /** 간식 먹기 / 놀이가 끝났을 때 (이때 스탯 반영) */
  onActionComplete?: (type: PetActionType) => void;
  /** 간식/놀이 연출 중 여부 */
  onBusyChange?: (busy: boolean) => void;
  /**
   * 월드 단위 배율. 일반 모드 1, 실제 공간 AR(WebXR, 미터 단위)에서는 0.32
   * → 펫·간식·장난감·파티클·물리 속도가 모두 이 배율로 줄어듦
   */
  unit?: number;
  /** true 면 펫을 숨기고 조작도 잠금 (AR 에서 바닥을 찾기 전) */
  hidden?: boolean;
  /** 현재 스탯 — 자율 행동 성향(배고프면 다가오고, 졸리면 엎드리고…)에 사용 */
  stats?: PetStats;
}

type FeedPhase = 'fly' | 'settle' | 'hop' | 'chew' | 'happy';
type PlayPhase = 'watch' | 'chase' | 'boop' | 'celebrate';

type Behavior =
  | { kind: 'idle' }
  | { kind: 'feed'; phase: FeedPhase; t: number; nom: number; fromX: number; fromZ: number; toX: number; toZ: number }
  | { kind: 'play'; phase: PlayPhase; t: number; round: number; chaseTime: number; booped: boolean }
  | {
      kind: 'auto';
      act: AutoAct;
      t: number;
      dur: number;
      tx: number;
      tz: number;
      cx: number;
      cz: number;
      angle: number;
      cue: number;
      arrivedAt: number;
      /** 동작 변형 (애교 종류 등) */
      variant: number;
      /** 명령으로 시작했는지 (끝나면 바쁨 해제·완료 알림) */
      fromCommand: boolean;
    };

/** 혼자 하는 행동들 */
type AutoAct =
  | 'wander'
  | 'sniff'
  | 'lie'
  | 'look'
  | 'chase'
  | 'zoomies'
  | 'come'
  | 'bow'
  // 진짜 강아지 같은 부가 동작
  | 'sit'
  | 'tilt'
  | 'scratch'
  | 'shake'
  | 'yawn'
  | 'stretch'
  | 'roll'
  | 'spin'
  // 사용자를 향한 애교 (부르기 · 가까이 들여다보기)
  | 'aegyo'
  // 실제 공간: 방석에서 쉬기 · 밥그릇 · 손 쪽으로 오기 · 처음 등장
  | 'nap'
  | 'bowl'
  | 'toHand'
  | 'enter';

/** 사용자 반응(애교·손)으로 끊어도 되는 한가한 행동 */
const INTERRUPTIBLE = new Set<AutoAct>(['wander', 'sniff', 'look', 'sit', 'lie', 'tilt', 'scratch', 'yawn', 'stretch', 'come', 'nap']);

/** 매 동작마다 0 으로 돌려놓는 추가 포즈 값 */
const EXTRA_POSE_KEYS = ['sit', 'beg', 'tilt', 'roll', 'paw', 'shake', 'scratch', 'yawn', 'stretch', 'sniff', 'lick', 'lean'] as const;

const now = () => performance.now() / 1000;
const easeInOut = (x: number) => (x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2);

export function PetActor({
  profile,
  resetSignal,
  command,
  isSleeping,
  onInteract,
  onPetStroke,
  onWakeByTouch,
  onActionComplete,
  onBusyChange,
  unit = 1,
  hidden = false,
  stats = INITIAL_STATS,
}: PetActorProps) {
  const gl = useThree((s) => s.gl);
  const camera = useThree((s) => s.camera);
  const species = profile.species;

  /* ---------- refs ---------- */
  const petRef = useRef<THREE.Group>(null);
  /** 점검용 고정 포즈 */
  const debugPose = useRef<Record<string, number> | null>(null);
  /** 그림자 드리우기 설정을 다시 훑을 때까지 남은 프레임 */
  const shadowScan = useRef(0);
  const treatRef = useRef<THREE.Group>(null);
  const toyRef = useRef<THREE.Group>(null);
  const particles = useRef<ParticleApi>(null);
  const driver = useRef<PetAnimDriver>(createAnimDriver());

  const defaultTransform = (): PetTransform => ({ ...DEFAULT_PET_TRANSFORM, scale: unit });
  const target = useRef<PetTransform>(defaultTransform());
  const current = useRef<PetTransform & { lift: number; hop: number; floorY: number }>({ ...defaultTransform(), lift: 0, hop: 0, floorY: 0 });
  const busyRef = useRef(false);
  /** 제스처 잠금 = 연출 중이거나 숨김 상태 */
  const lockRef = useRef(false);
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;
  lockRef.current = busyRef.current || hidden;
  const scaleRange = useRef<[number, number]>([PET_SCALE_MIN * unit, PET_SCALE_MAX * unit]);
  /** 속도·충격량 배율 (작은 세계일수록 조금 느리게) */
  const k = Math.sqrt(unit);
  /**
   * 펫이 돌아다닐 수 있는 최대 반경.
   * 실제 공간 AR 에서는 공간 지도(바닥·가구·가장자리 인식)가 실제 경계를 정하므로 넉넉하게 2.6m.
   */
  const moveRadius = useRef(unit < 1 ? 2.6 : PET_MOVE_RADIUS * unit);
  const R = moveRadius.current;
  const statsRef = useRef(stats);
  statsRef.current = stats;
  const [lifted, setLifted] = useState(false);
  const liftedRef = useRef(false);

  const sleepingRef = useRef(isSleeping);
  sleepingRef.current = isSleeping;

  const callbacks = useRef({ onInteract, onPetStroke, onWakeByTouch, onActionComplete, onBusyChange });
  callbacks.current = { onInteract, onPetStroke, onWakeByTouch, onActionComplete, onBusyChange };

  const sim = useRef({
    behavior: { kind: 'idle' } as Behavior,
    pettingUntil: 0,
    happyUntil: 0,
    strokeCount: 0,
    wokeThisGesture: false,
    purring: false,
    zTimer: 0.4,
    autoNext: now() + 3.5,
    /** 가까이 들여다볼 때 애교 다음 가능 시각 */
    aegyoNext: now() + 12,
    /** 손 내밀기에 반응할 다음 가능 시각 */
    handNext: 0,
    /** 손으로 쓰다듬기 */
    handStrokeAt: 0,
    handStrokeLast: 0,
    /** 실제 이동 속도 계산용 */
    prevX: 0,
    prevZ: 0,
    prevRot: 0,
    prevHidden: true,
    /** 카메라가 가까이서 들여다본 시간 */
    lookCloseFor: 0,
    lastTouch: 0,
    lastAuto: '' as AutoAct | '',
    treat: {
      active: false,
      t: 0,
      start: new THREE.Vector3(),
      land: new THREE.Vector3(),
      v0: new THREE.Vector3(),
      pos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      spin: new THREE.Euler(),
      scale: 1,
    },
    toy: {
      active: false,
      fading: false,
      scale: 1,
      pos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      quat: new THREE.Quaternion(),
    },
  });

  const tmp = useMemo(
    () => ({
      v1: new THREE.Vector3(),
      v2: new THREE.Vector3(),
      v3: new THREE.Vector3(),
      v4: new THREE.Vector3(),
      v5: new THREE.Vector3(),
      ndc: new THREE.Vector3(),
      right: new THREE.Vector3(),
      forward: new THREE.Vector3(),
      q: new THREE.Quaternion(),
      axis: new THREE.Vector3(),
      raycaster: new THREE.Raycaster(),
      ground: new THREE.Plane(new THREE.Vector3(0, 1, 0), 0),
      ndc2: new THREE.Vector2(),
    }),
    [],
  );

  /* ---------- 헬퍼 ---------- */
  const setBusy = (busy: boolean) => {
    if (busyRef.current === busy) return;
    busyRef.current = busy;
    callbacks.current.onBusyChange?.(busy);
  };

  /** 펫 머리 위 월드 좌표 */
  const headWorld = (out: THREE.Vector3, up = 0.2): THREE.Vector3 => {
    const pet = petRef.current;
    const sleep = driver.current.sleep;
    if (!pet) return out.set(0, 1.1, 0);
    pet.updateMatrixWorld();
    const hp = HEAD_POS[species];
    return pet.localToWorld(out.set(0, hp.y + up - 0.36 * sleep, hp.z - 0.05 * sleep));
  };

  /** 펫 몸이 (x,z) 를 바라보도록 목표 회전 설정 (가장 가까운 방향으로 돎) */
  const faceTowards = (x: number, z: number) => {
    const c = current.current;
    const dx = x - c.x;
    const dz = z - c.z;
    if (Math.hypot(dx, dz) < 1e-3) return;
    const desired = Math.atan2(dx, dz);
    target.current.rotationY = target.current.rotationY + wrapAngle(desired - target.current.rotationY);
  };

  /** 화면 좌표(NDC, -1~1) 아래 바닥(y=0) 지점 */
  const groundFromScreen = (nx: number, ny: number, out: THREE.Vector3): THREE.Vector3 => {
    tmp.ndc2.set(nx, ny);
    tmp.raycaster.setFromCamera(tmp.ndc2, camera);
    if (!tmp.raycaster.ray.intersectPlane(tmp.ground, out)) out.set(0, 0, 0);
    return out;
  };

  /* ---------- 실제 공간 지도 (AR 전용) ---------- */
  /** 지금 쓰는 공간 지도 — 일반 화면 모드에서는 null (기존 규칙대로) */
  const navMap = () => (unit < 1 ? activeSurface.map : null);
  /** 지도 검사에 쓰는 몸통 반지름 (미터) */
  const bodyR = () => 0.16 * current.current.scale;
  /** 그 자리에 설 수 있는지 (바닥 위 + 장애물·가장자리 아님) */
  const canStand = (x: number, z: number) => {
    const m = navMap();
    if (m && blockedByProps(x, z, bodyR())) return false;
    return !m || m.isWalkable(x, z, bodyR());
  };
  /**
   * (fx,fz) 에서 (x,z) 로 한 걸음 — 이동 반경 밖, 가구·벽, 책상 가장자리에 닿으면 그 직전에서 멈춤.
   * 몸통뿐 아니라 코끝(진행 방향 앞)도 확인해서 얼굴이 소파에 파묻히지 않게 함.
   */
  const stepTo = (fx: number, fz: number, x: number, z: number): { x: number; z: number; blocked: boolean } => {
    const a = clampToArea(x, z, R);
    const m = navMap();
    if (!m) return { x: a.x, z: a.z, blocked: false };
    const r = bodyR();
    const res = m.clampSegment(fx, fz, a.x, a.z, r);
    // 밥그릇은 밟고 지나가지 않음 (그릇 앞에서 멈춤)
    if (!blockedByProps(fx, fz, r) && blockedByProps(res.x, res.z, r)) return { x: fx, z: fz, blocked: true };
    const dx = a.x - fx;
    const dz = a.z - fz;
    const len = Math.hypot(dx, dz);
    if (len > 1e-5 && m.isWalkable(fx, fz, r)) {
      const reach = 0.42 * current.current.scale;
      const nx = res.x + (dx / len) * reach;
      const nz = res.z + (dz / len) * reach;
      if (!m.isWalkable(nx, nz, r * 0.45)) return { x: fx, z: fz, blocked: true };
    }
    return res;
  };
  /** 지금 자리에서 장애물 없이 걸어갈 수 있는 지점인지 */
  const reachable = (x: number, z: number) => {
    const m = navMap();
    if (!m) return true;
    const c = current.current;
    return m.pathClear(c.x, c.z, x, z, bodyR());
  };

  /** 몸 기준 (x,z) 방향으로의 상대 각도 (고개 돌리기용) */
  const relativeYaw = (x: number, z: number) => {
    const c = current.current;
    return wrapAngle(Math.atan2(x - c.x, z - c.z) - c.rotationY);
  };

  const finishBehavior = () => {
    const d = driver.current;
    const prev = sim.current.behavior;
    if (prev.kind === 'auto' && prev.fromCommand) {
      callbacks.current.onActionComplete?.(prev.act === 'bowl' ? 'feed' : 'call');
    }
    EXTRA_POSE_KEYS.forEach((k) => {
      d[k] = 0;
    });
    d.run = 0;
    d.chew = 0;
    d.lookPitch = 0;
    d.excited = 0;
    d.gait = 18;
    d.lie = 0;
    d.bow = 0;
    current.current.hop = 0;
    const s = sim.current;
    s.behavior = { kind: 'idle' };
    // 다음 자율 행동까지 잠깐 쉬기 (지쳤으면 더 오래)
    s.autoNext = now() + (statsRef.current.energy < 35 ? 5 + Math.random() * 4 : 2.5 + Math.random() * 3.5);
    setBusy(false);
  };

  /** 사용자가 만지면 하던 자율 행동을 멈추고 사용자에게 집중 */
  const interruptAuto = () => {
    const s = sim.current;
    s.lastTouch = now();
    if (s.behavior.kind === 'auto') finishBehavior();
  };

  const abortBehavior = () => {
    const s = sim.current;
    if (s.behavior.kind === 'idle') return;
    s.treat.active = false;
    if (treatRef.current) treatRef.current.visible = false;
    if (s.toy.active) s.toy.fading = true;
    finishBehavior();
  };

  /* ---------- 제스처 (쓰다듬기 · 배치) ---------- */
  const handlers = useRef<PetGestureHandlers>({
    onInteract: () => callbacks.current.onInteract?.(),
    onLiftChange: (value) => {
      liftedRef.current = value;
      setLifted(value);
    },
    onManipulateStart: () => interruptAuto(),
    onTap: () => {
      interruptAuto();
      const s = sim.current;
      s.happyUntil = now() + 0.7;
      particles.current?.emit('heart', headWorld(tmp.v1, 0.12), 1);
      sound.heartPop();
      sound.voice(species, 'happy');
    },
    onStroke: (first) => {
      interruptAuto();
      const s = sim.current;
      const t = now();
      if (first) {
        s.strokeCount = 0;
        s.wokeThisGesture = false;
      }
      s.strokeCount += 1;
      s.pettingUntil = t + 0.65;

      // 자고 있으면 쓰다듬어 깨우기
      if (sleepingRef.current && !s.wokeThisGesture) {
        s.wokeThisGesture = true;
        callbacks.current.onWakeByTouch?.();
      }

      particles.current?.emit('heart', headWorld(tmp.v1, 0.1), first ? 2 : 1);
      sound.heartPop();
      if (species === 'cat') {
        if (!s.purring) {
          s.purring = true;
          sound.startPurr();
        }
      } else if (s.strokeCount % 5 === 0) {
        sound.whine();
      }
      callbacks.current.onPetStroke?.(first);
    },
  });
  // species 는 펫이 바뀌면 AR 씬이 새로 마운트되므로 최초 값으로 충분

  // 드래그로 옮길 때도 실제 공간 지도 적용 (가구 속·책상 밖으로는 못 옮김)
  const constrainRef = useRef<((fx: number, fz: number, x: number, z: number) => { x: number; z: number }) | null>(null);
  constrainRef.current = unit < 1 ? (fx, fz, x, z) => {
    const m = activeSurface.map;
    if (!m) return { x, z };
    activeSurface.vizUntil = performance.now() / 1000 + 1.5; // 옮기는 동안 다닐 수 있는 곳 표시
    return m.clampSegment(fx, fz, x, z, bodyR());
  } : null;
  usePetGestures({ gl, camera, petRef, target, busyRef: lockRef, handlers, scaleRange, moveRadius, constrain: constrainRef });

  /* ---------- 외부(USDZ 내보내기 등)에서 펫 오브젝트를 참조할 수 있게 등록 ---------- */
  useEffect(() => {
    const obj = petRef.current;
    petRegistry.object = obj;
    return () => {
      if (petRegistry.object === obj) petRegistry.object = null;
    };
  }, []);

  /* ---------- 위치 초기화 ---------- */
  const firstReset = useRef(true);
  useEffect(() => {
    if (firstReset.current) {
      firstReset.current = false;
      return;
    }
    abortBehavior();
    target.current = defaultTransform();
  }, [resetSignal]);

  /* ---------- 깨어날 때 리액션 ---------- */
  const prevSleeping = useRef(isSleeping);
  useEffect(() => {
    if (prevSleeping.current && !isSleeping) {
      sim.current.happyUntil = now() + 1.3;
      window.setTimeout(() => sound.voice(species, 'sleepy'), 250);
      particles.current?.emit('sparkle', headWorld(tmp.v1, 0.15), 8);
    }
    if (!prevSleeping.current && isSleeping) {
      sim.current.zTimer = 0.6;
    }
    prevSleeping.current = isSleeping;
  }, [isSleeping]);

  /* ---------- 명령 처리: 간식 / 놀기 ---------- */
  const handledCommand = useRef<number | null>(command?.id ?? null);

  const startFeed = () => {
    const s = sim.current;
    const c = current.current;
    const tr = s.treat;

    // 화면 아래쪽(카메라 바로 앞)에서 출발
    const fwd = camera.getWorldDirection(tmp.v1);
    const up = tmp.v2.set(0, 1, 0).applyQuaternion(camera.quaternion);
    tr.start.copy(camera.position).addScaledVector(fwd, 0.7).addScaledVector(up, -0.42);

    // 펫과 카메라 사이, 펫 코앞에 떨어지도록
    const toCam = tmp.v3.set(camera.position.x - c.x, 0, camera.position.z - c.z);
    if (toCam.lengthSq() < 1e-6) toCam.set(0, 0, 1);
    toCam.normalize();
    let landed = clampToArea(c.x + toCam.x * 0.62 * c.scale, c.z + toCam.z * 0.62 * c.scale, R * 1.1);
    if (!canStand(landed.x, landed.z) || !reachable(landed.x, landed.z)) {
      // 앞이 가구·가장자리면, 다닐 수 있는 곳 중 펫 근처로
      landed = pickSpot(0.7 * c.scale, 0.5) ?? { x: c.x, z: c.z };
    }
    tr.land.set(landed.x, TREAT_REST_Y * unit, landed.z);

    // 포물선 초기 속도: land = start + v0*T + 0.5*g*T²
    tr.v0
      .copy(tr.land)
      .sub(tr.start)
      .add(tmp.v1.set(0, -0.5 * TREAT_GRAVITY * TREAT_FLIGHT * TREAT_FLIGHT, 0))
      .divideScalar(TREAT_FLIGHT);

    tr.active = true;
    tr.t = 0;
    tr.scale = 1;
    tr.pos.copy(tr.start);
    tr.vel.set(0, 0, 0);
    tr.spin.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);

    s.behavior = { kind: 'feed', phase: 'fly', t: 0, nom: 0, fromX: 0, fromZ: 0, toX: 0, toZ: 0 };
    driver.current.excited = 1;
    faceTowards(tr.land.x, tr.land.z);
    setBusy(true);
    sound.whoosh();
  };

  const startPlay = () => {
    const s = sim.current;
    const toy = s.toy;
    const r = TOY_RADIUS[species] * unit;

    // 화면 왼쪽/오른쪽 바깥에서 통통 튀며 굴러 들어와 펫 앞을 가로지르도록
    // (휴대폰 세로 화면에서도 놀이가 화면 밖으로 벗어나지 않게 화면 좌표 기준으로 위치 결정)
    const dir = Math.random() < 0.5 ? 1 : -1;
    if (navMap()) {
      // 실제 공간: 화면 밖(가구 너머일 수도 있음)이 아니라, 펫 근처 다닐 수 있는 곳에 공을 톡 떨어뜨림
      const c = current.current;
      const drop = pickSpot(1.0 * c.scale, 0.45) ?? { x: c.x, z: c.z + 0.5 * c.scale };
      const dest = pickSpot(1.2 * c.scale, 0.4) ?? { x: c.x, z: c.z };
      toy.pos.set(drop.x, r + 0.4 * unit, drop.z);
      toy.vel.set((dest.x - drop.x) * 0.8, 0.6 * k, (dest.z - drop.z) * 0.8);
    } else {
      const start = groundFromScreen(dir * 1.15, -0.12, tmp.v1);
      const destPoint = groundFromScreen(-dir * 0.4, -0.2, tmp.v2);
      const dest = clampToArea(destPoint.x, destPoint.z, R);
      toy.pos.set(start.x, r + 0.45 * unit, start.z);
      toy.vel.set((dest.x - toy.pos.x) * 1.2, 1.4 * k, (dest.z - toy.pos.z) * 1.2);
    }
    toy.quat.identity();
    toy.active = true;
    toy.fading = false;
    toy.scale = 1;

    s.behavior = { kind: 'play', phase: 'watch', t: 0, round: 0, chaseTime: 0, booped: false };
    driver.current.excited = 1;
    setBusy(true);
    sound.voice(species, 'call');
  };

  /* ---------- 자율 행동 고르기: 스탯·성향에 따라 확률적으로 ---------- */
  const pickAutoAct = (): AutoAct => {
    const st = statsRef.current;
    const w: [AutoAct, number][] = [];
    const add = (a: AutoAct, n: number) => w.push([a, n]);
    const ar = unit < 1;
    const hasBed = ar && Boolean(arProps.bed);
    const hasBowl = ar && Boolean(arProps.bowl);
    if (st.energy < 35) {
      add(hasBed ? 'nap' : 'lie', hasBed ? 55 : 45);
      add('yawn', 16);
      add('stretch', 8);
      add('sniff', 10);
      add('look', 12);
      add('sit', 10);
    } else if (st.hunger < 30) {
      add(hasBowl ? 'bowl' : 'come', 40);
      add('sniff', 22);
      add('look', 10);
      add('sit', 10);
      add('wander', 12);
      add('aegyo', 8);
    } else if (st.happiness > 80 && st.energy > 50) {
      add('zoomies', 10);
      add(species === 'dog' ? 'chase' : 'bow', 10);
      add('bow', 8);
      add('wander', 20);
      add('sniff', 12);
      add('look', 8);
      add('come', 8);
      add('aegyo', 12);
      add('roll', 7);
      add('spin', 6);
      add('shake', 5);
      add('tilt', 6);
    } else {
      add('wander', 28);
      add('sniff', 18);
      add('look', 12);
      add('bow', 6);
      add('lie', 8);
      add('come', 6);
      add('sit', 12);
      add('tilt', 6);
      add('scratch', 6);
      add('shake', 4);
      add('yawn', 5);
      add('stretch', 6);
      add('aegyo', 5);
      if (hasBed) add('nap', 6);
      if (hasBowl) add('bowl', st.hunger < 60 ? 14 : 4);
      if (species === 'dog') add('chase', 4);
    }
    const roll = () => {
      const total = w.reduce((sum, [, n]) => sum + n, 0);
      let r = Math.random() * total;
      for (const [a, n] of w) {
        r -= n;
        if (r <= 0) return a;
      }
      return w[0][0];
    };
    let act = roll();
    if (act === sim.current.lastAuto) act = roll(); // 같은 행동 연속은 덜 나오게
    return act;
  };

  /**
   * 가까운 지점 하나 고르기
   *  - 일반 모드: 화면 안(버튼에 가리지 않는 곳)
   *  - 실제 공간 AR: 공간 지도에서 바닥이 확인됐고, 가는 길에 장애물이 없는 곳
   *    (마땅한 곳이 없으면 null → 제자리 행동으로 대체)
   */
  function pickSpot(maxDist: number, minFrac = 0.35): { x: number; z: number } | null {
    const c = current.current;
    const m = navMap();
    if (m) {
      for (let i = 0; i < 28; i++) {
        const a = Math.random() * Math.PI * 2;
        const r = (minFrac + Math.random() * (1 - minFrac)) * maxDist;
        const p = clampToArea(c.x + Math.sin(a) * r, c.z + Math.cos(a) * r, R);
        if (m.pathClear(c.x, c.z, p.x, p.z, bodyR())) return p;
      }
      return null;
    }
    for (let i = 0; i < 10; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = (minFrac + Math.random() * (1 - minFrac)) * maxDist;
      const p = clampToArea(c.x + Math.sin(a) * r, c.z + Math.cos(a) * r, R);
      if (unit < 1) return p;
      tmp.ndc.set(p.x, 0, p.z).project(camera);
      if (Math.abs(tmp.ndc.x) < 0.6 && tmp.ndc.y > -0.4 && tmp.ndc.y < 0.12) return p;
    }
    return { x: c.x * 0.5, z: c.z * 0.5 };
  }

  const startAuto = () => startAct(pickAutoAct());

  /** 특정 행동 시작 (자율 · 명령 · 손 · 등장) */
  const startAct = (requested: AutoAct, fromCommand = false) => {
    const s = sim.current;
    const c = current.current;
    let act = requested;
    // 실제 공간에서 우다다 돌 자리가 없으면(가구 사이 좁은 곳) 제자리 행동으로
    if (act === 'zoomies' && navMap()) {
      const r = 0.42 * c.scale;
      let ok = true;
      for (let i = 0; i < 10 && ok; i++) {
        const a = (i / 10) * Math.PI * 2;
        ok = canStand(c.x + Math.sin(a) * r, c.z - r + Math.cos(a) * r);
      }
      if (!ok) act = species === 'dog' ? 'chase' : 'bow';
    }
    s.lastAuto = act;
    const base = {
      kind: 'auto' as const,
      act,
      t: 0,
      dur: 4,
      tx: c.x,
      tz: c.z,
      cx: c.x,
      cz: c.z,
      angle: 0,
      cue: 0,
      arrivedAt: -1,
      variant: Math.random(),
      fromCommand,
    };
    if (fromCommand) setBusy(true);
    switch (act) {
      case 'wander': {
        const p = pickSpot(1.1 * c.scale);
        if (!p) {
          // 갈 곳이 없으면 두리번
          s.behavior = { ...base, act: 'look', dur: 3.2 };
          s.lastAuto = 'look';
          break;
        }
        s.behavior = { ...base, dur: 7, tx: p.x, tz: p.z };
        break;
      }
      case 'sniff': {
        let fwd = c.rotationY;
        // 앞이 막혀 있으면 열린 쪽으로 냄새 맡으러
        for (let i = 0; i < 8; i++) {
          const ax = c.x + Math.sin(fwd) * 0.25 * c.scale;
          const az = c.z + Math.cos(fwd) * 0.25 * c.scale;
          if (canStand(ax, az)) break;
          fwd += Math.PI / 4;
        }
        const p = clampToArea(c.x + Math.sin(fwd) * 0.25 * c.scale, c.z + Math.cos(fwd) * 0.25 * c.scale, R);
        s.behavior = { ...base, dur: 2.8, tx: p.x, tz: p.z };
        break;
      }
      case 'lie':
        s.behavior = { ...base, dur: 6 + Math.random() * 5 };
        break;
      case 'look':
        s.behavior = { ...base, dur: 3.2 };
        break;
      case 'chase':
        s.behavior = { ...base, dur: 2.1 };
        break;
      case 'zoomies': {
        const r = 0.42 * c.scale;
        // 화면 가장자리에 있으면 가운데 쪽에서 원을 그리도록
        const center = unit < 1 ? { x: c.x, z: c.z - r } : { x: c.x * 0.6, z: (c.z - r) * 0.6 };
        s.behavior = { ...base, dur: 3.2, cx: center.x, cz: center.z, angle: 0 };
        break;
      }
      case 'come': {
        // 사용자(카메라) 쪽으로 걸어와서 올려다보기
        const dx = camera.position.x - c.x;
        const dz = camera.position.z - c.z;
        const dist = Math.hypot(dx, dz) || 1;
        const stop = unit < 1 ? 0.5 : 2.6;
        const go = Math.max(0, dist - stop);
        const p = clampToArea(c.x + (dx / dist) * go, c.z + (dz / dist) * go, R);
        s.behavior = { ...base, dur: 7.5, tx: p.x, tz: unit < 1 ? p.z : Math.min(p.z, 0.9) };
        break;
      }
      case 'sit':
        s.behavior = { ...base, dur: 3.5 + Math.random() * 3 };
        break;
      case 'tilt':
        s.behavior = { ...base, dur: 2.4 };
        break;
      case 'scratch':
        s.behavior = { ...base, dur: 2.6 };
        break;
      case 'shake':
        s.behavior = { ...base, dur: 1.7 };
        break;
      case 'yawn':
        s.behavior = { ...base, dur: 2.6 };
        break;
      case 'stretch':
        s.behavior = { ...base, dur: 3.2 };
        break;
      case 'roll':
        s.behavior = { ...base, dur: 4.2 };
        break;
      case 'spin':
        s.behavior = { ...base, dur: 2.2, angle: c.rotationY };
        break;
      case 'aegyo': {
        // 사용자 앞으로 와서 (멀면) → 앉아 갸웃갸웃 → 조르기/손/발라당/뱅글 중 하나
        const toCam = tmp.v3.set(camera.position.x - c.x, 0, camera.position.z - c.z);
        const dist = toCam.length();
        const want = unit < 1 ? 0.55 : 2.2;
        let tx = c.x;
        let tz = c.z;
        if (dist > want * 1.25) {
          toCam.normalize();
          const p = clampToArea(c.x + toCam.x * (dist - want), c.z + toCam.z * (dist - want), R);
          tx = p.x;
          tz = unit < 1 ? p.z : Math.min(p.z, 0.9);
        }
        s.behavior = { ...base, dur: 9, tx, tz };
        break;
      }
      case 'nap': {
        const bed = arProps.bed;
        if (!bed) {
          s.behavior = { ...base, act: 'lie', dur: 8 };
          break;
        }
        s.behavior = { ...base, dur: 14 + Math.random() * 10, tx: bed.x, tz: bed.z };
        break;
      }
      case 'bowl': {
        const bowl = arProps.bowl;
        if (!bowl) {
          s.behavior = { ...base, act: 'come', dur: 7.5 };
          break;
        }
        // 그릇 앞, 펫 쪽에서 다가가는 자리
        const dx = c.x - bowl.x;
        const dz = c.z - bowl.z;
        const l = Math.hypot(dx, dz) || 1;
        const reach = bowlRadius() + MOUTH_REACH[species] * c.scale * 0.85;
        s.behavior = { ...base, dur: 16, tx: bowl.x + (dx / l) * reach, tz: bowl.z + (dz / l) * reach, cx: bowl.x, cz: bowl.z };
        break;
      }
      case 'toHand':
        s.behavior = { ...base, dur: 9 };
        break;
      case 'enter': {
        // 카메라 옆쪽 조금 떨어진 곳에서 걸어 들어오기
        const fwd = tmp.v1.set(0, 0, -1).applyQuaternion(camera.quaternion);
        fwd.y = 0;
        if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1);
        fwd.normalize();
        const side = base.variant < 0.5 ? 1 : -1;
        const rx = -fwd.z * side;
        const rz = fwd.x * side;
        const dist = 3.2 * c.scale;
        const sx = c.x + rx * dist + fwd.x * dist * 0.35;
        const sz = c.z + rz * dist + fwd.z * dist * 0.35;
        const tg0 = target.current;
        s.behavior = { ...base, dur: 9, tx: c.x, tz: c.z, cx: sx, cz: sz };
        tg0.x = sx;
        tg0.z = sz;
        c.x = sx;
        c.z = sz;
        tg0.rotationY = Math.atan2(base.tx - sx, base.tz - sz);
        c.rotationY = tg0.rotationY;
        s.prevX = sx;
        s.prevZ = sz;
        s.prevRot = c.rotationY;
        break;
      }
      case 'bow':
      default:
        s.behavior = { ...base, dur: 1.9 };
        break;
    }
  };

  useEffect(() => {
    if (!command || handledCommand.current === command.id) return;
    handledCommand.current = command.id;
    if (busyRef.current || sleepingRef.current) return;
    if (sim.current.behavior.kind === 'auto') finishBehavior();
    if (command.type === 'call') startAct('aegyo', true);
    else if (command.type === 'feed' && unit < 1 && arProps.bowl) {
      // 실제 공간에 밥그릇이 있으면: 그릇에 사료를 담고 강아지가 와서 먹음
      arProps.bowl.food = 1;
      arProps.version++;
      sound.nom();
      startAct('bowl', true);
    } else if (command.type === 'feed') startFeed();
    else startPlay();
  }, [command]);

  // 점검용: 주소에 ?debugmap 이 있으면 콘솔에서 동작을 직접 실행 (window.__petAct('aegyo', 0.2))
  useEffect(() => {
    if (!window.location.search.includes('debugmap')) return undefined;
    const w = window as unknown as {
      __petAct?: (a: AutoAct, variant?: number) => void;
      __petPose?: (pose: Record<string, number> | null) => void;
    };
    w.__petPose = (pose) => {
      debugPose.current = pose;
      if (sim.current.behavior.kind !== 'idle') finishBehavior();
      sim.current.autoNext = now() + 600;
    };
    w.__petAct = (a, variant) => {
      if (sim.current.behavior.kind !== 'idle') finishBehavior();
      startAct(a);
      const b = sim.current.behavior;
      if (b.kind === 'auto' && variant !== undefined) b.variant = variant;
      sim.current.autoNext = now() + 60;
    };
    return () => {
      delete w.__petAct;
      delete w.__petPose;
    };
  });

  // 언마운트 시 골골송 정리
  useEffect(
    () => () => {
      sound.stopPurr(0.1);
    },
    [],
  );

  /* =====================================================================
   * 매 프레임
   * ===================================================================== */
  useFrame((_, delta) => {
    const dt = Math.max(0, Math.min(delta, 0.1));
    const t = now();
    const s = sim.current;
    const d = driver.current;
    const c = current.current;
    const tg = target.current;
    const b = s.behavior;
    const damp = THREE.MathUtils.damp;
    lockRef.current = busyRef.current || hiddenRef.current;

    /* ---------- 기본 표정 (idle) ---------- */
    const petting = t < s.pettingUntil;
    if (b.kind === 'idle') {
      d.sleep = sleepingRef.current && !petting ? 1 : 0;
      d.happy = petting || t < s.happyUntil ? 1 : 0;
      d.excited = petting ? 1 : 0;
      d.run = 0;
      d.chew = 0;
      d.lookPitch = 0;
      // 평소엔 카메라(사용자)를 살짝 바라봄
      d.lookYaw = relativeYaw(camera.position.x, camera.position.z) * 0.55;
    } else {
      d.sleep = 0;
    }

    if (s.purring && t > s.pettingUntil + 0.25) {
      s.purring = false;
      sound.stopPurr();
    }

    /* ---------- Zzz ---------- */
    if (d.sleep > 0.5) {
      s.zTimer -= dt;
      if (s.zTimer <= 0) {
        s.zTimer = 1.15;
        particles.current?.emit('z', headWorld(tmp.v1, 0.16).add(tmp.v2.set(0.1, 0, 0)), 1);
      }
    }

    /* ---------- 자율 행동: 혼자서도 진짜 강아지·고양이처럼 ---------- */
    if (
      s.behavior.kind === 'idle' &&
      !sleepingRef.current &&
      !hiddenRef.current &&
      !liftedRef.current &&
      t > s.autoNext &&
      t > s.pettingUntil + 1.5 &&
      t > s.lastTouch + 2.5
    ) {
      startAuto();
    }

    const ab = s.behavior;
    if (ab.kind === 'auto') {
      if ((sleepingRef.current && ab.act !== 'nap') || liftedRef.current) {
        finishBehavior();
      } else {
        ab.t += dt;
        d.sleep = 0;
        d.happy = petting || t < s.happyUntil ? 1 : 0;
        d.chew = 0;
        d.lookPitch = 0;
        d.run = 0;
        d.gait = 18;
        d.lie = 0;
        d.bow = 0;
        d.excited = 0;
        EXTRA_POSE_KEYS.forEach((k) => {
          d[k] = 0;
        });
        const camYaw = relativeYaw(camera.position.x, camera.position.z);
        // 사용자(카메라) 얼굴 높이를 올려다보는 각도
        const head0 = headWorld(tmp.v4, 0);
        const camPitch = -THREE.MathUtils.clamp(
          Math.atan2(camera.position.y - head0.y, Math.hypot(camera.position.x - head0.x, camera.position.z - head0.z)),
          0,
          0.55,
        );
        const hearts = (n = 1) => particles.current?.emit('heart', headWorld(tmp.v1, 0.12), n);

        /** 일반 화면 모드에서 그 지점이 화면 안(버튼에 가리지 않는 곳)인지 */
        const onScreen = (x: number, z: number) => {
          if (unit < 1) return true; // 실제 공간 AR 에서는 화면 밖으로 걸어가도 자연스러움
          tmp.ndc.set(x, 0, z).project(camera);
          return Math.abs(tmp.ndc.x) < 0.62 && tmp.ndc.y > -0.45 && tmp.ndc.y < 0.16;
        };

        /** (x,z) 로 걸어가기 — 몸이 먼저 방향을 돌린 뒤 출발해 미끄러지지 않음 */
        const walkTo = (x: number, z: number, speed: number, gait: number): boolean => {
          const dx = x - c.x;
          const dz = z - c.z;
          const dist = Math.hypot(dx, dz);
          if (dist < 0.035 * c.scale) return true;
          faceTowards(x, z);
          d.run = 1;
          d.gait = gait;
          const facingErr = Math.abs(wrapAngle(Math.atan2(dx, dz) - c.rotationY));
          if (facingErr < 0.9) {
            const step = Math.min(speed * dt, dist);
            const next = stepTo(tg.x, tg.z, tg.x + (dx / dist) * step, tg.z + (dz / dist) * step);
            if (next.blocked) return true; // 가구·벽·가장자리 앞에서 멈춤
            if (!onScreen(next.x, next.z)) return true; // 화면 가장자리에 닿으면 거기서 멈춤
            tg.x = next.x;
            tg.z = next.z;
          }
          return false;
        };

        switch (ab.act) {
          case 'wander': {
            if (ab.arrivedAt < 0) {
              if (walkTo(ab.tx, ab.tz, 0.5 * c.scale, 9.5)) ab.arrivedAt = ab.t;
            } else {
              d.lookYaw = camYaw * 0.5;
              if (ab.t - ab.arrivedAt > 0.8) ab.t = ab.dur;
            }
            break;
          }
          case 'sniff': {
            walkTo(ab.tx, ab.tz, 0.12 * c.scale, 6);
            d.lookPitch = 0.5 + Math.sin(t * 14) * 0.05;
            d.lookYaw = Math.sin(ab.t * 1.6) * 0.45;
            if ((ab.cue === 0 && ab.t > 0.25) || (ab.cue === 1 && ab.t > 1.5)) {
              ab.cue += 1;
              sound.sniff();
            }
            break;
          }
          case 'lie': {
            d.lie = 1;
            d.lookYaw = camYaw * 0.35 + Math.sin(ab.t * 0.4) * 0.2;
            break;
          }
          case 'look': {
            d.lookYaw = ab.t < 1 ? -0.75 : ab.t < 2.1 ? 0.75 : camYaw * 0.8;
            d.lookPitch = ab.t > 2.1 ? -0.12 : -0.04;
            break;
          }
          case 'chase': {
            // 자기 꼬리 잡기 빙글빙글
            tg.rotationY += dt * 7;
            d.run = 1;
            d.gait = 18;
            d.excited = 1;
            d.lookYaw = -0.6;
            if (ab.cue === 0 && ab.t > ab.dur - 0.3) {
              ab.cue = 1;
              sound.voice(species, 'happy');
              s.happyUntil = t + 1;
            }
            break;
          }
          case 'zoomies': {
            // 신나서 우다다! 작은 원을 그리며 달리기
            const r = 0.42 * c.scale;
            ab.angle += dt * 3.3;
            const nx = ab.cx + Math.sin(ab.angle) * r;
            const nz = ab.cz + Math.cos(ab.angle) * r;
            const next = stepTo(tg.x, tg.z, nx, nz);
            faceTowards(ab.cx + Math.sin(ab.angle + 0.35) * r, ab.cz + Math.cos(ab.angle + 0.35) * r);
            if (!next.blocked && onScreen(next.x, next.z)) {
              tg.x = next.x;
              tg.z = next.z;
            }
            d.run = 1;
            d.gait = 18;
            d.excited = 1;
            if (ab.cue === 0 && ab.t > 1.2) {
              ab.cue = 1;
              sound.voice(species, 'happy');
            }
            break;
          }
          case 'come': {
            if (ab.arrivedAt < 0) {
              if (walkTo(ab.tx, ab.tz, 0.6 * c.scale, 10)) {
                ab.arrivedAt = ab.t;
                faceTowards(camera.position.x, camera.position.z);
              }
            } else {
              d.lookYaw = camYaw;
              d.lookPitch = -0.22; // 올려다보기
              d.excited = 1;
              if (ab.cue === 0) {
                ab.cue = 1;
                sound.voice(species, statsRef.current.hunger < 30 ? 'sleepy' : 'call');
              }
              if (statsRef.current.happiness > 50) d.happy = ab.t - ab.arrivedAt > 0.6 ? 1 : d.happy;
              if (ab.t - ab.arrivedAt > 1.9) ab.t = ab.dur;
            }
            break;
          }
          case 'sit': {
            d.sit = 1;
            d.lookYaw = camYaw * 0.7;
            d.lookPitch = camPitch * 0.6;
            if (ab.variant > 0.55 && ab.t > 1.4 && ab.t < 2.3) d.tilt = ab.variant > 0.78 ? 1 : -1;
            if (ab.t > ab.dur - 0.6 && ab.t < ab.dur - 0.3) d.lick = 1;
            break;
          }
          case 'tilt': {
            // 고개 갸웃갸웃 ("응?")
            if (ab.variant > 0.45) d.sit = 1;
            d.lookYaw = camYaw;
            d.lookPitch = camPitch;
            const dir = ab.variant > 0.5 ? 1 : -1;
            d.tilt = ab.t < 0.25 ? 0 : ab.t < 1.15 ? dir : ab.t < 2.0 ? -dir : 0;
            if (ab.cue === 0 && ab.t > 0.3) {
              ab.cue = 1;
              if (species === 'dog' && ab.variant > 0.6) sound.whine();
            }
            break;
          }
          case 'scratch': {
            d.sit = 1;
            d.scratch = ab.t > 0.45 && ab.t < 2.2 ? 1 : 0;
            if (ab.t > 2.25) d.shake = ab.t < 2.55 ? 0.5 : 0;
            break;
          }
          case 'shake': {
            d.shake = ab.t > 0.15 && ab.t < 1.35 ? 1 : 0;
            if (ab.cue === 0 && ab.t > 0.18) {
              ab.cue = 1;
              sound.whoosh();
            }
            if (ab.cue === 1 && ab.t > 0.75) {
              ab.cue = 2;
              sound.whoosh();
            }
            break;
          }
          case 'yawn': {
            if (ab.variant > 0.5) d.sit = 1;
            d.yawn = ab.t > 0.3 && ab.t < 1.75 ? 1 : 0;
            d.lick = ab.t > 1.95 && ab.t < 2.25 ? 1 : 0;
            if (ab.cue === 0 && ab.t > 0.55) {
              ab.cue = 1;
              sound.voice(species, 'sleepy');
            }
            break;
          }
          case 'stretch': {
            // 앞으로 쭉 → 하품 → 뒷다리 쭉
            d.stretch = ab.t < 1.9 ? 1 : ab.t < 2.7 ? 0.45 : 0;
            d.yawn = ab.t > 0.5 && ab.t < 1.5 ? 0.8 : 0;
            d.lookPitch = -0.15;
            break;
          }
          case 'roll': {
            d.lookYaw = camYaw * 0.6;
            if (ab.t < 0.55) d.lie = 1;
            else if (ab.t < 3.7) {
              d.roll = 1;
              d.happy = 1;
              d.excited = 1;
              if (ab.cue === 0 && ab.t > 1.1) {
                ab.cue = 1;
                sound.voice(species, 'happy');
                hearts(2);
              }
            }
            break;
          }
          case 'spin': {
            // 제자리 뱅글 → 플레이 바우
            const dir = ab.variant > 0.5 ? 1 : -1;
            if (ab.t < 1.3) {
              tg.rotationY = ab.angle + easeInOut(ab.t / 1.3) * Math.PI * 2 * dir;
              d.excited = 1;
            } else {
              d.bow = 1;
              d.excited = 1;
              d.lookYaw = camYaw;
              if (ab.cue === 0) {
                ab.cue = 1;
                sound.voice(species, 'happy');
              }
            }
            break;
          }
          case 'aegyo': {
            if (ab.arrivedAt < 0) {
              if (walkTo(ab.tx, ab.tz, 0.75 * c.scale, 11) || ab.t > 4) {
                ab.arrivedAt = ab.t;
                faceTowards(camera.position.x, camera.position.z);
                ab.dur = ab.t + 6.2;
              }
              d.excited = 1;
              d.happy = 1;
            } else {
              const a = ab.t - ab.arrivedAt;
              faceTowards(camera.position.x, camera.position.z);
              d.lookYaw = camYaw;
              d.lookPitch = camPitch;
              d.happy = 1;
              d.excited = 0.6;
              d.sit = 1;
              if (a > 0.55 && a < 1.45) d.tilt = 1;
              else if (a > 1.45 && a < 2.35) d.tilt = -1;
              if (a > 2.4 && a < 5.0) {
                const v = ab.variant;
                if (v < 0.32) {
                  d.beg = 1;
                  d.excited = 1;
                } else if (v < 0.58) {
                  d.paw = 1;
                } else if (v < 0.8) {
                  d.sit = 0;
                  d.roll = a > 2.6 ? 1 : 0;
                  d.excited = 1;
                } else {
                  d.sit = 0;
                  if (a < 3.7) tg.rotationY = Math.atan2(camera.position.x - c.x, camera.position.z - c.z) + easeInOut((a - 2.4) / 1.3) * Math.PI * 2;
                  else d.bow = 1;
                  d.excited = 1;
                }
                if (ab.cue === 0 && a > 2.6) {
                  ab.cue = 1;
                  sound.voice(species, 'happy');
                  hearts(2);
                }
                if (ab.cue === 1 && a > 4.0) {
                  ab.cue = 2;
                  hearts(1);
                }
              }
              if (a > 5.1 && a < 5.45) d.lick = 1;
            }
            break;
          }
          case 'nap': {
            const bed = arProps.bed;
            if (!bed) {
              ab.t = ab.dur;
              break;
            }
            if (ab.arrivedAt < 0) {
              const dx = bed.x - c.x;
              const dz = bed.z - c.z;
              const close = Math.hypot(dx, dz) < 0.06 * c.scale + 0.02;
              if (close || walkTo(bed.x, bed.z, 0.42 * c.scale, 8)) {
                // 진짜 강아지처럼 제자리에서 한 바퀴 빙글 돌고 눕기
                ab.arrivedAt = ab.t;
                ab.angle = c.rotationY;
              }
              if (ab.t > 12 && ab.arrivedAt < 0) ab.t = ab.dur; // 못 가면 포기
            } else {
              const a = ab.t - ab.arrivedAt;
              if (a < 1.3) tg.rotationY = ab.angle + easeInOut(a / 1.3) * Math.PI * 2;
              else {
                d.lie = 1;
                d.happy = 0.35;
                if (sleepingRef.current) ab.t = ab.dur; // 자는 시간이면 이대로 잠
              }
            }
            break;
          }
          case 'bowl': {
            const bowl = arProps.bowl;
            if (!bowl) {
              ab.t = ab.dur;
              break;
            }
            if (ab.arrivedAt < 0) {
              d.excited = bowl.food > 0 ? 1 : 0;
              if (walkTo(ab.tx, ab.tz, (bowl.food > 0 ? 0.7 : 0.45) * c.scale, bowl.food > 0 ? 11 : 8) || ab.t > 9) {
                ab.arrivedAt = ab.t;
              }
            } else {
              const a = ab.t - ab.arrivedAt;
              faceTowards(bowl.x, bowl.z);
              if (bowl.food > 0.001) {
                d.chew = 1;
                d.happy = 0.6;
                bowl.food = Math.max(0, bowl.food - dt / 3.8);
                if (ab.t - ab.angle > 0.42) {
                  ab.angle = ab.t;
                  sound.nom();
                }
                ab.dur = ab.t + 1.2;
              } else if (ab.fromCommand || ab.cue === 5) {
                // 다 먹음 → 입맛 다시고 만족
                if (ab.cue !== 5) {
                  ab.cue = 5;
                  ab.dur = ab.t + 1.2;
                  hearts(2);
                  sound.heartPop();
                }
                d.lick = 1;
                d.happy = 1;
              } else {
                // 빈 그릇: 킁킁 → 사용자를 바라보며 낑낑 (밥 달라는 신호)
                if (a < 1.4) d.sniff = 1;
                else {
                  d.sit = 1;
                  d.lookYaw = camYaw;
                  d.lookPitch = camPitch;
                  if (ab.cue === 0) {
                    ab.cue = 1;
                    sound.whine();
                    ab.dur = ab.t + 2.2;
                  }
                }
              }
            }
            break;
          }
          case 'toHand': {
            // 손을 내밀면 그 아래로 다가와 앉아서 손을 올려다보며 킁킁
            if (!handState.present) {
              if (t - handState.updatedAt > 1.2) ab.t = ab.dur;
            }
            let hx = camera.position.x;
            let hz = camera.position.z;
            let hy = camera.position.y;
            if (handState.hasWorld) {
              hx = handState.world.x;
              hz = handState.world.z;
              hy = handState.world.y;
            }
            // 손 바로 아래에 머리가 오도록 몸은 조금 뒤에
            const dx = hx - c.x;
            const dz = hz - c.z;
            const l = Math.hypot(dx, dz) || 1;
            const stopAt = (unit < 1 ? 0.38 : 0.9) * c.scale + (handState.hasWorld ? 0 : 1.2);
            const tx = hx - (dx / l) * stopAt;
            const tz = hz - (dz / l) * stopAt;
            if (l > stopAt + 0.08 * c.scale && ab.arrivedAt < 0) {
              walkTo(tx, tz, 0.8 * c.scale, 12);
              d.excited = 1;
            } else {
              if (ab.arrivedAt < 0) ab.arrivedAt = ab.t;
              faceTowards(hx, hz);
              d.sit = 1;
              d.happy = 1;
              d.excited = 0.8;
              const h0 = headWorld(tmp.v4, 0);
              d.lookPitch = -THREE.MathUtils.clamp(Math.atan2(hy - h0.y, Math.hypot(hx - h0.x, hz - h0.z)), 0, 0.6);
              if (ab.t - ab.angle > 0.7) {
                ab.angle = ab.t;
                sound.sniff();
              }
              // 손이 계속 있으면 머무르기
              if (handState.present) ab.dur = Math.max(ab.dur, ab.t + 0.8);
            }
            break;
          }
          case 'enter': {
            // 옆에서 종종종 걸어 들어와 → 앉아서 인사
            if (ab.arrivedAt < 0) {
              const dx = ab.tx - tg.x;
              const dz = ab.tz - tg.z;
              const dist = Math.hypot(dx, dz);
              if (dist < 0.02 * c.scale) {
                ab.arrivedAt = ab.t;
              } else {
                faceTowards(ab.tx, ab.tz);
                const step = Math.min(0.62 * c.scale * dt, dist);
                tg.x += (dx / dist) * step;
                tg.z += (dz / dist) * step;
                d.run = 1;
                d.happy = 0.5;
              }
            } else {
              const a = ab.t - ab.arrivedAt;
              faceTowards(camera.position.x, camera.position.z);
              d.lookYaw = camYaw;
              d.lookPitch = camPitch;
              d.sit = a > 0.3 ? 1 : 0;
              d.happy = 1;
              d.excited = 0.7;
              if (a > 1.0 && a < 1.8) d.tilt = 1;
              if (ab.cue === 0 && a > 0.5) {
                ab.cue = 1;
                sound.voice(species, 'call');
                hearts(1);
              }
              if (a > 2.6) ab.t = ab.dur;
            }
            break;
          }
          case 'bow':
          default: {
            // 플레이 바우(강아지) / 기지개(고양이)
            d.bow = 1;
            d.excited = 1;
            d.lookYaw = camYaw * 0.8;
            if (ab.cue === 0 && ab.t > 0.35) {
              ab.cue = 1;
              if (species === 'dog') sound.voice(species, 'happy');
            }
            break;
          }
        }

        if (ab.t >= ab.dur) finishBehavior();
      }
    }

    /* ---------- 간식 상태머신 ---------- */
    const tr = s.treat;
    if (b.kind === 'feed') {
      b.t += dt;
      switch (b.phase) {
        case 'fly': {
          const ft = Math.min(b.t, TREAT_FLIGHT);
          tr.pos
            .copy(tr.start)
            .addScaledVector(tr.v0, ft)
            .add(tmp.v1.set(0, 0.5 * TREAT_GRAVITY * ft * ft, 0));
          tr.spin.x += dt * 9;
          tr.spin.y += dt * 6;
          d.lookYaw = relativeYaw(tr.pos.x, tr.pos.z);
          d.lookPitch = -0.15;
          if (b.t >= TREAT_FLIGHT) {
            tr.pos.copy(tr.land);
            tr.vel.copy(tr.v0).multiplyScalar(0.12);
            tr.vel.y = 0.9 * k;
            sound.bounce(0.55);
            b.phase = 'settle';
            b.t = 0;
          }
          break;
        }
        case 'settle': {
          tr.vel.y -= 9.8 * dt;
          tr.pos.addScaledVector(tr.vel, dt);
          if (tr.pos.y <= TREAT_REST_Y * unit) {
            tr.pos.y = TREAT_REST_Y * unit;
            tr.vel.y = Math.abs(tr.vel.y) > 0.4 ? -tr.vel.y * 0.3 : 0;
            tr.vel.x *= 0.6;
            tr.vel.z *= 0.6;
          }
          // 바닥에 눕도록 회전 정리
          tr.spin.x = damp(tr.spin.x, Math.round(tr.spin.x / Math.PI) * Math.PI, 10, dt);
          tr.spin.z = damp(tr.spin.z, 0, 10, dt);
          d.lookYaw = relativeYaw(tr.pos.x, tr.pos.z);
          d.lookPitch = 0.25;
          if (b.t > 0.35) {
            // 간식 쪽으로 폴짝!
            const dx = tr.pos.x - c.x;
            const dz = tr.pos.z - c.z;
            const dist = Math.hypot(dx, dz);
            const reach = MOUTH_REACH[species] * c.scale;
            b.fromX = c.x;
            b.fromZ = c.z;
            if (dist > reach) {
              b.toX = tr.pos.x - (dx / dist) * reach;
              b.toZ = tr.pos.z - (dz / dist) * reach;
            } else {
              b.toX = c.x;
              b.toZ = c.z;
            }
            faceTowards(tr.pos.x, tr.pos.z);
            sound.voice(species, 'happy');
            b.phase = 'hop';
            b.t = 0;
          }
          break;
        }
        case 'hop': {
          const p = Math.min(1, b.t / 0.45);
          const e = easeInOut(p);
          tg.x = THREE.MathUtils.lerp(b.fromX, b.toX, e);
          tg.z = THREE.MathUtils.lerp(b.fromZ, b.toZ, e);
          c.hop = Math.sin(Math.PI * p) * 0.24 * c.scale;
          d.lookYaw = relativeYaw(tr.pos.x, tr.pos.z) * 0.5;
          d.lookPitch = 0.1;
          if (p >= 1) {
            c.hop = 0;
            b.phase = 'chew';
            b.t = 0;
            b.nom = 0;
          }
          break;
        }
        case 'chew': {
          d.chew = 1;
          d.lookYaw = 0;
          d.lookPitch = 0;
          const nomTimes = [0.12, 0.58, 1.04];
          if (b.nom < nomTimes.length && b.t >= nomTimes[b.nom]) {
            b.nom += 1;
            sound.nom();
            tr.scale = 1 - b.nom / nomTimes.length;
            particles.current?.emit('sparkle', tmp.v1.copy(tr.pos).setY(0.08 * unit), 2);
          }
          if (b.t >= 1.45) {
            tr.active = false;
            d.chew = 0;
            d.happy = 1;
            particles.current?.emit('sparkle', headWorld(tmp.v1, 0.05), 14);
            sound.sparkle();
            callbacks.current.onActionComplete?.('feed');
            b.phase = 'happy';
            b.t = 0;
          }
          break;
        }
        case 'happy': {
          d.happy = 1;
          d.lookYaw = relativeYaw(camera.position.x, camera.position.z) * 0.6;
          if (b.t >= 1.1) {
            s.happyUntil = t + 0.3;
            finishBehavior();
          }
          break;
        }
        default:
          break;
      }
    }

    /* ---------- 놀이 상태머신 ---------- */
    const toy = s.toy;
    if (b.kind === 'play') {
      b.t += dt;
      const r = TOY_RADIUS[species] * unit;
      switch (b.phase) {
        case 'watch': {
          d.lookYaw = relativeYaw(toy.pos.x, toy.pos.z);
          d.excited = 1;
          if (b.t > 0.45) {
            b.phase = 'chase';
            b.t = 0;
          }
          break;
        }
        case 'chase': {
          b.chaseTime += dt;
          d.run = 1;
          const dx = toy.pos.x - c.x;
          const dz = toy.pos.z - c.z;
          const dist = Math.hypot(dx, dz);
          const reach = MOUTH_REACH[species] * c.scale + r;
          const toySpeed = Math.hypot(toy.vel.x, toy.vel.z);
          faceTowards(toy.pos.x, toy.pos.z);
          d.lookYaw = 0;
          if (dist > reach + 0.02) {
            const speed = Math.max(1.3 * unit, 1.75 * c.scale);
            const step = Math.min(speed * dt, dist - reach);
            const next = stepTo(tg.x, tg.z, tg.x + (dx / dist) * step, tg.z + (dz / dist) * step);
            tg.x = next.x;
            tg.z = next.z;
            // 공이 가구 밑·가장자리 너머로 가서 못 가면, 잠깐 아쉬워하다 놀이 마무리
            if (next.blocked) b.chaseTime += dt * 4;
          }
          const close = dist <= reach + 0.06;
          if (b.chaseTime > 7 && !close) {
            // 공이 닿을 수 없는 곳으로 가 버림 → 그래도 신나게 놀았으니 마무리
            b.phase = 'celebrate';
            b.t = 0;
            d.run = 0;
            sound.voice(species, 'happy');
          } else if ((close && toySpeed < 1.6 * k && toy.pos.y < r + 0.15 * unit) || b.chaseTime > 7) {
            b.phase = 'boop';
            b.t = 0;
            b.booped = false;
            d.run = 0;
          }
          break;
        }
        case 'boop': {
          d.run = 0;
          d.lookPitch = b.t < 0.22 ? 0.6 : 0;
          if (!b.booped && b.t >= 0.16) {
            // 코로 툭!
            b.booped = true;
            b.round += 1;
            const facing = target.current.rotationY;
            const sideKick = (Math.random() - 0.5) * 0.9;
            toy.vel.set(Math.sin(facing + sideKick) * 1.9 * k, 1.7 * k, Math.cos(facing + sideKick) * 1.9 * k);
            sound.boop();
            particles.current?.emit('sparkle', tmp.v1.copy(toy.pos), 6);
          }
          if (b.t >= 0.5) {
            if (b.round < 2) {
              b.phase = 'chase';
              b.t = 0;
              b.chaseTime = 0;
            } else {
              b.phase = 'celebrate';
              b.t = 0;
              sound.voice(species, 'happy');
              particles.current?.emit('heart', headWorld(tmp.v1, 0.1), 3);
            }
          }
          break;
        }
        case 'celebrate': {
          d.happy = 1;
          d.run = 0;
          d.excited = 1;
          d.lookYaw = relativeYaw(camera.position.x, camera.position.z) * 0.6;
          c.hop = b.t < 1 ? Math.abs(Math.sin((Math.PI * b.t) / 0.5)) * 0.16 * c.scale : 0;
          if (b.t >= 1.5) {
            c.hop = 0;
            toy.fading = true;
            callbacks.current.onActionComplete?.('play');
            s.happyUntil = t + 0.4;
            finishBehavior();
          }
          break;
        }
        default:
          break;
      }
    }

    /* ---------- 장난감 물리 (통통 튀고 굴러가기) ---------- */
    if (toy.active) {
      const r = TOY_RADIUS[species] * unit;
      toy.vel.y += TOY_GRAVITY * dt;
      toy.pos.addScaledVector(toy.vel, dt);

      const onGround = toy.pos.y <= r + 0.0005;
      if (toy.pos.y < r) {
        toy.pos.y = r;
        if (toy.vel.y < -0.55 * k) {
          sound.bounce(Math.min(1, -toy.vel.y / (4.5 * k)));
          toy.vel.y = -toy.vel.y * TOY_RESTITUTION;
        } else {
          toy.vel.y = 0;
        }
      }
      if (onGround) {
        const friction = Math.exp(-1.25 * dt);
        toy.vel.x *= friction;
        toy.vel.z *= friction;
      }

      // 화면 가장자리에 보이지 않는 벽: 화면 밖으로 나가려 하면 튕겨 돌아옴
      tmp.ndc.copy(toy.pos).project(camera);
      tmp.right.set(1, 0, 0).applyQuaternion(camera.quaternion).setY(0).normalize();
      tmp.forward.set(0, 0, -1).applyQuaternion(camera.quaternion).setY(0).normalize();
      const vr = toy.vel.x * tmp.right.x + toy.vel.z * tmp.right.z;
      if ((tmp.ndc.x > 0.8 && vr > 0) || (tmp.ndc.x < -0.8 && vr < 0)) {
        toy.vel.x -= 1.6 * vr * tmp.right.x;
        toy.vel.z -= 1.6 * vr * tmp.right.z;
      }
      const vf = toy.vel.x * tmp.forward.x + toy.vel.z * tmp.forward.z;
      if ((tmp.ndc.y < -0.34 && vf < 0) || (tmp.ndc.y > 0.14 && vf > 0)) {
        toy.vel.x -= 1.6 * vf * tmp.forward.x;
        toy.vel.z -= 1.6 * vf * tmp.forward.z;
      }

      // 실제 공간: 가구·벽·책상 가장자리에 닿으면 튕겨 나옴 (바닥 위에서만 굴러다님)
      const surf = navMap();
      if (surf && !surf.isWalkable(toy.pos.x, toy.pos.z, r)) {
        const px = toy.pos.x - toy.vel.x * dt;
        const pz = toy.pos.z - toy.vel.z * dt;
        if (surf.isWalkable(px, toy.pos.z, r)) {
          toy.pos.x = px;
          toy.vel.x *= -0.55;
        } else if (surf.isWalkable(toy.pos.x, pz, r)) {
          toy.pos.z = pz;
          toy.vel.z *= -0.55;
        } else {
          toy.pos.x = px;
          toy.pos.z = pz;
          toy.vel.x *= -0.55;
          toy.vel.z *= -0.55;
        }
      }

      // 이동 영역 바깥으로 나가면 벽에 튕기듯 반사
      const len = Math.hypot(toy.pos.x, toy.pos.z);
      if (len > TOY_BOUNDS * unit) {
        const nx = toy.pos.x / len;
        const nz = toy.pos.z / len;
        const vn = toy.vel.x * nx + toy.vel.z * nz;
        if (vn > 0) {
          toy.vel.x -= 1.6 * vn * nx;
          toy.vel.z -= 1.6 * vn * nz;
        }
      }

      // 굴러가는 회전: 회전축 = 위쪽 × 진행 방향
      const speed = Math.hypot(toy.vel.x, toy.vel.z);
      if (speed > 1e-4) {
        tmp.axis.set(toy.vel.z, 0, -toy.vel.x).normalize();
        tmp.q.setFromAxisAngle(tmp.axis, (speed * dt) / r);
        toy.quat.premultiply(tmp.q);
      }

      if (toy.fading) {
        toy.scale = damp(toy.scale, 0, 6, dt);
        if (toy.scale < 0.02) {
          toy.active = false;
          toy.fading = false;
        }
      }
    }

    const toyMesh = toyRef.current;
    if (toyMesh) {
      toyMesh.visible = toy.active;
      if (toy.active) {
        toyMesh.position.copy(toy.pos);
        toyMesh.quaternion.copy(toy.quat);
        toyMesh.scale.setScalar(Math.max(0.0001, toy.scale * unit));
      }
    }

    const treatMesh = treatRef.current;
    if (treatMesh) {
      treatMesh.visible = tr.active;
      if (tr.active) {
        treatMesh.position.copy(tr.pos);
        treatMesh.rotation.copy(tr.spin);
        // 한 입 먹을 때마다 작아지다가 다 먹으면 사라짐
        treatMesh.scale.setScalar(tr.scale > 0 ? (0.3 + 0.7 * tr.scale) * unit : 0.0001);
      }
    }

    /* ---------- 실제 공간에 처음 나타날 때: 옆에서 종종종 걸어 들어오기 ---------- */
    if (s.prevHidden && !hiddenRef.current && unit < 1 && s.behavior.kind === 'idle' && !sleepingRef.current) {
      startAct('enter');
    }
    s.prevHidden = hiddenRef.current;

    const cur = s.behavior;
    const calm =
      !busyRef.current &&
      !sleepingRef.current &&
      !liftedRef.current &&
      !hiddenRef.current &&
      (cur.kind === 'idle' || (cur.kind === 'auto' && INTERRUPTIBLE.has(cur.act)));

    /* ---------- 가까이 들여다보면 애교 (실제 공간) ---------- */
    if (unit < 1 && calm && t > s.aegyoNext) {
      const hw = headWorld(tmp.v5, 0);
      const horiz = Math.hypot(camera.position.x - hw.x, camera.position.z - hw.z);
      tmp.ndc.copy(hw).project(camera);
      if (horiz < 0.62 && Math.abs(tmp.ndc.x) < 0.45 && Math.abs(tmp.ndc.y) < 0.55) {
        s.lookCloseFor += dt;
        if (s.lookCloseFor > 1.0) {
          s.lookCloseFor = 0;
          s.aegyoNext = t + 22;
          if (cur.kind === 'auto') finishBehavior();
          startAct('aegyo');
        }
      } else {
        s.lookCloseFor = 0;
      }
    }

    /* ---------- 손: 쓰다듬기 · 손 내밀면 다가오기 ---------- */
    d.lean = s.behavior.kind === 'auto' ? d.lean : 0;
    if (handState.present && !hiddenRef.current && !liftedRef.current) {
      const hw = headWorld(tmp.v5, 0);
      let near = false;
      let side = 0;
      if (unit < 1 && handState.hasWorld) {
        const back = tmp.v4.set(c.x, c.floorY + 0.62 * c.scale, c.z);
        const thr = 0.12 * THREE.MathUtils.clamp(c.scale / 0.22, 0.7, 1.4);
        near = handState.world.distanceTo(hw) < thr + 0.04 || handState.world.distanceTo(back) < thr + 0.05;
        side = THREE.MathUtils.clamp(relativeYaw(handState.world.x, handState.world.z), -1, 1);
      } else {
        tmp.ndc.copy(hw).project(camera);
        const hx = tmp.ndc.x;
        const hy = tmp.ndc.y;
        const backN = tmp.v4.set(c.x, 0.6 * c.scale, c.z).project(camera);
        near =
          Math.hypot(handState.ndc.x - hx, handState.ndc.y - hy) < 0.22 ||
          Math.hypot(handState.ndc.x - backN.x, handState.ndc.y - backN.y) < 0.25;
        side = THREE.MathUtils.clamp((handState.ndc.x - hx) * 3, -1, 1);
      }
      if (near && handState.screenSpeed > 0.35) {
        // 화면 밖 내 손으로 쓰다듬기 — 터치로 쓰다듬은 것과 똑같이 반응
        if (t - s.handStrokeAt > 0.3) {
          const first = t - s.handStrokeLast > 1.2;
          s.handStrokeAt = t;
          handlers.current.onStroke?.(first);
        }
        s.handStrokeLast = t;
        d.lean = side;
      } else if (!near && handState.open && handState.steadyFor > 0.6 && t > s.handNext && calm) {
        s.handNext = t + 5;
        if (s.behavior.kind === 'auto') finishBehavior();
        startAct('toHand');
      }
    }

    if (debugPose.current) {
      EXTRA_POSE_KEYS.forEach((k) => {
        d[k] = 0;
      });
      d.lie = 0;
      d.bow = 0;
      d.sleep = 0;
      Object.assign(d, debugPose.current);
    }

    /* ---------- 펫 변환 적용 (목표값을 부드럽게 따라감) ---------- */
    c.x = damp(c.x, tg.x, 14, dt);
    c.z = damp(c.z, tg.z, 14, dt);
    c.scale = damp(c.scale, tg.scale, 12, dt);
    c.rotationY = damp(c.rotationY, tg.rotationY, b.kind === 'play' ? 9 : 12, dt);
    c.lift = damp(c.lift, liftedRef.current ? 1 : 0, 10, dt);

    // 실제 이동·회전 속도 → 걸음 주기 (발이 미끄러지지 않게)
    {
      const inv = 1 / Math.max(dt, 1e-3);
      const spd = (Math.hypot(c.x - s.prevX, c.z - s.prevZ) * inv) / Math.max(c.scale, 1e-3);
      const trn = wrapAngle(c.rotationY - s.prevRot) * inv;
      s.prevX = c.x;
      s.prevZ = c.z;
      s.prevRot = c.rotationY;
      d.speed = liftedRef.current ? 0 : Math.min(spd, 4);
      d.turn = liftedRef.current ? 0 : THREE.MathUtils.clamp(trn, -8, 8);
    }

    // 방석 위에 올라가면 방석 높이만큼 (푹신하게 조금 파묻힘)
    {
      const bed = unit < 1 ? arProps.bed : null;
      const onBed = bed ? Math.hypot(c.x - bed.x, c.z - bed.z) < arProps.unit * 0.55 : false;
      c.floorY = damp(c.floorY, onBed ? arProps.unit * 0.11 : 0, 6, dt);
    }

    const pet = petRef.current;
    if (pet) {
      pet.position.set(c.x, c.lift * LIFT_HEIGHT * c.scale + c.hop + c.floorY, c.z);
      pet.rotation.y = c.rotationY;
      pet.scale.setScalar(c.scale);
    }

    // 그림자 드리우기: 모델(특히 GLB·몸 메시)이 늦게 붙어도 반영되도록 가끔 훑어봄
    shadowScan.current -= 1;
    if (shadowScan.current <= 0) {
      shadowScan.current = 45;
      const mark = (o: THREE.Object3D) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        // 털 셸(카메라 전용 레이어)·투명한 눈 표면은 제외
        if (m.layers.mask & (1 << 3) && !(m.layers.mask & 1)) return;
        const mat = m.material as THREE.Material;
        if (mat && (mat as THREE.Material).transparent) return;
        m.castShadow = true;
      };
      pet?.traverse(mark);
      treatRef.current?.traverse(mark);
      toyRef.current?.traverse(mark);
    }
  });

  return (
    <>
      <group ref={petRef} visible={!hidden}>
        <PetModel species={species} glbUrl={profile.glbUrl} lifted={lifted} driver={driver} />
      </group>
      <Treat3D ref={treatRef} species={species} />
      <Toy3D ref={toyRef} species={species} />
      <Particles ref={particles} unit={unit} />
    </>
  );
}
