import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { PetAnimDriver, PetAnimDriverRef } from '../../types/pet';
import { createAnimDriver } from '../../types/pet';
import { buildSculpt, createSkeleton, hasSculpt } from '../../lib/sculpt/sculpt';
import { prewarmSculpt } from '../../lib/sculpt/prewarm';
import { DB, DOG_FACE, DOG_RECIPE } from '../../lib/sculpt/dogRecipe';
import { CAT_FACE, CAT_RECIPE } from '../../lib/sculpt/catRecipe';
import type { SculptRecipe, V3 } from '../../lib/sculpt/sculpt';
import type { PetSpecies } from '../../types/pet';
import { FUR_LAYER, createFurShellMaterial } from '../../lib/sculpt/furMaterial';
import { EarSpring, Spring1D, nextTwitchTime } from '../../lib/earSpring';
import { BlinkTimer } from '../../lib/blink';

/* =====================================================================
 * 고퀄리티 시바견 (조각 메시 + 스켈레톤 + 셸 털)
 *  - 이음새 없는 하나의 몸(Surface Nets) + 뼈 19개 스키닝
 *  - 털: 10장 셸 + 부위별 털 길이 + 시바 털 무늬(우라지로·마로마유·안장)
 *  - 실사형 눈: 홍채·동공·젖은 각막·눈꺼풀(깜빡임/반달 눈/잠)
 *  - 젖은 코, 아래턱·혀 (기분 좋으면 헥헥)
 *  - 귀: 두툼한 삼각 귀 + 스프링 물리
 * ===================================================================== */

const SHELLS = 12;

/* =====================================================================
 * 종별 설정 (같은 뼈 구조·애니메이션 코드를 강아지·고양이가 공유)
 * ===================================================================== */
interface FaceSpec {
  eyes: V3[];
  eyeRadius: number;
  nose: V3;
  jawPivot: V3;
  ears: { pos: V3; rot: V3 }[];
}
interface PetSpec {
  key: string;
  recipe: SculptRecipe;
  face: FaceSpec;
  furLength: number;
  furDensity: number;
  coat: string;
  sheen: string;
  lid: string;
  earInner: string;
  iris: string;
  /** 눈 모양 비율 (x, y) */
  eyeShape: [number, number];
  /** 눈이 바깥으로 향하는 정도 */
  eyeTurn: number;
  /** 동공 크기 (x, y) — 고양이는 세로로 긴 동공 */
  pupil: [number, number];
  noseStyle: 'dog' | 'cat';
  lipColor: string;
  /** 입선 (가운데 → 입꼬리) */
  lip: V3[];
  mouthPos: V3;
  jawColor: string;
  /** 귀 (폭, 높이, 두께, 오목함, 끝 둥글기) */
  ear: [number, number, number, number, number];
  earInnerScale: [number, number];
  tail: 'curl' | 'cat';
  pants: boolean;
  whiskers: boolean;
  /** 위 눈꺼풀을 뜬 각도 (클수록 눈을 크게 뜸) */
  lidOpen: number;
}

const DOG_SPEC: PetSpec = {
  key: 'shiba-v1',
  recipe: DOG_RECIPE,
  face: DOG_FACE,
  furLength: 0.013,
  furDensity: 210,
  coat: '#C8733A',
  sheen: '#FFE2BF',
  lid: '#C27034',
  earInner: '#F0CDB4',
  iris: '#3B2214',
  eyeShape: [1.18, 0.86],
  eyeTurn: 0.42,
  pupil: [0.52, 0.52],
  noseStyle: 'dog',
  lipColor: '#2B1A14',
  lip: [
    [0, 0.769, 0.632],
    [0.03, 0.766, 0.613],
    [0.058, 0.772, 0.58],
    [0.072, 0.784, 0.545],
  ],
  mouthPos: [0, 0.77, 0.578],
  jawColor: '#F4E4CC',
  ear: [0.1, 0.118, 0.014, 0.018, 0.18],
  earInnerScale: [0.6, 0.68],
  tail: 'curl',
  pants: true,
  whiskers: false,
  lidOpen: -1.0,
};

const CAT_SPEC: PetSpec = {
  key: 'cheese-cat-v1',
  recipe: CAT_RECIPE,
  face: CAT_FACE,
  furLength: 0.0095,
  furDensity: 240,
  coat: '#E39A52',
  sheen: '#FFE8C8',
  lid: '#DB914C',
  earInner: '#F3C1B8',
  iris: '#D9B640',
  eyeShape: [1.05, 0.98],
  eyeTurn: 0.3,
  pupil: [0.17, 0.72],
  noseStyle: 'cat',
  lipColor: '#7A4A44',
  lip: [
    [0, 0.736, 0.486],
    [0.012, 0.724, 0.484],
    [0.03, 0.726, 0.476],
    [0.042, 0.733, 0.464],
  ],
  mouthPos: [0, 0.716, 0.458],
  jawColor: '#FBF4EA',
  ear: [0.108, 0.118, 0.01, 0.022, 0.05],
  earInnerScale: [0.66, 0.74],
  tail: 'cat',
  pants: false,
  whiskers: true,
  lidOpen: -1.35,
};

export const PET_SPECS: Record<PetSpecies, PetSpec> = { dog: DOG_SPEC, cat: CAT_SPEC };

function headLocal(spec: PetSpec, p: V3): THREE.Vector3 {
  const h = spec.recipe.bones[DB.head].pos;
  return new THREE.Vector3(p[0] - h[0], p[1] - h[1], p[2] - h[2]);
}

