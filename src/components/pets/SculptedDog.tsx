import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { PetAnimDriver, PetAnimDriverRef } from '../../types/pet';
import { createAnimDriver } from '../../types/pet';
import { buildSculpt, createSkeleton } from '../../lib/sculpt/sculpt';
import { DB, DOG_FACE, DOG_RECIPE } from '../../lib/sculpt/dogRecipe';
import { FUR_LAYER, createFurShellMaterial } from '../../lib/sculpt/furMaterial';
import { EarSpring, Spring1D, nextTwitchTime } from '../../lib/earSpring';

/* =====================================================================
 * 고퀄리티 시바견 (조각 메시 + 스켈레톤 + 셸 털)
 *  - 이음새 없는 하나의 몸(Surface Nets) + 뼈 19개 스키닝
 *  - 털: 10장 셸 + 부위별 털 길이 + 시바 털 무늬(우라지로·마로마유·안장)
 *  - 실사형 눈: 홍채·동공·젖은 각막·눈꺼풀(깜빡임/반달 눈/잠)
 *  - 젖은 코, 아래턱·혀 (기분 좋으면 헥헥)
 *  - 귀: 두툼한 삼각 귀 + 스프링 물리
 * ===================================================================== */

const SHELLS = 12;
const FUR_LENGTH = 0.017;
const FUR_DENSITY = 210;

const COAT = '#C8733A';
const CREAM = '#F4E4CC';

function headLocal(p: [number, number, number]): THREE.Vector3 {
  const h = DOG_RECIPE.bones[DB.head].pos;
  return new THREE.Vector3(p[0] - h[0], p[1] - h[1], p[2] - h[2]);
}

/* ---------- 귀 지오메트리: 두툼하고 끝이 둥근 삼각형 + 오목하게 휨 ---------- */
function createEarGeometry(width: number, height: number, depth: number, cup: number): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const w = width / 2;
  s.moveTo(-w, 0);
  s.quadraticCurveTo(-w * 0.9, height * 0.55, -w * 0.18, height * 0.94);
  s.quadraticCurveTo(0, height * 1.04, w * 0.18, height * 0.94);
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

