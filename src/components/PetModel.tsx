import { Suspense, useEffect, useMemo, useRef, type MutableRefObject } from 'react';
import { useFrame } from '@react-three/fiber';
import { useAnimations, useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { PetAnimDriver, PetAnimDriverRef, PetModelProps } from '../types/pet';
import { createAnimDriver } from '../types/pet';
import { SafeBoundary } from './SafeBoundary';

/* =====================================================================
 * 공용 지오메트리 (모듈 단위 1회 생성 → 모든 메시가 공유, 메모리 절약)
 * ===================================================================== */
const SPHERE = new THREE.SphereGeometry(1, 48, 32);
const SPHERE_LOW = new THREE.SphereGeometry(1, 20, 14);
const EAR_CONE = new THREE.ConeGeometry(1, 1, 24, 1);
const WHISKER = new THREE.CylinderGeometry(0.0035, 0.002, 0.2, 5, 1);
const SMILE_ARC = new THREE.TorusGeometry(0.026, 0.0065, 8, 20, Math.PI);
/** 반달 눈(∩) / 잠든 눈(∪) 공용 호 — 단위 크기, 눈 반지름으로 스케일 */
const EYE_ARC = new THREE.TorusGeometry(0.82, 0.19, 10, 28, Math.PI);

/* =====================================================================
 * 팔레트
 * ===================================================================== */
interface PetPalette {
  fur: string;
  furDark: string;
  cream: string;
  innerEar: string;
  nose: string;
  blush: string;
  tongue: string;
  line: string;
}

const DOG_PALETTE: PetPalette = {
  fur: '#E9974C', // 시바 황구색
  furDark: '#C9772F',
  cream: '#FFF3E2',
  innerEar: '#FFD7C0',
  nose: '#1B1416',
  blush: '#FF8FA3',
  tongue: '#FF7186',
  line: '#3A2A26',
};

const CAT_PALETTE: PetPalette = {
  fur: '#F6A54E', // 치즈 태비
  furDark: '#D9782C',
  cream: '#FFF6EA',
  innerEar: '#FFB3C1',
  nose: '#FF8FA3',
  blush: '#FF8FA3',
  tongue: '#FF7186',
  line: '#3A2A26',
};

type PetMaterials = ReturnType<typeof createMaterials>;

function createMaterials(p: PetPalette) {
  return {
    fur: new THREE.MeshStandardMaterial({ color: p.fur, roughness: 0.66, metalness: 0 }),
    furDark: new THREE.MeshStandardMaterial({ color: p.furDark, roughness: 0.7, metalness: 0 }),
    cream: new THREE.MeshStandardMaterial({ color: p.cream, roughness: 0.72, metalness: 0 }),
    innerEar: new THREE.MeshStandardMaterial({ color: p.innerEar, roughness: 0.8, metalness: 0 }),
    // 윤기 나는 눈: 낮은 roughness + 약간의 metalness → 환경맵 반사가 또렷하게 맺힘
    eye: new THREE.MeshStandardMaterial({ color: '#120D10', roughness: 0.06, metalness: 0.25 }),
    highlight: new THREE.MeshBasicMaterial({ color: '#FFFFFF', toneMapped: false }),
    nose: new THREE.MeshStandardMaterial({ color: p.nose, roughness: 0.22, metalness: 0.05 }),
    blush: new THREE.MeshStandardMaterial({
      color: p.blush,
      roughness: 0.9,
      metalness: 0,
      transparent: true,
      opacity: 0.6,
      depthWrite: false,
    }),
    tongue: new THREE.MeshStandardMaterial({ color: p.tongue, roughness: 0.35, metalness: 0 }),
    line: new THREE.MeshStandardMaterial({ color: p.line, roughness: 0.6, metalness: 0 }),
    whisker: new THREE.MeshStandardMaterial({
      color: '#FFFDF8',
      roughness: 0.5,
      metalness: 0,
      transparent: true,
      opacity: 0.9,
    }),
  };
}

function usePetMaterials(palette: PetPalette): PetMaterials {
  const mats = useMemo(() => createMaterials(palette), [palette]);
  useEffect(
    () => () => {
      Object.values(mats).forEach((m) => m.dispose());
    },
    [mats],
  );
  return mats;
}

/* =====================================================================
 * 애니메이션 리그 타입
 * ===================================================================== */
type GroupArrayRef = MutableRefObject<(THREE.Group | null)[]>;

interface EyeRig {
  blink: THREE.Group | null;
  happy: THREE.Mesh | null;
  sleep: THREE.Mesh | null;
}

interface TailSpec {
  count: number;
  segLen: number;
  radius: number;
  /** 0 ~ 1, 끝으로 갈수록 가늘어지는 비율 */
  taper: number;
  baseRot: [number, number, number];
  /** 마디마다 앞으로 말리는 각도 (라디안) */
  curl: number;
  /** 잘 때 꼬리 밑동 각도 (몸에 붙이기) */
  sleepBaseX: number;
  materialFor: (index: number, count: number) => THREE.Material;
}

interface EarSpec {
  position: [number, number, number];
  rotation: [number, number, number];
}

type TailMode = 'wag' | 'sway';

interface RigRefs {
  body: MutableRefObject<THREE.Group | null>;
  head: MutableRefObject<THREE.Group | null>;
  eyes: MutableRefObject<EyeRig[]>;
  ears: GroupArrayRef;
  tail: GroupArrayRef;
  legs: GroupArrayRef;
}

function useRigRefs(): RigRefs {
  return {
    body: useRef<THREE.Group | null>(null),
    head: useRef<THREE.Group | null>(null),
    eyes: useRef<EyeRig[]>([
      { blink: null, happy: null, sleep: null },
      { blink: null, happy: null, sleep: null },
    ]),
    ears: useRef<(THREE.Group | null)[]>([]),
    tail: useRef<(THREE.Group | null)[]>([]),
    legs: useRef<(THREE.Group | null)[]>([]),
  };
}

interface RigOptions {
  ears: EarSpec[];
  tail: TailSpec;
  tailMode: TailMode;
  headBase: [number, number];
  bodyBaseY: number;
  legHips: [number, number, number][];
  /** 잘 때 몸이 내려앉는 높이 */
  sleepDrop: number;
  lifted: boolean;
  breathSpeed: number;
  driver?: PetAnimDriverRef;
}

/**
 * 숨쉬기 · 눈 깜빡임 · 귀 · 꼬리 · 고개 + (2단계) 수면/기쁨/달리기/냠냠/시선
 * 을 useFrame 하나에서 모두 처리합니다. (리렌더링 0회)
 */
function usePetAnimation(refs: RigRefs, opts: RigOptions) {
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const fallbackDriver = useRef<PetAnimDriver>(createAnimDriver());

  const state = useRef({
    phase: Math.random() * 10,
    lift: 0,
    sleep: 0,
    happy: 0,
    run: 0,
    chew: 0,
    yaw: 0,
    pitch: 0,
    excited: 0,
    lie: 0,
    bow: 0,
    gaitPhase: 0,
    blinkNext: 1.2 + Math.random() * 2,
    blinkStart: -1,
    blinkDouble: false,
    twitchNext: 2 + Math.random() * 3,
    twitchStart: -1,
    twitchEar: 0,
  });

  useFrame(({ clock }, delta) => {
    const o = optsRef.current;
    const d = (o.driver ?? fallbackDriver).current;
    const s = state.current;
    const t = clock.elapsedTime + s.phase;
    const clockT = clock.elapsedTime;
    const dt = Math.min(delta, 0.1);
    const damp = THREE.MathUtils.damp;

    /* ---------- 드라이버 목표값을 부드럽게 따라가기 ---------- */
    s.lift = damp(s.lift, o.lifted ? 1 : 0, 8, dt);
    s.sleep = damp(s.sleep, d.sleep, 2.6, dt);
    s.happy = damp(s.happy, d.happy, 9, dt);
    s.run = damp(s.run, d.run, 10, dt);
    s.chew = damp(s.chew, d.chew, 9, dt);
    s.yaw = damp(s.yaw, THREE.MathUtils.clamp(d.lookYaw, -0.9, 0.9), 7, dt);
    s.pitch = damp(s.pitch, THREE.MathUtils.clamp(d.lookPitch, -0.5, 0.8), 14, dt);
    s.excited = damp(s.excited, d.excited, 5, dt);
    s.lie = damp(s.lie, d.lie, 3.2, dt);
    s.bow = damp(s.bow, d.bow, 7, dt);

    // 걷기/뛰기 다리 주기: 속도(rad/s)를 누적해 부드럽게 전환
    const gaitSpeed = d.gait || 18;
    s.gaitPhase += dt * gaitSpeed;
    const gaitAmp = THREE.MathUtils.clamp(gaitSpeed / 18, 0.5, 1);

    const sleep = s.sleep;
    const awake = 1 - sleep;
    /** 엎드린 정도 (잠 또는 눈 뜨고 쉬기) */
    const rest = Math.max(sleep, s.lie);

    /* ---------- 숨쉬기 (잘 때는 느리고 깊게) ---------- */
    const breath = Math.sin(t * o.breathSpeed * (1 - 0.45 * sleep));
    const breathAmp = 1 + sleep * 0.7;
    const runBob = Math.abs(Math.sin(s.gaitPhase)) * 0.035 * s.run * gaitAmp;
    const happyBob = Math.abs(Math.sin(t * 9)) * 0.03 * s.happy * awake;

    const body = refs.body.current;
    if (body) {
      body.scale.set(1 + breath * 0.022 * breathAmp, 1 + breath * 0.032 * breathAmp, 1 + breath * 0.012);
      body.position.y = o.bodyBaseY - o.sleepDrop * rest - 0.05 * s.bow + runBob + happyBob;
      // 플레이 바우: 앞쪽을 낮추고 엉덩이를 들어 올림
      body.rotation.x = 0.3 * s.bow;
    }

    /* ---------- 고개 ---------- */
    const head = refs.head.current;
    if (head) {
      const [baseY, baseZ] = o.headBase;
      head.position.y =
        baseY +
        breath * 0.007 * breathAmp +
        s.lift * 0.02 -
        rest * (o.sleepDrop + 0.14) -
        s.bow * 0.17 -
        s.chew * 0.06 +
        runBob +
        happyBob * 1.2;
      head.position.z = baseZ + rest * 0.05 + s.bow * 0.05 + s.chew * 0.04 + Math.max(0, s.pitch) * 0.05;

      const idleSway = (1 - s.chew) * awake;
      head.rotation.z =
        Math.sin(t * 0.7) * 0.07 * idleSway + Math.sin(t * 4.5) * 0.13 * s.happy * awake + sleep * 0.24 + s.lie * 0.08;
      head.rotation.x =
        Math.sin(t * 0.9 + 1.3) * 0.035 * idleSway -
        s.lift * 0.12 +
        s.pitch +
        s.chew * (0.42 + Math.sin(t * 15) * 0.09) +
        sleep * 0.22 +
        s.lie * 0.08 -
        s.bow * 0.3 -
        s.run * 0.08;
      head.rotation.y = s.yaw * awake + Math.sin(t * 0.45) * 0.12 * idleSway + sleep * 0.2;
    }

    /* ---------- 눈: 깜빡임 + 반달 눈(기쁨) + 감은 눈(수면) ---------- */
    let blinkOpen = 1;
    if (s.blinkStart < 0 && clockT >= s.blinkNext) s.blinkStart = clockT;
    if (s.blinkStart >= 0) {
      const p = (clockT - s.blinkStart) / 0.15;
      if (p >= 1) {
        s.blinkStart = -1;
        if (!s.blinkDouble && Math.random() < 0.3) {
          s.blinkDouble = true;
          s.blinkNext = clockT + 0.12;
        } else {
          s.blinkDouble = false;
          s.blinkNext = clockT + 2.2 + Math.random() * 3.3;
        }
      } else {
        blinkOpen = 1 - Math.sin(p * Math.PI) * 0.94;
      }
    }
    const happyEyes = s.happy * awake;
    const closed = Math.max(sleep, happyEyes);
    const open = Math.max(0.001, blinkOpen * (1 - closed));
    for (const eye of refs.eyes.current) {
      if (eye.blink) {
        eye.blink.scale.y = open;
        eye.blink.visible = open > 0.06;
      }
      if (eye.happy) {
        const v = Math.max(0.001, happyEyes * (1 - sleep));
        eye.happy.scale.setScalar(v);
        eye.happy.visible = v > 0.03;
      }
      if (eye.sleep) {
        const v = Math.max(0.001, sleep);
        eye.sleep.scale.setScalar(v);
        eye.sleep.visible = v > 0.03;
      }
    }

    /* ---------- 귀: 상시 미세 움직임 + 가끔 쫑긋 / 잘 때·달릴 때 젖힘 ---------- */
    if (s.twitchStart < 0 && clockT >= s.twitchNext) {
      s.twitchStart = clockT;
      s.twitchEar = Math.random() < 0.5 ? 0 : 1;
    }
    let twitch = 0;
    if (s.twitchStart >= 0) {
      const p = (clockT - s.twitchStart) / 0.38;
      if (p >= 1) {
        s.twitchStart = -1;
        s.twitchNext = clockT + 2.5 + Math.random() * 4;
      } else {
        twitch = Math.sin(p * Math.PI) * (1 - p * 0.3);
      }
    }
    refs.ears.current.forEach((ear, i) => {
      if (!ear) return;
      const spec = o.ears[i];
      if (!spec) return;
      const side = i === 0 ? 1 : -1;
      const flick = i === s.twitchEar ? twitch * awake : 0;
      ear.rotation.x =
        spec.rotation[0] +
        Math.sin(t * 1.1 + i) * 0.035 * awake -
        flick * 0.45 +
        s.lift * 0.25 -
        sleep * 0.35 -
        s.lie * 0.12 -
        s.run * 0.3;
      ear.rotation.y = spec.rotation[1];
      ear.rotation.z =
        spec.rotation[2] + side * (Math.sin(t * 1.6 + i * 1.3) * 0.045 * awake + flick * 0.28 + sleep * 0.12);
    });

    /* ---------- 꼬리 ---------- */
    const tailSpec = o.tail;
    const segs = refs.tail.current;
    const baseX = THREE.MathUtils.lerp(tailSpec.baseRot[0], tailSpec.sleepBaseX, rest * (1 - s.excited * 0.6));
    if (o.tailMode === 'wag') {
      // 강아지: 빠르고 신나는 좌우 흔들기 (신날수록, 들어 올리면 더 빠르게)
      const speed = 10 + s.lift * 6 + s.excited * 6;
      const amp = (0.38 + Math.sin(t * 0.5) * 0.12 + s.lift * 0.15 + s.excited * 0.2) * (1 - sleep * 0.92);
      segs.forEach((seg, i) => {
        if (!seg) return;
        if (i === 0) {
          seg.rotation.x = baseX;
          seg.rotation.z = Math.sin(t * speed) * amp;
        } else {
          seg.rotation.x = tailSpec.curl;
          seg.rotation.z = Math.sin(t * speed - i * 0.7) * 0.1 * (1 - sleep);
        }
      });
    } else {
      // 고양이: 느릿하게 S자로 살랑 (신나면 꼬리 끝을 바르르)
      const calm = 1 - sleep * 0.8;
      segs.forEach((seg, i) => {
        if (!seg) return;
        if (i === 0) {
          seg.rotation.x = baseX + Math.sin(t * 0.8) * 0.08 * calm;
          seg.rotation.z = Math.sin(t * 1.5) * 0.28 * calm;
        } else {
          const quiver = Math.sin(t * 22 - i) * 0.05 * s.excited * (i / segs.length);
          seg.rotation.x = tailSpec.curl * (1 + sleep * 0.6) + Math.sin(t * 1.1 - i * 0.45) * 0.06 * calm;
          seg.rotation.z = Math.sin(t * 1.5 - i * 0.55) * 0.13 * calm + quiver;
        }
      });
    }

    /* ---------- 다리: 웅크리기 / 달리기 / 들어 올렸을 때 버둥 ---------- */
    refs.legs.current.forEach((leg, i) => {
      if (!leg) return;
      const hip = o.legHips[i];
      if (!hip) return;
      const isFront = hip[2] > 0;
      const fold = (isFront ? -1.32 : 1.32) * rest;
      // 플레이 바우: 앞다리를 앞으로 쭉
      const bowFold = isFront ? -1.15 * s.bow : 0;
      // 대각선 다리끼리 같은 위상 (앞왼-뒤오, 앞오-뒤왼)
      const runPhase = i === 0 || i === 3 ? 0 : Math.PI;
      const run = Math.sin(s.gaitPhase + runPhase) * 0.75 * gaitAmp * s.run;
      const paddle = Math.sin(t * 16 + (i % 2 === 0 ? 0 : Math.PI) + i * 0.4) * 0.45 * s.lift;
      leg.rotation.x = fold + bowFold + run + paddle;
      leg.position.y = hip[1] - o.sleepDrop * rest - (isFront ? 0.1 * s.bow : 0) + runBob;
    });
  });
}

/* =====================================================================
 * 부품 컴포넌트
 * ===================================================================== */
function Eye({
  position,
  radius,
  side,
  mats,
  rig,
}: {
  position: [number, number, number];
  radius: number;
  side: 1 | -1;
  mats: PetMaterials;
  rig: EyeRig;
}) {
  return (
    <group position={position} rotation={[0, side * 0.26, 0]}>
      {/* 뜬 눈 (깜빡임 스케일 대상) */}
      <group
        ref={(el) => {
          rig.blink = el;
        }}
      >
        <mesh geometry={SPHERE} material={mats.eye} scale={[radius, radius * 1.14, radius * 0.62]} />
        <mesh
          geometry={SPHERE_LOW}
          material={mats.highlight}
          position={[radius * 0.34 - side * radius * 0.08, radius * 0.4, radius * 0.5]}
          scale={radius * 0.3}
        />
        <mesh
          geometry={SPHERE_LOW}
          material={mats.highlight}
          position={[-radius * 0.3, -radius * 0.34, radius * 0.5]}
          scale={radius * 0.14}
        />
      </group>
      {/* 반달 눈 ∩ (기쁠 때) */}
      <group position={[0, -radius * 0.32, radius * 0.4]} scale={radius}>
        <mesh
          ref={(el) => {
            rig.happy = el;
          }}
          geometry={EYE_ARC}
          material={mats.eye}
          visible={false}
        />
      </group>
      {/* 감은 눈 ∪ (잘 때) */}
      <group position={[0, radius * 0.25, radius * 0.4]} rotation={[0, 0, Math.PI]} scale={radius}>
        <mesh
          ref={(el) => {
            rig.sleep = el;
          }}
          geometry={EYE_ARC}
          material={mats.eye}
          visible={false}
        />
      </group>
    </group>
  );
}

function Ear({
  spec,
  size,
  mats,
  register,
}: {
  spec: EarSpec;
  size: { radius: number; height: number; depth: number };
  mats: PetMaterials;
  register: (el: THREE.Group | null) => void;
}) {
  return (
    <group position={spec.position} rotation={spec.rotation} ref={register}>
      {/* 귀 바깥: 피벗을 밑동에 두기 위해 메시를 높이의 절반만큼 올림 */}
      <mesh
        geometry={EAR_CONE}
        material={mats.fur}
        position={[0, size.height / 2, 0]}
        scale={[size.radius, size.height, size.radius * size.depth]}
      />
      {/* 귀 안쪽 */}
      <mesh
        geometry={EAR_CONE}
        material={mats.innerEar}
        position={[0, size.height * 0.4, size.radius * size.depth * 0.42]}
        scale={[size.radius * 0.62, size.height * 0.7, size.radius * size.depth * 0.5]}
      />
    </group>
  );
}

function TailSegment({ index, spec, refs }: { index: number; spec: TailSpec; refs: GroupArrayRef }) {
  if (index >= spec.count) return null;
  const k = spec.count > 1 ? index / (spec.count - 1) : 0;
  const radius = spec.radius * (1 - spec.taper * k);
  return (
    <group
      ref={(el) => {
        refs.current[index] = el;
      }}
      position={index === 0 ? [0, 0, 0] : [0, spec.segLen, 0]}
      rotation={index === 0 ? spec.baseRot : [spec.curl, 0, 0]}
    >
      <mesh material={spec.materialFor(index, spec.count)} position={[0, spec.segLen / 2, 0]}>
        <capsuleGeometry args={[radius, spec.segLen, 6, 16]} />
      </mesh>
      <TailSegment index={index + 1} spec={spec} refs={refs} />
    </group>
  );
}

function Leg({
  hip,
  radius,
  length,
  pawRadius,
  mats,
  register,
}: {
  hip: [number, number, number];
  radius: number;
  length: number;
  pawRadius: number;
  mats: PetMaterials;
  register: (el: THREE.Group | null) => void;
}) {
  const hipY = hip[1];
  return (
    <group position={hip} ref={register}>
      <mesh material={mats.fur} position={[0, -(hipY - pawRadius * 0.7) / 2 - 0.01, 0]}>
        <capsuleGeometry args={[radius, length, 6, 16]} />
      </mesh>
      {/* 하얀 양말 발 */}
      <mesh
        geometry={SPHERE}
        material={mats.cream}
        position={[0, -hipY + pawRadius * 0.62, 0.018]}
        scale={[pawRadius, pawRadius * 0.68, pawRadius * 1.2]}
      />
    </group>
  );
}

function Blush({ position, mats, size = 0.05 }: { position: [number, number, number]; mats: PetMaterials; size?: number }) {
  return (
    <mesh
      geometry={SPHERE_LOW}
      material={mats.blush}
      position={position}
      scale={[size, size * 0.62, size * 0.38]}
      renderOrder={2}
    />
  );
}

/* =====================================================================
 * 프로시저럴 강아지 (시바 / 코기 스타일)
 * ===================================================================== */
const DOG_EARS: EarSpec[] = [
  { position: [-0.19, 0.215, -0.03], rotation: [-0.1, 0, 0.36] },
  { position: [0.19, 0.215, -0.03], rotation: [-0.1, 0, -0.36] },
];
const DOG_HEAD: [number, number] = [0.9, 0.33];
const DOG_BODY_Y = 0.43;
const DOG_LEGS: [number, number, number][] = [
  [-0.18, 0.3, 0.26],
  [0.18, 0.3, 0.26],
  [-0.18, 0.3, -0.26],
  [0.18, 0.3, -0.26],
];

function ProceduralDog({ lifted, driver }: { lifted: boolean; driver?: PetAnimDriverRef }) {
  const mats = usePetMaterials(DOG_PALETTE);
  const refs = useRigRefs();

  const tail: TailSpec = useMemo(
    () => ({
      count: 6,
      segLen: 0.06,
      radius: 0.06,
      taper: 0.25,
      baseRot: [-0.45, 0, 0],
      curl: 0.5,
      sleepBaseX: -1.75,
      materialFor: (i, count) => (i >= count - 2 ? mats.cream : mats.fur),
    }),
    [mats],
  );

  usePetAnimation(refs, {
    ears: DOG_EARS,
    tail,
    tailMode: 'wag',
    headBase: DOG_HEAD,
    bodyBaseY: DOG_BODY_Y,
    legHips: DOG_LEGS,
    sleepDrop: 0.17,
    lifted,
    breathSpeed: 2.6,
    driver,
  });

  return (
    <group>
      {/* ---------- 다리 ---------- */}
      {DOG_LEGS.map((hip, i) => (
        <Leg
          key={i}
          hip={hip}
          radius={0.078}
          length={0.15}
          pawRadius={0.085}
          mats={mats}
          register={(el) => {
            refs.legs.current[i] = el;
          }}
        />
      ))}

      {/* ---------- 몸통 (숨쉬기 그룹) ---------- */}
      <group ref={refs.body} position={[0, DOG_BODY_Y, 0]}>
        <mesh geometry={SPHERE} material={mats.fur} scale={[0.36, 0.32, 0.5]} />
        {/* 배 (몸통보다 살짝 바깥으로 나오게 해 경계면 깜빡임 방지) */}
        <mesh geometry={SPHERE} material={mats.cream} position={[0, -0.1, 0.04]} scale={[0.3, 0.25, 0.42]} />
        {/* 하얀 가슴털 */}
        <mesh geometry={SPHERE} material={mats.cream} position={[0, -0.02, 0.315]} scale={[0.26, 0.29, 0.215]} />
        {/* 엉덩이 볼륨 */}
        <mesh geometry={SPHERE} material={mats.fur} position={[0, 0.02, -0.3]} scale={[0.33, 0.28, 0.24]} />
        {/* ---------- 꼬리 (돌돌 말린 시바 꼬리) — 몸통과 함께 내려앉도록 자식으로 ---------- */}
        <group position={[0, 0.19, -0.4]}>
          <TailSegment index={0} spec={tail} refs={refs.tail} />
        </group>
      </group>

      {/* ---------- 머리 ---------- */}
      <group ref={refs.head} position={[0, DOG_HEAD[0], DOG_HEAD[1]]}>
        <mesh geometry={SPHERE} material={mats.fur} scale={[0.357, 0.323, 0.323]} />
        {/* 볼살 (통통한 얼굴 실루엣) */}
        <mesh geometry={SPHERE} material={mats.fur} position={[-0.16, -0.07, 0.06]} scale={[0.19, 0.17, 0.2]} />
        <mesh geometry={SPHERE} material={mats.fur} position={[0.16, -0.07, 0.06]} scale={[0.19, 0.17, 0.2]} />
        {/* 크림색 얼굴 아래쪽 */}
        <mesh geometry={SPHERE} material={mats.cream} position={[0, -0.095, 0.12]} scale={[0.26, 0.19, 0.23]} />
        {/* 주둥이 */}
        <mesh geometry={SPHERE} material={mats.cream} position={[0, -0.085, 0.29]} scale={[0.14, 0.1, 0.1]} />
        {/* 코 */}
        <mesh geometry={SPHERE} material={mats.nose} position={[0, -0.04, 0.385]} scale={[0.056, 0.04, 0.036]} />
        <mesh
          geometry={SPHERE_LOW}
          material={mats.highlight}
          position={[0.016, -0.026, 0.416]}
          scale={[0.012, 0.007, 0.004]}
        />
        {/* ω 입 */}
        <mesh geometry={SMILE_ARC} material={mats.line} position={[-0.026, -0.112, 0.379]} rotation={[0.15, 0, Math.PI]} />
        <mesh geometry={SMILE_ARC} material={mats.line} position={[0.026, -0.112, 0.379]} rotation={[0.15, 0, Math.PI]} />
        {/* 빼꼼 혀 */}
        <mesh geometry={SPHERE_LOW} material={mats.tongue} position={[0, -0.148, 0.355]} scale={[0.034, 0.026, 0.022]} />
        {/* 눈 */}
        <Eye position={[-0.125, 0.03, 0.287]} radius={0.05} side={-1} mats={mats} rig={refs.eyes.current[0]} />
        <Eye position={[0.125, 0.03, 0.287]} radius={0.05} side={1} mats={mats} rig={refs.eyes.current[1]} />
        {/* 시바 특유의 크림색 눈썹 점 (마로마유) */}
        <mesh geometry={SPHERE_LOW} material={mats.cream} position={[-0.1, 0.122, 0.281]} scale={[0.034, 0.021, 0.014]} />
        <mesh geometry={SPHERE_LOW} material={mats.cream} position={[0.1, 0.122, 0.281]} scale={[0.034, 0.021, 0.014]} />
        {/* 볼터치 */}
        <Blush position={[-0.195, -0.048, 0.272]} mats={mats} />
        <Blush position={[0.195, -0.048, 0.272]} mats={mats} />
        {/* 쫑긋한 귀 */}
        {DOG_EARS.map((spec, i) => (
          <Ear
            key={i}
            spec={spec}
            size={{ radius: 0.105, height: 0.23, depth: 0.5 }}
            mats={mats}
            register={(el) => {
              refs.ears.current[i] = el;
            }}
          />
        ))}
      </group>
    </group>
  );
}

/* =====================================================================
 * 프로시저럴 고양이 (치즈 태비 스타일)
 * ===================================================================== */
const CAT_EARS: EarSpec[] = [
  { position: [-0.205, 0.195, -0.015], rotation: [-0.06, 0, 0.32] },
  { position: [0.205, 0.195, -0.015], rotation: [-0.06, 0, -0.32] },
];
const CAT_HEAD: [number, number] = [0.84, 0.3];
const CAT_BODY_Y = 0.41;
const CAT_LEGS: [number, number, number][] = [
  [-0.145, 0.28, 0.24],
  [0.145, 0.28, 0.24],
  [-0.145, 0.28, -0.24],
  [0.145, 0.28, -0.24],
];

/** 타원체 몸통 위에 감기는 태비 줄무늬 (단위 구 공간에서 정의 → 몸통 스케일을 그대로 따라감) */
function BodyStripe({ z, arc, mats }: { z: number; arc: number; mats: PetMaterials }) {
  const ringRadius = Math.sqrt(Math.max(0, 1 - z * z));
  return (
    <mesh material={mats.furDark} position={[0, 0, z]} rotation={[0, 0, Math.PI / 2 - arc / 2]}>
      <torusGeometry args={[ringRadius, 0.07, 10, 40, arc]} />
    </mesh>
  );
}

function ProceduralCat({ lifted, driver }: { lifted: boolean; driver?: PetAnimDriverRef }) {
  const mats = usePetMaterials(CAT_PALETTE);
  const refs = useRigRefs();

  const tail: TailSpec = useMemo(
    () => ({
      count: 9,
      segLen: 0.072,
      radius: 0.045,
      taper: 0.22,
      baseRot: [-1.05, 0, 0],
      curl: 0.2,
      sleepBaseX: -1.85,
      materialFor: (i, count) => (i === count - 1 || i % 2 === 1 ? mats.furDark : mats.fur),
    }),
    [mats],
  );

  usePetAnimation(refs, {
    ears: CAT_EARS,
    tail,
    tailMode: 'sway',
    headBase: CAT_HEAD,
    bodyBaseY: CAT_BODY_Y,
    legHips: CAT_LEGS,
    sleepDrop: 0.16,
    lifted,
    breathSpeed: 2.2,
    driver,
  });

  const whiskers = useMemo(() => {
    const list: { key: string; position: [number, number, number]; rotation: [number, number, number] }[] = [];
    ([-1, 1] as const).forEach((side) => {
      [-0.16, 0, 0.16].forEach((tilt, j) => {
        list.push({
          key: `${side}-${j}`,
          position: [side * 0.085, -0.088 + j * 0.012 - 0.012, 0.3],
          rotation: [0, side * -0.35, side * (-Math.PI / 2) + side * tilt],
        });
      });
    });
    return list;
  }, []);

  return (
    <group>
      {/* ---------- 다리 ---------- */}
      {CAT_LEGS.map((hip, i) => (
        <Leg
          key={i}
          hip={hip}
          radius={0.062}
          length={0.15}
          pawRadius={0.072}
          mats={mats}
          register={(el) => {
            refs.legs.current[i] = el;
          }}
        />
      ))}

      {/* ---------- 몸통 (숨쉬기 그룹) ---------- */}
      <group ref={refs.body} position={[0, CAT_BODY_Y, 0]}>
        <group scale={[0.29, 0.27, 0.44]}>
          <mesh geometry={SPHERE} material={mats.fur} />
          {/* 등 줄무늬 */}
          <BodyStripe z={-0.55} arc={Math.PI * 0.62} mats={mats} />
          <BodyStripe z={-0.2} arc={Math.PI * 0.7} mats={mats} />
          <BodyStripe z={0.15} arc={Math.PI * 0.66} mats={mats} />
        </group>
        {/* 배 (몸통보다 살짝 바깥으로 나오게 해 경계면 깜빡임 방지) */}
        <mesh geometry={SPHERE} material={mats.cream} position={[0, -0.095, 0.05]} scale={[0.235, 0.21, 0.37]} />
        {/* 가슴 */}
        <mesh geometry={SPHERE} material={mats.cream} position={[0, -0.01, 0.27]} scale={[0.21, 0.25, 0.2]} />
        {/* ---------- 꼬리 (물음표 모양으로 살랑) ---------- */}
        <group position={[0, 0.09, -0.38]}>
          <TailSegment index={0} spec={tail} refs={refs.tail} />
        </group>
      </group>

      {/* ---------- 머리 ---------- */}
      <group ref={refs.head} position={[0, CAT_HEAD[0], CAT_HEAD[1]]}>
        <mesh geometry={SPHERE} material={mats.fur} scale={[0.374, 0.313, 0.32]} />
        {/* 볼살 */}
        <mesh geometry={SPHERE} material={mats.fur} position={[-0.17, -0.075, 0.04]} scale={[0.2, 0.16, 0.2]} />
        <mesh geometry={SPHERE} material={mats.fur} position={[0.17, -0.075, 0.04]} scale={[0.2, 0.16, 0.2]} />
        {/* 이마 M자 줄무늬 */}
        <mesh geometry={SPHERE_LOW} material={mats.furDark} position={[0, 0.205, 0.236]} rotation={[-0.62, 0, 0]} scale={[0.019, 0.058, 0.014]} />
        <mesh geometry={SPHERE_LOW} material={mats.furDark} position={[-0.072, 0.19, 0.236]} rotation={[-0.6, 0, 0.28]} scale={[0.017, 0.05, 0.013]} />
        <mesh geometry={SPHERE_LOW} material={mats.furDark} position={[0.072, 0.19, 0.236]} rotation={[-0.6, 0, -0.28]} scale={[0.017, 0.05, 0.013]} />
        {/* 볼 옆 줄무늬 */}
        <mesh geometry={SPHERE_LOW} material={mats.furDark} position={[-0.3, 0.0, 0.12]} rotation={[0, -0.9, 0.2]} scale={[0.012, 0.016, 0.05]} />
        <mesh geometry={SPHERE_LOW} material={mats.furDark} position={[0.3, 0.0, 0.12]} rotation={[0, 0.9, -0.2]} scale={[0.012, 0.016, 0.05]} />
        {/* 하얀 주둥이 (양쪽 볼록) */}
        <mesh geometry={SPHERE} material={mats.cream} position={[-0.05, -0.088, 0.282]} scale={[0.072, 0.06, 0.058]} />
        <mesh geometry={SPHERE} material={mats.cream} position={[0.05, -0.088, 0.282]} scale={[0.072, 0.06, 0.058]} />
        <mesh geometry={SPHERE} material={mats.cream} position={[0, -0.135, 0.262]} scale={[0.052, 0.036, 0.04]} />
        {/* 분홍 코 */}
        <mesh geometry={SPHERE} material={mats.nose} position={[0, -0.05, 0.33]} scale={[0.031, 0.021, 0.02]} />
        {/* 입 */}
        <mesh geometry={SMILE_ARC} material={mats.line} position={[-0.024, -0.098, 0.334]} rotation={[0.2, 0, Math.PI]} scale={0.8} />
        <mesh geometry={SMILE_ARC} material={mats.line} position={[0.024, -0.098, 0.334]} rotation={[0.2, 0, Math.PI]} scale={0.8} />
        {/* 눈 */}
        <Eye position={[-0.14, 0.025, 0.276]} radius={0.062} side={-1} mats={mats} rig={refs.eyes.current[0]} />
        <Eye position={[0.14, 0.025, 0.276]} radius={0.062} side={1} mats={mats} rig={refs.eyes.current[1]} />
        {/* 볼터치 */}
        <Blush position={[-0.215, -0.05, 0.24]} mats={mats} size={0.048} />
        <Blush position={[0.215, -0.05, 0.24]} mats={mats} size={0.048} />
        {/* 수염 */}
        {whiskers.map((w) => (
          <group key={w.key} position={w.position} rotation={w.rotation}>
            <mesh geometry={WHISKER} material={mats.whisker} position={[0, 0.1, 0]} />
          </group>
        ))}
        {/* 뾰족한 귀 */}
        {CAT_EARS.map((spec, i) => (
          <Ear
            key={i}
            spec={spec}
            size={{ radius: 0.108, height: 0.24, depth: 0.46 }}
            mats={mats}
            register={(el) => {
              refs.ears.current[i] = el;
            }}
          />
        ))}
      </group>
    </group>
  );
}

/* =====================================================================
 * GLB 모델 (실제 리깅 모델 연결 시)
 * ===================================================================== */
/** 어떤 크기의 glb든 펫 높이 약 0.95 단위 + 바닥(y=0)에 발이 닿도록 자동 정규화 */
const GLB_TARGET_HEIGHT = 0.95;

/** 드라이버 상태 → glb 애니메이션 클립 이름 후보 */
function pickClip(names: string[], driver: PetAnimDriver | undefined, preferred?: string): string | undefined {
  const find = (re: RegExp) => names.find((n) => re.test(n));
  if (driver) {
    if (driver.sleep > 0.5) return find(/sleep|lie|rest/i) ?? find(/idle/i) ?? names[0];
    if (driver.run > 0.5) return find(/run|gallop|walk/i) ?? names[0];
    if (driver.chew > 0.5) return find(/eat/i) ?? find(/idle/i) ?? names[0];
    if (driver.happy > 0.5) return find(/happy|jump|wag/i) ?? find(/idle/i) ?? names[0];
  }
  return (preferred && names.includes(preferred) ? preferred : undefined) ?? find(/idle|breath|stand/i) ?? names[0];
}

function GLBPet({ url, animationName, driver }: { url: string; animationName?: string; driver?: PetAnimDriverRef }) {
  const root = useRef<THREE.Group>(null);
  const { scene, animations } = useGLTF(url);

  // 같은 glb를 여러 번 띄워도 스켈레톤이 꼬이지 않도록 SkeletonUtils로 복제
  const model = useMemo(() => cloneSkinned(scene) as THREE.Group, [scene]);

  const fit = useMemo(() => {
    model.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(model);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const scale = size.y > 1e-6 ? GLB_TARGET_HEIGHT / size.y : 1;
    return {
      scale,
      offset: [-center.x * scale, -box.min.y * scale, -center.z * scale] as [number, number, number],
    };
  }, [model]);

  useEffect(() => {
    model.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.castShadow = true;
        mesh.receiveShadow = false;
        mesh.frustumCulled = false; // 스키닝 메시가 가장자리에서 깜빡이는 현상 방지
      }
    });
  }, [model]);

  const { actions, names } = useAnimations(animations, root);
  const current = useRef<string | undefined>(undefined);

  // 드라이버 상태가 바뀌면 그에 맞는 클립으로 크로스페이드
  useFrame(() => {
    const next = pickClip(names, driver?.current, animationName);
    if (!next || next === current.current) return;
    const prev = current.current ? actions[current.current] : undefined;
    const action = actions[next];
    prev?.fadeOut(0.3);
    action?.reset().fadeIn(0.3).play();
    current.current = next;
  });

  useEffect(
    () => () => {
      if (current.current) actions[current.current]?.fadeOut(0.2);
      current.current = undefined;
    },
    [actions],
  );

  return (
    <group ref={root}>
      <group position={fit.offset} scale={fit.scale}>
        <primitive object={model} />
      </group>
    </group>
  );
}