/* ---------- 귀 지오메트리: 두툼하고 끝이 둥근 삼각형 + 오목하게 휨 ---------- */
function createEarGeometry(width: number, height: number, depth: number, cup: number, tip = 0.18): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const w = width / 2;
  s.moveTo(-w, 0);
  s.quadraticCurveTo(-w * 0.9, height * 0.55, -w * tip, height * (1 - tip * 0.33));
  s.quadraticCurveTo(0, height * 1.04, w * tip, height * (1 - tip * 0.33));
  s.quadraticCurveTo(w * 0.9, height * 0.55, w, 0);
  s.quadraticCurveTo(0, -height * 0.08, -w, 0);
  const geo = new THREE.ExtrudeGeometry(s, {
    depth,
    bevelEnabled: true,
    bevelThickness: depth * 0.45,
    bevelSize: depth * 0.4,
    bevelSegments: 4,
    curveSegments: 16,
  });
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    // 가운데가 오목하게(앞쪽으로 휜 가장자리) + 끝이 살짝 앞으로
    const nx = x / w;
    pos.setZ(i, pos.getZ(i) + cup * nx * nx * (0.3 + 0.7 * (1 - y / height)) + (y / height) ** 2 * cup * 0.6);
  }
  geo.computeVertexNormals();
  return geo;
}

/* ---------- 눈 한 쪽 ---------- */
interface EyeRig {
  upper: THREE.Mesh;
  lower: THREE.Mesh;
  glint: THREE.Mesh;
  crease: THREE.Mesh;
}