function buildEye(parent: THREE.Object3D, worldPos: [number, number, number], side: 1 | -1, mats: DogMaterials): EyeRig {
  const r = DOG_FACE.eyeRadius;
  const g = new THREE.Group();
  g.position.copy(headLocal(worldPos));
  // 아몬드형 + 살짝 바깥·위로 향함
  g.rotation.set(-0.08, side * 0.42, side * -0.12);
  g.scale.set(1.18, 0.86, 1);
  parent.add(g);

  const sphere = new THREE.SphereGeometry(1, 32, 24);
  // 검은 눈테두리 (아이라인)
  const rim = new THREE.Mesh(sphere, mats.eyeRim);
  rim.scale.setScalar(r * 1.14);
  rim.position.z = -r * 0.06;
  g.add(rim);
  // 홍채 (짙은 갈색)
  const iris = new THREE.Mesh(sphere, mats.iris);
  iris.scale.set(r, r, r * 0.9);
  g.add(iris);
  // 동공
  const pupil = new THREE.Mesh(sphere, mats.pupil);
  pupil.scale.set(r * 0.52, r * 0.52, r * 0.3);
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

function createDogMaterials() {
  return {
    body: new THREE.MeshPhysicalMaterial({
      vertexColors: true,
      roughness: 0.9,
      metalness: 0,
      sheen: 0.7,
      sheenRoughness: 0.65,
      sheenColor: new THREE.Color('#FFE2BF'),
    }),
    shells: Array.from({ length: SHELLS }, (_, i) =>
      createFurShellMaterial({ shell: (i + 1) / SHELLS, length: FUR_LENGTH, density: FUR_DENSITY }),
    ),
    earOuter: new THREE.MeshPhysicalMaterial({
      color: COAT,
      roughness: 0.85,
      sheen: 0.8,
      sheenRoughness: 0.6,
      sheenColor: new THREE.Color('#FFD7A8'),
    }),
    earInner: new THREE.MeshStandardMaterial({ color: '#F0CDB4', roughness: 0.95 }),
    eyeRim: new THREE.MeshStandardMaterial({ color: '#1A110D', roughness: 0.6 }),
    iris: new THREE.MeshStandardMaterial({ color: '#3B2214', roughness: 0.35 }),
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
      color: '#C27034',
      roughness: 0.95,
      sheen: 0.7,
      sheenRoughness: 0.6,
      sheenColor: new THREE.Color('#FFD7A8'),
    }),
    nose: new THREE.MeshPhysicalMaterial({
      color: '#141012',
      roughness: 0.45,
      clearcoat: 0.9,
      clearcoatRoughness: 0.28,
    }),
    nostril: new THREE.MeshStandardMaterial({ color: '#020102', roughness: 0.8 }),
    lip: new THREE.MeshStandardMaterial({ color: '#2B1A14', roughness: 0.7 }),
    jaw: new THREE.MeshPhysicalMaterial({
      color: CREAM,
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
  dispose: () => void;
}

function buildDog(): DogRig {
  const sculpt = buildSculpt('shiba-v1', DOG_RECIPE);
  const mats = createDogMaterials();
  const { bones, skeleton, root } = createSkeleton(DOG_RECIPE);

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
  const eyes = DOG_FACE.eyes.map((p, i) => buildEye(head, p, i === 0 ? 1 : -1, mats));

  // ---------- 코 ----------
  const nose = new THREE.Group();
  nose.position.copy(headLocal(DOG_FACE.nose));
  head.add(nose);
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
  // 인중
  // (인중 선은 코 밑에 맺힌 물방울처럼 보여 제거)

  // ---------- 입선 ----------
  [1, -1].forEach((side) => {
    const curve = new THREE.CatmullRomCurve3(
      [
        [0, 0.769, 0.632],
        [side * 0.03, 0.766, 0.613],
        [side * 0.058, 0.772, 0.58],
        [side * 0.072, 0.784, 0.545],
      ].map((q) => headLocal(q as [number, number, number])),
    );
    const lip = new THREE.Mesh(new THREE.TubeGeometry(curve, 20, 0.0034, 6, false), mats.lip);
    head.add(lip);
  });

  // ---------- 입 안 + 아래턱 + 혀 ----------
  const mouth = new THREE.Mesh(sphere, mats.mouth);
  mouth.scale.set(0.046, 0.012, 0.06);
  mouth.position.copy(headLocal([0, 0.77, 0.578]));
  head.add(mouth);

  const jaw = new THREE.Group();
  jaw.position.copy(headLocal(DOG_FACE.jawPivot));
  head.add(jaw);
  const lowerJaw = new THREE.Mesh(sphere, mats.jaw);
  lowerJaw.scale.set(0.05, 0.02, 0.07);
  lowerJaw.position.set(0, -0.011, 0.07);
  jaw.add(lowerJaw);
  const tongue = new THREE.Mesh(sphere, mats.tongue);
  tongue.scale.set(0.03, 0.007, 0.05);
  tongue.position.set(0, -0.002, 0.07);
  jaw.add(tongue);

  // ---------- 귀 ----------
  const earGeo = createEarGeometry(0.1, 0.118, 0.014, 0.018);
  const innerGeo = createEarGeometry(0.06, 0.08, 0.004, 0.012);
  const ears = DOG_FACE.ears.map((e) => {
    const pivot = new THREE.Group();
    pivot.position.copy(headLocal(e.pos));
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
export function SculptedDog({ lifted, driver }: { lifted: boolean; driver?: PetAnimDriverRef }) {
  const rig = useMemo(buildDog, []);
  useEffect(() => () => rig.dispose(), [rig]);

  const fallbackDriver = useRef<PetAnimDriver>(createAnimDriver());
  const liftedRef = useRef(lifted);
  liftedRef.current = lifted;

  const st = useRef({
    phase: Math.random() * 10,
    lift: 0,
    sleep: 0,
    happy: 0,
    run: 0,
    chew: 0,
    lie: 0,
    bow: 0,
    excited: 0,
    yaw: 0,
    pitch: 0,
    gaitPhase: 0,
    pant: 0,
    blinkNext: 1.5 + Math.random() * 2,
    blinkStart: -1,
    twitchNext: 5,
    ears: DOG_FACE.ears.map((e) => new EarSpring(e.rot[0], e.rot[2])),
    lidUpper: new Spring1D(-1.0, 260, 0.9),
    lidLower: new Spring1D(0.32, 260, 0.9),
  });

  useFrame(({ clock }, delta) => {
    const d = (driver ?? fallbackDriver).current;
    const s = st.current;
    const dt = Math.max(0, Math.min(delta, 0.1));
    const t = clock.elapsedTime + s.phase;
    const now = clock.elapsedTime;
    const damp = THREE.MathUtils.damp;
    const b = rig.bones;

    s.lift = damp(s.lift, liftedRef.current ? 1 : 0, 8, dt);
    s.sleep = damp(s.sleep, d.sleep, 2.4, dt);
    s.happy = damp(s.happy, d.happy, 8, dt);
    s.run = damp(s.run, d.run, 9, dt);
    s.chew = damp(s.chew, d.chew, 9, dt);
    s.lie = damp(s.lie, d.lie, 3, dt);
    s.bow = damp(s.bow, d.bow, 6, dt);
    s.excited = damp(s.excited, d.excited, 4, dt);
    s.yaw = damp(s.yaw, THREE.MathUtils.clamp(d.lookYaw, -0.9, 0.9), 6, dt);
    s.pitch = damp(s.pitch, THREE.MathUtils.clamp(d.lookPitch, -0.5, 0.8), 10, dt);

    const sleep = s.sleep;
    const awake = 1 - sleep;
    const rest = Math.max(sleep, s.lie);
    const gaitSpeed = d.gait || 18;
    s.gaitPhase += dt * gaitSpeed;
    const gp = s.gaitPhase;
    const amp = THREE.MathUtils.clamp(gaitSpeed / 18, 0.55, 1) * s.run;

    /* ---------- 몸통: 엎드리기 · 플레이 바우 · 걸음 들썩임 ---------- */
    const bob = Math.abs(Math.sin(gp)) * 0.022 * amp;
    b[DB.root].position.y = -0.3 * rest - 0.03 * s.bow + bob - s.lift * 0.0;
    b[DB.root].rotation.x = 0.24 * s.bow;
    b[DB.root].rotation.z = sleep * 0.05;
    b[DB.hips].rotation.y = Math.sin(gp) * 0.05 * amp + sleep * 0.18;
    b[DB.chest].rotation.z = Math.sin(gp) * 0.04 * amp;
    b[DB.chest].rotation.x = -0.05 * s.bow;

    /* ---------- 숨쉬기 ---------- */
    const breathSpeed = 2.4 * (1 - 0.5 * sleep) + s.pant * 4;
    const breath = Math.sin(t * breathSpeed) * (1 + sleep * 0.6);
    b[DB.breath].scale.set(1 + breath * 0.022, 1 + breath * 0.03, 1 + breath * 0.01);

    /* ---------- 목·머리: 시선, 냠냠, 잠잘 때 ---------- */
    const idleSway = (1 - s.chew) * awake;
    const yaw = s.yaw * awake + Math.sin(t * 0.45) * 0.1 * idleSway + sleep * 0.35;
    const pitch =
      s.pitch +
      Math.sin(t * 0.9 + 1.3) * 0.03 * idleSway +
      s.chew * (0.5 + Math.sin(t * 13) * 0.06) +
      sleep * 0.55 +
      s.lie * 0.1 -
      s.bow * 0.35 -
      s.lift * 0.15 -
      s.run * 0.06;
    b[DB.neck].rotation.set(pitch * 0.4, yaw * 0.4, 0);
    b[DB.head].rotation.set(
      pitch * 0.6,
      yaw * 0.6,
      Math.sin(t * 0.7) * 0.05 * idleSway + Math.sin(t * 4.2) * 0.12 * s.happy * awake + sleep * 0.25,
    );

    /* ---------- 다리 ---------- */
    const paddle = (i: number) => Math.sin(t * 15 + i * 1.7) * 0.4 * s.lift;
    const legs = [
      { up: DB.flUpper, lo: DB.flLower, front: true, ph: 0 },
      { up: DB.frUpper, lo: DB.frLower, front: true, ph: Math.PI },
      { up: DB.blUpper, lo: DB.blLower, front: false, ph: Math.PI },
      { up: DB.brUpper, lo: DB.brLower, front: false, ph: 0 },
    ];
    legs.forEach((leg, i) => {
      const swing = Math.sin(gp + leg.ph);
      const lift = Math.max(0, Math.sin(gp + leg.ph + Math.PI / 2));
      if (leg.front) {
        b[leg.up].rotation.x = swing * 0.42 * amp - 1.32 * rest - 1.05 * s.bow + paddle(i);
        b[leg.lo].rotation.x = lift * 0.75 * amp - 0.05 * rest + 0.05 * s.bow;
      } else {
        b[leg.up].rotation.x = -swing * 0.4 * amp - 1.0 * rest - 0.2 * s.bow + paddle(i);
        b[leg.lo].rotation.x = -lift * 0.6 * amp + 2.25 * rest + 0.1 * s.bow;
      }
    });

    /* ---------- 꼬리: 말린 꼬리 전체가 좌우로 살랑 ---------- */
    const wagSpeed = 9 + s.excited * 6 + s.lift * 4 + s.happy * 3;
    const wagAmp = (0.22 + s.excited * 0.25 + s.happy * 0.15 + s.lift * 0.1) * (1 - sleep * 0.9) * (1 - s.lie * 0.5);
    b[DB.tail0].rotation.set(-0.35 * rest, 0, Math.sin(t * wagSpeed) * wagAmp);
    b[DB.tail1].rotation.set(0, 0, Math.sin(t * wagSpeed - 0.7) * wagAmp * 0.35);
    b[DB.tail2].rotation.set(0.12 * rest, 0, Math.sin(t * wagSpeed - 1.3) * wagAmp * 0.2);
    b[DB.tail3].rotation.set(0, 0, 0);

    /* ---------- 귀: 스프링 ---------- */
    if (now >= s.twitchNext) {
      s.twitchNext = nextTwitchTime(now);
      if (awake > 0.5) s.ears[Math.random() < 0.5 ? 0 : 1].x.kick(-2.4);
    }
    rig.ears.forEach((ear, i) => {
      const spec = DOG_FACE.ears[i];
      const spring = s.ears[i];
      const side = i === 0 ? 1 : -1;
      // 신나면 앞으로 쫑긋, 기분 좋게 반길 땐 뒤로 살짝 눕힘, 쉬거나 달릴 땐 뒤로
      const tx = spec.rot[0] + s.excited * 0.12 - s.happy * 0.22 - rest * 0.35 - s.run * 0.3 + Math.sin(t * 0.5 + i) * 0.015;
      const tz = spec.rot[2] - side * (s.happy * 0.12 + rest * 0.15);
      ear.rotation.x = spring.x.update(tx, dt);
      ear.rotation.z = spring.z.update(tz, dt);
    });

    /* ---------- 입: 기분 좋거나 신나면 헥헥 ---------- */
    const pantTarget = awake * Math.max(s.happy, s.excited * 0.9, s.run * 0.8);
    s.pant = damp(s.pant, pantTarget, 3, dt);
    const chomp = s.chew * Math.abs(Math.sin(t * 12)) * 0.2;
    rig.jaw.rotation.x = s.pant * (0.2 + Math.sin(t * 9) * 0.05) + chomp;
    rig.tongue.position.z = 0.07 + s.pant * 0.028;
    rig.tongue.position.y = -0.002 - s.pant * 0.012;
    rig.tongue.rotation.x = s.pant * 0.35;

    /* ---------- 눈꺼풀: 깜빡임 · 반달 눈 · 잠 ---------- */
    let blink = 0;
    if (s.blinkStart < 0 && now >= s.blinkNext) s.blinkStart = now;
    if (s.blinkStart >= 0) {
      const p = (now - s.blinkStart) / 0.16;
      if (p >= 1) {
        s.blinkStart = -1;
        s.blinkNext = now + 2 + Math.random() * 4 + (Math.random() < 0.2 ? -1.7 : 0);
      } else {
        blink = Math.sin(p * Math.PI);
      }
    }
    const happyEyes = s.happy * awake;
    const closed = Math.max(sleep, blink);
    // 위 눈꺼풀: -1.0(뜸) → 1.45(감음), 반달 눈이면 반쯤
    const upperTarget = THREE.MathUtils.lerp(-1.0 + happyEyes * 1.25 + s.lie * 0.3, 1.45, closed);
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