/* =====================================================================
 * 외부 공개 컴포넌트
 * ===================================================================== */
/**
 * 펫 3D 모델.
 *  - glbUrl 이 있으면: useGLTF + useAnimations 로 실제 모델 렌더링
 *    (로딩 중/실패 시에는 프로시저럴 모델이 자리를 지킴)
 *  - glbUrl 이 없으면: 고퀄리티 스타일라이즈드 프로시저럴 모델
 *  - driver 로 수면/기쁨/달리기/냠냠/시선 포즈를 제어
 *
 * 좌표계: 정면 +Z, 바닥 y = 0, 높이 약 1.0 단위
 */
export function PetModel({ species, glbUrl, animationName, lifted = false, driver }: PetModelProps) {
  const procedural =
    species === 'dog' ? (
      <ProceduralDog lifted={lifted} driver={driver} />
    ) : (
      <ProceduralCat lifted={lifted} driver={driver} />
    );

  if (!glbUrl) return procedural;

  return (
    <SafeBoundary key={glbUrl} fallback={procedural} label="glb-pet">
      <Suspense fallback={procedural}>
        <GLBPet url={glbUrl} animationName={animationName} driver={driver} />
      </Suspense>
    </SafeBoundary>
  );
}

/** 필요 시 앱 시작 시점에 glb를 미리 받아 두기 위한 헬퍼 */
export function preloadPetModel(url: string): void {
  useGLTF.preload(url);
}