function buildEye(parent: THREE.Object3D, worldPos: V3, side: 1 | -1, mats: DogMaterials, spec: PetSpec): EyeRig {
  const r = spec.face.eyeRadius;
  const g = new THREE.Group();
  g.position.copy(headLocal(spec, worldPos));
  // 강아지: 아몬드형, 고양이: 크고 동그란 눈 — 살짝 바깥·위로 향함
  g.rotation.set(-0.08, side * spec.eyeTurn, side * -0.12);
  g.scale.set(spec.eyeShape[0], spec.eyeShape[1], 1);
  parent.add(g);

  const sphere = new THREE.SphereGeometry(1, 32, 24);
  // 검은 눈테두리 (아이라인)
  const rim = new THREE.Mesh(sphere, mats.eyeRim);
  // 앞쪽이 홍채를 덮지 않도록 납작하게 (가장자리에만 테두리로 보임)
  rim.scale.set(r * 1.14, r * 1.14, r * 0.78);
  rim.position.z = -r * 0.08;
  g.add(rim);
  // 홍채 (짙은 갈색)
  const iris = new THREE.Mesh(sphere, mats.iris);
  iris.scale.set(r, r, r * 0.9);
  g.add(iris);
  // 동공
  const pupil = new THREE.Mesh(sphere, mats.pupil);
  pupil.scale.set(r * spec.pupil[0], r * spec.pupil[1], r * 0.3);
  pupil.position.z = r * 0.68;
  g.add(pupil);
  // 젖은 각막 (환경 반사)
  const cornea = new THREE.Mesh(sphere, mats.cornea);
  cornea.scale.setScalar(r * 1.03);
  cornea.renderOrder = 2;
  g.add(cornea);
  // 캐치라이트
  const glint = new THREE.Mesh(sphere, mats.glint);
  glint.scale.setScalar(r * 0.16);
  glint.position.set(r * 0.32, r * 0.38, r * 0.92);
  g.add(glint);

  // 눈꺼풀 (위/아래 반구, 털 색) — 눈테두리·캐치라이트까지 완전히 덮도록 넉넉하게
  const upperGeo = new THREE.SphereGeometry(r * 1.24, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2);
  const lowerGeo = new THREE.SphereGeometry(r * 1.22, 28, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
  const upper = new THREE.Mesh(upperGeo, mats.lid);
  const lower = new THREE.Mesh(lowerGeo, mats.lid);
  g.add(upper);
  g.add(lower);
  // 감은 눈의 속눈썹 선 (∪ 모양) — 눈을 감을 때만 보임
  const crease = new THREE.Mesh(new THREE.TorusGeometry(r * 0.95, r * 0.075, 6, 24, Math.PI), mats.eyeRim);
  crease.rotation.z = Math.PI;
  crease.scale.set(1, 0.38, 1);
  crease.position.set(0, -r * 0.05, r * 1.2);
  crease.visible = false;
  g.add(crease);
  return { upper, lower, glint, crease };
}

type DogMaterials = ReturnType<typeof createDogMaterials>;

function createDogMaterials(spec: PetSpec) {
  return {
    body: new THREE.MeshPhysicalMaterial({
      vertexColors: true,
      roughness: 0.9,
      metalness: 0,
      sheen: 0.7,
      sheenRoughness: 0.65,
      sheenColor: new THREE.Color(spec.sheen),
    }),
    shells: Array.from({ length: SHELLS }, (_, i) =>
      createFurShellMaterial({ shell: (i + 1) / SHELLS, length: spec.furLength, density: spec.furDensity }),
    ),
    earOuter: new THREE.MeshPhysicalMaterial({
      color: spec.coat,
      roughness: 0.85,
      sheen: 0.8,
      sheenRoughness: 0.6,
      sheenColor: new THREE.Color('#FFD7A8'),
    }),
    earInner: new THREE.MeshStandardMaterial({ color: spec.earInner, roughness: 0.95 }),
    eyeRim: new THREE.MeshStandardMaterial({ color: '#1A110D', roughness: 0.6 }),
    iris: new THREE.MeshPhysicalMaterial({
      color: spec.iris,
      roughness: 0.3,
      clearcoat: 0.3,
      // 고양이 눈은 빛을 받아 은은하게 빛나 보이도록
      emissive: spec.noseStyle === 'cat' ? new THREE.Color(spec.iris).multiplyScalar(0.18) : new THREE.Color(0),
    }),
    pupil: new THREE.MeshStandardMaterial({ color: '#050304', roughness: 0.3 }),
    cornea: new THREE.MeshPhysicalMaterial({
      color: '#000000',
      roughness: 0.02,
      metalness: 0,
      clearcoat: 1,
      clearcoatRoughness: 0.02,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    }),
    glint: new THREE.MeshBasicMaterial({ color: '#FFFFFF', toneMapped: false }),
    lid: new THREE.MeshPhysicalMaterial({
      color: spec.lid,
      roughness: 0.95,
      sheen: 0.7,
      sheenRoughness: 0.6,
      sheenColor: new THREE.Color('#FFD7A8'),
    }),
    nose: new THREE.MeshPhysicalMaterial({
      color: spec.noseStyle === 'cat' ? '#E89AA0' : '#141012',
      roughness: 0.45,
      clearcoat: 0.9,
      clearcoatRoughness: 0.28,
    }),
    nostril: new THREE.MeshStandardMaterial({ color: spec.noseStyle === 'cat' ? '#8E4E52' : '#020102', roughness: 0.8 }),
    lip: new THREE.MeshStandardMaterial({ color: spec.lipColor, roughness: 0.7 }),
    whisker: new THREE.MeshStandardMaterial({ color: '#FFFDF8', roughness: 0.4, transparent: true, opacity: 0.85 }),
    jaw: new THREE.MeshPhysicalMaterial({
      color: spec.jawColor,
      roughness: 0.9,
      sheen: 0.6,
      sheenRoughness: 0.7,
      sheenColor: new THREE.Color('#FFFFFF'),
    }),
    mouth: new THREE.MeshStandardMaterial({ color: '#5A1F27', roughness: 0.6 }),
    tongue: new THREE.MeshPhysicalMaterial({
      color: '#E8707E',
      roughness: 0.35,
      clearcoat: 0.6,
      clearcoatRoughness: 0.3,
    }),
  };
}

interface DogRig {
  body: THREE.SkinnedMesh;
  bones: THREE.Bone[];
  eyes: EyeRig[];
  ears: THREE.Group[];
  jaw: THREE.Group;
  tongue: THREE.Mesh;
  mouth: THREE.Mesh;
  dispose: () => void;
}

function buildPet(spec: PetSpec): DogRig {
  const sculpt = buildSculpt(spec.key, spec.recipe);
  const mats = createDogMaterials(spec);
  const { bones, skeleton, root } = createSkeleton(spec.recipe);

  const body = new THREE.SkinnedMesh(sculpt.geometry, mats.body);
  body.name = 'dog-body';
  body.frustumCulled = false;
  body.add(root);
  body.updateMatrixWorld(true);
  body.bind(skeleton);

  // 털 셸
  mats.shells.forEach((mat, i) => {
    const shell = new THREE.SkinnedMesh(sculpt.geometry, mat);
    shell.name = `dog-fur-${i}`;
    shell.frustumCulled = false;
    shell.layers.set(FUR_LAYER);
    shell.raycast = () => undefined; // 쓰다듬기 판정은 몸 메시로만
    shell.userData.noExport = true;
    shell.renderOrder = 1 + i;
    body.add(shell);
    shell.bind(skeleton, body.bindMatrix);
  });

  const head = bones[DB.head];
  const sphere = new THREE.SphereGeometry(1, 32, 24);

  // ---------- 눈 ----------
  const eyes = spec.face.eyes.map((p, i) => buildEye(head, p, i === 0 ? 1 : -1, mats, spec));

  // ---------- 코 ----------
  const nose = new THREE.Group();
  nose.position.copy(headLocal(spec, spec.face.nose));
  head.add(nose);
  if (spec.noseStyle === 'dog') {
    const noseMesh = new THREE.Mesh(sphere, mats.nose);
    noseMesh.scale.set(0.031, 0.022, 0.021);
    nose.add(noseMesh);
    [1, -1].forEach((side) => {
      const n = new THREE.Mesh(sphere, mats.nostril);
      n.scale.set(0.0085, 0.006, 0.006);
      n.position.set(side * 0.0125, -0.003, 0.018);
      n.rotation.z = side * 0.5;
      nose.add(n);
    });
  } else {
    // 고양이 코: 작은 분홍 역삼각형
    const tri = new THREE.Shape();
    tri.moveTo(-0.014, 0.006);
    tri.quadraticCurveTo(0, 0.011, 0.014, 0.006);
    tri.quadraticCurveTo(0.012, -0.002, 0, -0.009);
    tri.quadraticCurveTo(-0.012, -0.002, -0.014, 0.006);
    const noseGeo = new THREE.ExtrudeGeometry(tri, { depth: 0.006, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.003, bevelSegments: 3 });
    const noseMesh = new THREE.Mesh(noseGeo, mats.nose);
    noseMesh.rotation.x = -0.35;
    nose.add(noseMesh);
    [1, -1].forEach((side) => {
      const n = new THREE.Mesh(sphere, mats.nostril);
      n.scale.set(0.0035, 0.0022, 0.003);
      n.position.set(side * 0.0055, -0.001, 0.0095);
      nose.add(n);
    });
  }
  // 인중
  // (인중 선은 코 밑에 맺힌 물방울처럼 보여 제거)

  // ---------- 입선 ----------
  [1, -1].forEach((side) => {
    const curve = new THREE.CatmullRomCurve3(spec.lip.map((q) => headLocal(spec, [q[0] * side, q[1], q[2]])));
    const lip = new THREE.Mesh(new THREE.TubeGeometry(curve, 20, spec.noseStyle === 'cat' ? 0.0022 : 0.0034, 6, false), mats.lip);
    head.add(lip);
  });

  // ---------- 수염 (고양이) ----------
  if (spec.whiskers) {
    const whiskerGeos: THREE.BufferGeometry[] = [];
    [1, -1].forEach((side) => {
      for (let k = 0; k < 4; k++) {
        const base = new THREE.Vector3(side * 0.03, 0.726 - k * 0.005, 0.47);
        const dir = new THREE.Vector3(side * 1, 0.12 - k * 0.12, -0.15).normalize();
        const len = 0.11 + (k === 1 ? 0.02 : 0);
        const mid = base.clone().addScaledVector(dir, len * 0.5);
        mid.y -= 0.006;
        const end = base.clone().addScaledVector(dir, len);
        end.y -= 0.018;
        const c = new THREE.QuadraticBezierCurve3(
          headLocal(spec, [base.x, base.y, base.z]),
          headLocal(spec, [mid.x, mid.y, mid.z]),
          headLocal(spec, [end.x, end.y, end.z]),
        );
        const g = new THREE.TubeGeometry(c, 10, 0.0009, 4, false);
        whiskerGeos.push(g);
        head.add(new THREE.Mesh(g, mats.whisker));
      }
    });
  }

  // ---------- 입 안 + 아래턱 + 혀 ----------
  const mouth = new THREE.Mesh(sphere, mats.mouth);
  mouth.scale.set(0.046, 0.012, 0.06);
  mouth.position.copy(headLocal(spec, spec.mouthPos));
  // 고양이는 입을 다물고 있으므로 입 안이 보이지 않게
  if (spec.noseStyle === 'cat') mouth.visible = false;
  head.add(mouth);

  const jaw = new THREE.Group();
  jaw.position.copy(headLocal(spec, spec.face.jawPivot));
  head.add(jaw);
  const cat = spec.noseStyle === 'cat';
  const lowerJaw = new THREE.Mesh(sphere, mats.jaw);
  lowerJaw.scale.set(cat ? 0.026 : 0.05, cat ? 0.012 : 0.02, cat ? 0.03 : 0.07);
  lowerJaw.position.set(0, cat ? -0.006 : -0.011, cat ? 0.022 : 0.07);
  jaw.add(lowerJaw);
  const tongue = new THREE.Mesh(sphere, mats.tongue);
  tongue.scale.set(cat ? 0.014 : 0.03, cat ? 0.004 : 0.007, cat ? 0.02 : 0.05);
  tongue.position.set(0, -0.002, cat ? 0.022 : 0.07);
  jaw.add(tongue);
  tongue.userData.baseZ = tongue.position.z;

  // ---------- 귀 ----------
  const [ew, eh, ed, ec, et] = spec.ear;
  const earGeo = createEarGeometry(ew, eh, ed, ec, et);
  const innerGeo = createEarGeometry(ew * spec.earInnerScale[0], eh * spec.earInnerScale[1], 0.004, ec * 0.7, et);
  const ears = spec.face.ears.map((e) => {
    const pivot = new THREE.Group();
    pivot.position.copy(headLocal(spec, e.pos));
    pivot.rotation.set(e.rot[0], e.rot[1], e.rot[2]);
    const outer = new THREE.Mesh(earGeo, mats.earOuter);
    outer.position.z = -0.012;
    pivot.add(outer);
    const inner = new THREE.Mesh(innerGeo, mats.earInner);
    inner.position.set(0, 0.012, 0.012);
    pivot.add(inner);
    head.add(pivot);
    return pivot;
  });

  return {
    body,
    bones,
    eyes,
    ears,
    jaw,
    tongue,
    mouth,
    dispose: () => {
      Object.values(mats).forEach((m) => (Array.isArray(m) ? m.forEach((x) => x.dispose()) : m.dispose()));
      earGeo.dispose();
      innerGeo.dispose();
      sphere.dispose();
      skeleton.dispose();
    },
  };
}

/* =====================================================================
 * 컴포넌트 + 애니메이션
 * ===================================================================== */
/** 이전 이름 호환 */
export function SculptedDog(props: { lifted: boolean; driver?: PetAnimDriverRef }) {
  return <SculptedPet species="dog" {...props} />;
}

interface SculptedPetProps {
  species: PetSpecies;
  lifted: boolean;
  driver?: PetAnimDriverRef;
}

/**
 * 조각 메시는 백그라운드 워커에서 만들어 두고, 준비되면 나타남
 * (메인 스레드에서 1초 가까이 계산하느라 화면이 멈칫하던 문제 해결)
 */
export function SculptedPet(props: SculptedPetProps) {
  const key = PET_SPECS[props.species].key;
  const [ready, setReady] = useState(() => hasSculpt(key));
  useEffect(() => {
    if (hasSculpt(key)) {
      setReady(true);
      return undefined;
    }
    setReady(false);
    let alive = true;
    void prewarmSculpt(key).then(() => {
      if (alive) setReady(true);
    });
    return () => {
      alive = false;
    };
  }, [key]);
  if (!ready) return null;
  return <SculptedPetBody key={key} {...props} />;
}

function SculptedPetBody({ species, lifted, driver }: SculptedPetProps) {
  const spec = PET_SPECS[species];
  const rig = useMemo(() => buildPet(spec), [spec]);
  useEffect(() => () => rig.dispose(), [rig]);

  const fallbackDriver = useRef<PetAnimDriver>(createAnimDriver());
  const liftedRef = useRef(lifted);
  liftedRef.current = lifted;

  const st = useRef({
    phase: Math.random() * 10,
    time: 0,
    lift: 0,
    sleep: 0,
    happy: 0,
    chew: 0,
    lie: 0,
    bow: 0,
    excited: 0,
    yaw: 0,
    pitch: 0,
    speed: 0,
    turn: 0,
    gaitPhase: 0,
    moving: 0,
    pant: 0,
    sit: 0,
    beg: 0,
    tilt: 0,
    roll: 0,
    paw: 0,
    shake: 0,
    scratch: 0,
    yawn: 0,
    stretch: 0,
    sniff: 0,
    lick: 0,
    lean: 0,
    shakeKick: 0,
    blink: new BlinkTimer(),
    twitchNext: 5,
    ears: spec.face.ears.map((e) => new EarSpring(e.rot[0], e.rot[2])),
    lidUpper: new Spring1D(spec.lidOpen, 170, 1.0),
    lidLower: new Spring1D(0.32, 170, 1.0),
  });

  useFrame((_, delta) => {
    const d = (driver ?? fallbackDriver).current;
    const s = st.current;
    const dt = Math.max(0, Math.min(delta, 0.1));
    s.time += dt;
    const t = s.time + s.phase;
    const now = s.time;
    const damp = THREE.MathUtils.damp;
    const clamp = THREE.MathUtils.clamp;
    const sstep = THREE.MathUtils.smoothstep;
    const b = rig.bones;
    const TAU = Math.PI * 2;

    /* ---------- 입력 부드럽게 ---------- */
    s.lift = damp(s.lift, liftedRef.current ? 1 : 0, 8, dt);
    s.sleep = damp(s.sleep, d.sleep, 2.4, dt);
    s.happy = damp(s.happy, d.happy, 8, dt);
    s.chew = damp(s.chew, d.chew, 9, dt);
    s.lie = damp(s.lie, d.lie, 3, dt);
    s.bow = damp(s.bow, d.bow, 6, dt);
    s.excited = damp(s.excited, d.excited, 4, dt);
    s.yaw = damp(s.yaw, clamp(d.lookYaw, -0.9, 0.9), 6, dt);
    s.pitch = damp(s.pitch, clamp(d.lookPitch, -0.6, 0.8), 10, dt);
    s.sit = damp(s.sit, d.sit ?? 0, 4.5, dt);
    s.beg = damp(s.beg, d.beg ?? 0, 4, dt);
    s.tilt = damp(s.tilt, d.tilt ?? 0, 6, dt);
    s.roll = damp(s.roll, d.roll ?? 0, 2.6, dt);
    s.paw = damp(s.paw, d.paw ?? 0, 5, dt);
    s.shake = damp(s.shake, d.shake ?? 0, 9, dt);
    s.scratch = damp(s.scratch, d.scratch ?? 0, 5, dt);
    s.yawn = damp(s.yawn, d.yawn ?? 0, 3.2, dt);
    s.stretch = damp(s.stretch, d.stretch ?? 0, 2.8, dt);
    s.sniff = damp(s.sniff, d.sniff ?? 0, 5, dt);
    s.lick = damp(s.lick, d.lick ?? 0, 10, dt);
    s.lean = damp(s.lean, d.lean ?? 0, 4, dt);
    // 실제 이동 속도 (없으면 예전 방식 run×gait 로 추정)
    const speedIn = d.speed ?? d.run * clamp((d.gait || 18) / 18, 0.3, 1.4) * 1.1;
    s.speed = damp(s.speed, Math.max(0, speedIn), 8, dt);
    s.turn = damp(s.turn, Math.abs(d.turn ?? 0), 6, dt);

    const sleep = s.sleep;
    const awake = 1 - sleep;
    const rest = Math.max(sleep, s.lie);
    const standW = 1 - Math.max(rest, s.sit, s.roll);
    const sit = s.sit * (1 - rest) * (1 - s.roll);
    const beg = s.beg * sit;

    /* =================================================================
     * 걸음: 실제 이동 거리에 맞춘 4박자 걷기(lateral walk) ↔ 속보(trot)
     *  - 디딘 발은 몸이 나아간 만큼 정확히 뒤로 밀려 미끄러지지 않음
     *  - 제자리에서 돌 때도 발을 콩콩 딛음
     * ================================================================= */
    const loco = clamp(s.speed + s.turn * 0.16, 0, 4) * (1 - s.lift) * standW;
    s.moving = damp(s.moving, sstep(loco, 0.03, 0.14), 10, dt);
    const trot = sstep(s.speed, 0.95, 1.6);
    const freq = THREE.MathUtils.lerp(1.0 + loco * 1.15, 1.7 + loco * 0.85, trot);
    if (s.moving > 0.01) s.gaitPhase = (s.gaitPhase + freq * dt) % 1;
    const duty = THREE.MathUtils.lerp(0.63, 0.5, trot);
    const LEG = 0.42;
    const strideA = clamp((s.speed * duty) / (2 * freq * LEG), 0, 0.5) + clamp(s.turn, 0, 2.5) * 0.06;
    const legState = (offset: number) => {
      const p = (s.gaitPhase + offset + 1) % 1;
      if (p < duty) {
        const u = p / duty;
        return { ang: strideA * (2 * u - 1), lift: 0 };
      }
      const v = (p - duty) / (1 - duty);
      const e = v * v * (3 - 2 * v);
      return { ang: strideA * (1 - 2 * e), lift: Math.sin(v * Math.PI) };
    };
    // 발 순서: 걷기 = 왼뒤 → 왼앞 → 오른뒤 → 오른앞, 속보 = 대각선 쌍
    const offs = {
      fl: THREE.MathUtils.lerp(0.25, 0, trot),
      fr: THREE.MathUtils.lerp(0.75, 0.5, trot),
      bl: THREE.MathUtils.lerp(0, 0.5, trot),
      br: THREE.MathUtils.lerp(0.5, 0, trot),
    };
    const gp = s.gaitPhase * TAU;
    const mv = s.moving;

    /* =================================================================
     * 몸통 자세 합성
     * ================================================================= */
    // 발라당: 옆으로 누웠다가 등을 대고 배를 보임
    const rollAng = Math.PI * 0.8 * s.roll;
    const rollLift = 0.66 * Math.max(0, -Math.cos(rollAng)) + 0.2 * Math.abs(Math.sin(rollAng));
    const bob = (Math.cos(gp * 2) * THREE.MathUtils.lerp(0.01, 0.022, trot)) * mv;
    const idleShift = Math.sin(t * 0.33) * 0.018 * awake * (1 - mv) * standW;

    // 몸을 앞뒤로 기울이는 자세는 실제 관절을 축으로 회전
    //  - 앉기: 어깨(앞발)는 그대로, 엉덩이가 내려감
    //  - 조르기: 엉덩이를 축으로 상체가 세워짐
    //  - 플레이 바우·기지개: 엉덩이는 높이 두고 가슴이 내려감
    const poseRX = 0.24 * s.bow - 0.5 * sit - 0.55 * beg + 0.3 * s.stretch * (1 - sit);
    const hipP = spec.recipe.bones[DB.hips].pos;
    const chestP = spec.recipe.bones[DB.chest].pos;
    const cosT = Math.cos(poseRX);
    const sinT = Math.sin(poseRX);
    const rotY = (y: number, z: number) => y * cosT - z * sinT;
    const rotZ = (y: number, z: number) => y * sinT + z * cosT;
    // 어깨 고정(앉기) / 엉덩이를 앉은 높이에(조르기) / 엉덩이 고정(바우·기지개) 을 섞음
    let offY = chestP[1] - rotY(chestP[1], chestP[2]);
    let offZ = chestP[2] - rotZ(chestP[1], chestP[2]);
    const sitHipY = hipP[1] - 0.27;
    offY = THREE.MathUtils.lerp(offY, sitHipY - rotY(hipP[1], hipP[2]), beg);
    offZ = THREE.MathUtils.lerp(offZ, hipP[2] - rotZ(hipP[1], hipP[2]), beg);
    const wBow = clamp(s.bow + s.stretch, 0, 1) * (1 - sit);
    offY = THREE.MathUtils.lerp(offY, hipP[1] - rotY(hipP[1], hipP[2]), wBow);
    offZ = THREE.MathUtils.lerp(offZ, hipP[2] - rotZ(hipP[1], hipP[2]), wBow);
    const pivotY = offY;
    const pivotZ = offZ;
    let rootY = -0.3 * rest - 0.03 * s.bow + pivotY + 0.03 * beg + bob + rollLift * (1 - rest);
    const rootZ = pivotZ + 0.04 * sit;
    let rootRX = poseRX;
    const rootRZ = sleep * 0.05 + rollAng * (1 - rest) + Math.sin(gp) * 0.025 * mv * (1 - trot);
    // 털기: 몸 전체가 아래위로 살짝
    rootY += Math.abs(Math.sin(t * 28)) * 0.012 * s.shake;
    rootRX += Math.sin(gp * 2) * 0.015 * mv;
    b[DB.root].position.set(0, rootY, rootZ);
    b[DB.root].rotation.set(rootRX, 0, rootRZ);

    const shakeW = t * 28;
    b[DB.hips].rotation.set(
      0.05 * s.stretch,
      Math.sin(gp) * 0.07 * mv + sleep * 0.18 + idleShift,
      Math.sin(shakeW - 0.9) * 0.32 * s.shake - Math.sin(gp) * 0.04 * mv - 0.08 * s.scratch + idleShift * 0.6,
    );
    b[DB.spine].rotation.set(0, -Math.sin(gp) * 0.03 * mv + Math.sin(t * 5) * 0.12 * s.roll, Math.sin(shakeW - 0.45) * 0.2 * s.shake);
    b[DB.chest].rotation.set(
      -0.05 * s.bow - 0.08 * s.stretch,
      -Math.sin(gp) * 0.05 * mv,
      Math.sin(shakeW) * 0.42 * s.shake + Math.sin(gp) * 0.04 * mv + 0.06 * s.paw,
    );

    /* ---------- 숨쉬기 ---------- */
    const breathSpeed = 2.4 * (1 - 0.5 * sleep) + s.pant * 4;
    const breath = Math.sin(t * breathSpeed) * (1 + sleep * 0.6);
    b[DB.breath].scale.set(1 + breath * 0.022, 1 + breath * 0.03, 1 + breath * 0.01);

    /* ---------- 목·머리 ---------- */
    const idleSway = (1 - s.chew) * awake * (1 - s.sniff);
    const headStab = -Math.cos(gp * 2) * 0.03 * mv; // 걸을 때 머리는 덜 흔들리게(안정화)
    const yaw =
      s.yaw * awake +
      Math.sin(t * 0.45) * 0.1 * idleSway +
      sleep * 0.35 +
      Math.sin(t * 1.7) * 0.3 * s.sniff +
      0.25 * s.scratch +
      0.12 * s.tilt;
    const pitch =
      s.pitch +
      Math.sin(t * 0.9 + 1.3) * 0.03 * idleSway +
      s.chew * (0.5 + Math.sin(t * 13) * 0.06) +
      sleep * 0.55 +
      s.lie * 0.1 -
      s.bow * 0.35 -
      s.lift * 0.15 +
      0.3 * sit +
      0.38 * beg -
      0.38 * s.yawn +
      s.sniff * (0.6 + Math.sin(t * 19) * 0.04) -
      0.25 * s.roll +
      headStab;
    b[DB.neck].rotation.set(pitch * 0.4, yaw * 0.4, Math.sin(shakeW + 0.5) * 0.3 * s.shake);
    b[DB.head].rotation.set(
      pitch * 0.6,
      yaw * 0.6,
      Math.sin(t * 0.7) * 0.05 * idleSway +
        Math.sin(t * 4.2) * 0.1 * s.happy * awake * (1 - s.tilt) +
        sleep * 0.25 +
        0.42 * s.tilt +
        0.35 * s.scratch +
        0.2 * s.lean +
        Math.sin(shakeW + 1.1) * 0.5 * s.shake +
        Math.sin(t * 2) * 0.2 * s.roll,
    );

    /* ---------- 다리 ---------- */
    const paddle = (i: number) => Math.sin(t * 15 + i * 1.7) * 0.4 * s.lift;
    const legs = [
      { key: 'fl' as const, up: DB.flUpper, lo: DB.flLower, front: true, side: 1 },
      { key: 'fr' as const, up: DB.frUpper, lo: DB.frLower, front: true, side: -1 },
      { key: 'bl' as const, up: DB.blUpper, lo: DB.blLower, front: false, side: 1 },
      { key: 'br' as const, up: DB.brUpper, lo: DB.brLower, front: false, side: -1 },
    ];
    legs.forEach((leg, i) => {
      const g = legState(offs[leg.key]);
      const swing = g.ang * mv;
      const lift = g.lift * mv;
      let up: number;
      let lo: number;
      if (leg.front) {
        up = swing - lift * 0.12 - 1.32 * rest - 1.05 * s.bow - 1.2 * s.stretch * (1 - sit) + paddle(i);
        lo = lift * 0.95 - 0.05 * rest + 0.05 * s.bow;
        // 앉기: 몸이 들린 만큼 앞다리를 세로로 / 조르기: 앞발을 가슴 앞에 모음
        up += 0.5 * sit - 0.4 * beg + Math.sin(t * 6 + leg.side) * 0.12 * beg;
        lo += 1.35 * beg;
        // 앞발 주기 (오른앞발)
        if (leg.side === -1) {
          up -= 1.3 * s.paw;
          lo += (0.35 + Math.sin(t * 7) * 0.22) * s.paw;
        }
        // 발라당: 앞발을 가슴 쪽으로 오므림
        up += -0.6 * s.roll;
        lo += 1.2 * s.roll + Math.sin(t * 3 + i) * 0.1 * s.roll;
      } else {
        up = swing * 1.05 - lift * 0.1 - 1.0 * rest - 0.2 * s.bow + paddle(i);
        lo = -lift * 0.8 + 2.25 * rest + 0.1 * s.bow;
        // 앉기: 허벅지 앞으로, 정강이 접기
        up += -0.95 * sit + 0.35 * beg;
        lo += 1.95 * sit;
        // 기지개 뒷다리 쭉
        up += 0.15 * s.stretch * s.stretch;
        // 귀 긁기 (왼뒷발)
        if (leg.side === 1) {
          up += -1.15 * s.scratch;
          lo += (-1.2 + Math.sin(t * 24) * 0.35) * s.scratch;
        }
        up += -0.7 * s.roll;
        lo += 1.0 * s.roll + Math.sin(t * 3.3 + i) * 0.12 * s.roll;
      }
      b[leg.up].rotation.x = up;
      b[leg.lo].rotation.x = lo;
      b[leg.up].rotation.z = 0;
    });

    /* ---------- 꼬리 ---------- */
    const follow = Math.sin(gp - 1.2) * 0.12 * mv; // 걸음에 따라 늦게 따라오는 흔들림
    if (spec.tail === 'curl') {
      const wagSpeed = 9 + s.excited * 6 + s.lift * 4 + s.happy * 3 + beg * 4;
      const wagAmp =
        (0.22 + s.excited * 0.25 + s.happy * 0.15 + s.lift * 0.1 + beg * 0.15 + s.roll * 0.1) *
        (1 - sleep * 0.9) *
        (1 - s.lie * 0.5);
      b[DB.tail0].rotation.set(-0.35 * rest, 0, Math.sin(t * wagSpeed) * wagAmp + follow + Math.sin(shakeW - 1.5) * 0.5 * s.shake);
      b[DB.tail1].rotation.set(0, 0, Math.sin(t * wagSpeed - 0.7) * wagAmp * 0.35);
      b[DB.tail2].rotation.set(0.12 * rest, 0, Math.sin(t * wagSpeed - 1.3) * wagAmp * 0.2);
      b[DB.tail3].rotation.set(0, 0, 0);
    } else {
      const sway = Math.sin(t * (1.1 + s.excited * 1.5)) * (0.22 + s.excited * 0.12) * awake + follow;
      const raise = s.excited * 0.25 + s.happy * 0.15;
      const down = Math.max(rest, sit * 0.8);
      b[DB.tail0].rotation.set(1.05 * down - raise, sway * 0.6 + down * 0.5, sway * 0.4 + Math.sin(shakeW - 1.5) * 0.4 * s.shake);
      b[DB.tail1].rotation.set(0.55 * down - raise * 0.4, Math.sin(t * 1.1 - 0.8) * 0.18 * awake + down * 0.45, 0);
      b[DB.tail2].rotation.set(0.35 * down, Math.sin(t * 1.1 - 1.6) * 0.22 * awake + down * 0.35, 0);
      b[DB.tail3].rotation.set(-0.35 * (s.happy + s.excited * 0.5) + Math.sin(t * (2.4 + s.happy * 3)) * 0.18 * awake, down * 0.3, 0);
    }

    /* ---------- 귀: 스프링 ---------- */
    if (now >= s.twitchNext) {
      s.twitchNext = now + nextTwitchTime(0);
      if (awake > 0.5) s.ears[Math.random() < 0.5 ? 0 : 1].x.kick(-2.4);
    }
    // 몸을 털 때는 귀가 펄럭
    s.shakeKick -= dt;
    if (s.shake > 0.4 && s.shakeKick <= 0) {
      s.shakeKick = 0.11;
      s.ears.forEach((e, i) => e.z.kick((i === 0 ? 1 : -1) * (Math.random() * 3 + 2)));
    }
    rig.ears.forEach((ear, i) => {
      const earSpec = spec.face.ears[i];
      const spring = s.ears[i];
      const side = i === 0 ? 1 : -1;
      const tx =
        earSpec.rot[0] +
        s.excited * 0.12 -
        s.happy * 0.22 -
        rest * 0.35 -
        clamp(s.speed, 0, 2) * 0.12 +
        s.tilt * 0.12 -
        s.yawn * 0.35 -
        s.roll * 0.4 +
        Math.sin(t * 0.5 + i) * 0.015;
      const tz = earSpec.rot[2] - side * (s.happy * 0.12 + rest * 0.15 + s.yawn * 0.15 - s.tilt * 0.05);
      ear.rotation.x = spring.x.update(tx, dt);
      ear.rotation.z = spring.z.update(tz, dt);
    });

    /* ---------- 입: 헥헥 · 냠냠 · 하품 · 혀 날름 ---------- */
    const pantTarget = spec.pants ? awake * Math.max(s.happy, s.excited * 0.9, clamp(s.speed - 0.6, 0, 1) * 0.8, beg) : 0;
    s.pant = damp(s.pant, pantTarget * (1 - s.yawn), 3, dt);
    const chomp = s.chew * Math.abs(Math.sin(t * 12)) * 0.2;
    const yawnOpen = s.yawn * (spec.noseStyle === 'cat' ? 0.62 : 0.78);
    const jawOpen = Math.max(s.pant * (0.2 + Math.sin(t * 9) * 0.05), chomp, yawnOpen, s.lick * 0.14);
    rig.jaw.rotation.x = jawOpen;
    rig.mouth.visible = spec.noseStyle === 'dog' || jawOpen > 0.06;
    const tz0 = rig.tongue.userData.baseZ as number;
    rig.tongue.position.z = tz0 + s.pant * 0.028 + s.lick * 0.03 - s.yawn * 0.01;
    rig.tongue.position.y = -0.002 - s.pant * 0.012 + s.lick * 0.006;
    rig.tongue.rotation.x = s.pant * 0.35 - s.lick * 0.6 - s.yawn * 0.4;

    /* ---------- 눈꺼풀: 깜빡임 · 반달 눈 · 잠 · 하품 ---------- */
    const blink = s.blink.update(dt);
    const happyEyes = Math.max(s.happy * awake, s.scratch * 0.7, s.lean * 0.6);
    const closed = Math.max(sleep, blink, s.yawn * 0.95);
    const upperTarget = THREE.MathUtils.lerp(spec.lidOpen + happyEyes * 1.25 + s.lie * 0.3 - s.tilt * 0.15, 1.45, closed);
    const lowerTarget = THREE.MathUtils.lerp(0.32 - happyEyes * 0.55, -0.35, closed);
    const up = s.lidUpper.update(upperTarget, dt);
    const lo = s.lidLower.update(lowerTarget, dt);
    rig.eyes.forEach((eye) => {
      eye.upper.rotation.x = up;
      eye.lower.rotation.x = lo;
      const shut = up > 1.0;
      eye.glint.visible = !shut;
      eye.crease.visible = shut;
    });
  });

  return <primitive object={rig.body} />;
}
