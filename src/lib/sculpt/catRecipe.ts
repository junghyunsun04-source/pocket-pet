import * as THREE from 'three';
import type { SculptBone, SculptPrim, SculptRecipe, V3 } from './sculpt';
import { noise3 } from './sculpt';
import { DB } from './dogRecipe';

/* =====================================================================
 * 치즈냥 (오렌지 태비 아기 고양이) 조각 레시피
 *  - 강아지와 같은 뼈 순서(DB)를 써서 같은 애니메이션 코드를 공유
 *  - 날씬한 몸, 동그란 큰 머리, 짧은 주둥이, 뾰족한 귀, 길게 세운 꼬리(물음표 모양)
 *  - 털: 짧고 매끈, 볼·꼬리만 살짝 풍성
 *  - 무늬: 등·옆구리 줄무늬, 이마 M자, 다리·꼬리 고리 무늬, 흰 턱·가슴·배·양말
 * ===================================================================== */

const FX = 0.082;
const BX = 0.092;

const bones: SculptBone[] = [
  { name: 'root', pos: [0, 0, 0], parent: -1 },
  { name: 'hips', pos: [0, 0.44, -0.22], parent: DB.root },
  { name: 'spine', pos: [0, 0.45, -0.01], parent: DB.hips },
  { name: 'chest', pos: [0, 0.46, 0.16], parent: DB.spine },
  { name: 'neck', pos: [0, 0.56, 0.23], parent: DB.chest },
  { name: 'head', pos: [0, 0.75, 0.32], parent: DB.neck },
  { name: 'breath', pos: [0, 0.4, 0.0], parent: DB.spine },
  { name: 'flUpper', pos: [FX, 0.41, 0.19], parent: DB.chest },
  { name: 'flLower', pos: [FX, 0.235, 0.205], parent: DB.flUpper },
  { name: 'frUpper', pos: [-FX, 0.41, 0.19], parent: DB.chest },
  { name: 'frLower', pos: [-FX, 0.235, 0.205], parent: DB.frUpper },
  { name: 'blUpper', pos: [BX, 0.43, -0.25], parent: DB.hips },
  { name: 'blLower', pos: [BX, 0.2, -0.31], parent: DB.blUpper },
  { name: 'brUpper', pos: [-BX, 0.43, -0.25], parent: DB.hips },
  { name: 'brLower', pos: [-BX, 0.2, -0.31], parent: DB.brUpper },
  { name: 'tail0', pos: [0, 0.47, -0.36], parent: DB.hips },
  { name: 'tail1', pos: [0, 0.55, -0.5], parent: DB.tail0 },
  { name: 'tail2', pos: [0, 0.71, -0.565], parent: DB.tail1 },
  { name: 'tail3', pos: [0, 0.87, -0.55], parent: DB.tail2 },
];

const cone = (a: V3, b: V3, ra: number, rb: number, k: number, bone: number, boneB?: number, breath?: number): SculptPrim => ({
  kind: 'cone',
  a,
  b,
  ra,
  rb,
  k,
  bone,
  boneB,
  breath,
});
const ell = (a: V3, r: V3, k: number, bone: number, breath?: number): SculptPrim => ({ kind: 'ellipsoid', a, r, k, bone, breath });

function leg(x: number, front: boolean): SculptPrim[] {
  if (front) {
    const upper = x > 0 ? DB.flUpper : DB.frUpper;
    const lower = x > 0 ? DB.flLower : DB.frLower;
    return [
      ell([x * 0.88, 0.4, 0.19], [0.055, 0.085, 0.07], 0.045, DB.chest),
      cone([x, 0.41, 0.195], [x, 0.235, 0.205], 0.046, 0.034, 0.04, upper, lower),
      cone([x, 0.235, 0.205], [x, 0.05, 0.215], 0.031, 0.027, 0.02, lower),
      // 동그란 고양이 발
      ell([x, 0.028, 0.232], [0.036, 0.027, 0.044], 0.025, lower),
    ];
  }
  const upper = x > 0 ? DB.blUpper : DB.brUpper;
  const lower = x > 0 ? DB.blLower : DB.brLower;
  return [
    ell([x * 0.92, 0.38, -0.26], [0.068, 0.11, 0.09], 0.05, upper),
    cone([x, 0.43, -0.25], [x, 0.2, -0.31], 0.062, 0.034, 0.045, upper, lower),
    cone([x, 0.2, -0.31], [x, 0.05, -0.265], 0.03, 0.027, 0.02, lower),
    ell([x, 0.028, -0.245], [0.036, 0.027, 0.046], 0.025, lower),
  ];
}

const prims: SculptPrim[] = [
  // ---------- 몸통 (날씬, 허리 잘록) ----------
  cone([0, 0.44, -0.26], [0, 0.46, 0.15], 0.15, 0.155, 0, DB.hips, DB.chest, 0.3),
  ell([0, 0.39, -0.03], [0.13, 0.12, 0.24], 0.07, DB.spine, 0.55),
  ell([0, 0.44, 0.2], [0.13, 0.155, 0.12], 0.06, DB.chest, 0.4),
  ell([0, 0.45, -0.29], [0.14, 0.14, 0.12], 0.06, DB.hips),
  // ---------- 목 ----------
  cone([0, 0.52, 0.2], [0, 0.7, 0.3], 0.1, 0.085, 0.06, DB.neck, DB.head),
  // ---------- 머리 (동그랗고 큼) ----------
  ell([0, 0.78, 0.34], [0.148, 0.128, 0.13], 0.04, DB.head),
  // 볼 (털이 볼록한 고양이 볼)
  ell([0.068, 0.73, 0.39], [0.074, 0.058, 0.068], 0.04, DB.head),
  ell([-0.068, 0.73, 0.39], [0.074, 0.058, 0.068], 0.04, DB.head),
  // 짧은 주둥이 + 수염 패드
  ell([0.022, 0.722, 0.452], [0.034, 0.03, 0.032], 0.02, DB.head),
  ell([-0.022, 0.722, 0.452], [0.034, 0.03, 0.032], 0.02, DB.head),
  ell([0, 0.738, 0.455], [0.022, 0.024, 0.03], 0.02, DB.head),
  // 작은 턱
  ell([0, 0.694, 0.43], [0.034, 0.02, 0.03], 0.02, DB.head),
  // ---------- 다리 ----------
  ...leg(FX, true),
  ...leg(-FX, true),
  ...leg(BX, false),
  ...leg(-BX, false),
  // ---------- 꼬리 (위로 세운 물음표 꼬리) ----------
  cone([0, 0.47, -0.34], [0, 0.55, -0.5], 0.036, 0.033, 0.03, DB.tail0, DB.tail1),
  cone([0, 0.55, -0.5], [0, 0.71, -0.565], 0.033, 0.031, 0.015, DB.tail1, DB.tail2),
  cone([0, 0.71, -0.565], [0, 0.87, -0.55], 0.031, 0.028, 0.015, DB.tail2, DB.tail3),
  cone([0, 0.87, -0.55], [0, 0.95, -0.49], 0.028, 0.02, 0.015, DB.tail3),
];

/* ---------- 털 색 (오렌지 태비 + 흰 턱받이) ---------- */
const ORANGE = new THREE.Color('#E39A52');
const ORANGE_LIGHT = new THREE.Color('#F2B878');
const STRIPE = new THREE.Color('#C2702F');
const WHITE = new THREE.Color('#FBF4EA');
const WHITE_WARM = new THREE.Color('#F4E6D3');
const tmpA = new THREE.Color();
const ss = THREE.MathUtils.smoothstep;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

function catColor(p: THREE.Vector3, n: THREE.Vector3, out: THREE.Color) {
  const { x, y, z } = p;
  const ax = Math.abs(x);
  const inHead = ss(y, 0.62, 0.68) * ss(z, 0.24, 0.3);
  const nz = noise3(x * 8, y * 8, z * 8) * 0.6 + noise3(x * 18, y * 18, z * 18) * 0.4;

  // ---------- 흰 부분 ----------
  let white = 0;
  // 주둥이·턱 (코 아래)
  white = Math.max(white, inHead * ss(z, 0.43, 0.46) * (1 - ss(y, 0.735, 0.75)));
  white = Math.max(white, inHead * ss(-n.y, 0.2, 0.6) * ss(z, 0.36, 0.42) * (1 - ss(y, 0.72, 0.74)));
  // 목 앞 · 가슴 (턱받이)
  white = Math.max(white, ss(n.z, 0.1, 0.5) * ss(z, 0.14, 0.22) * ss(y, 0.3, 0.38) * (1 - ss(y, 0.64, 0.7)) * (1 - ss(ax, 0.07, 0.12)));
  // 배
  white = Math.max(white, ss(-n.y, 0.25, 0.6) * (1 - ss(y, 0.36, 0.44)) * ss(z, -0.26, -0.16) * (1 - ss(z, 0.16, 0.22)));
  // 양말
  white = Math.max(white, (1 - ss(y, 0.05, 0.1)) * 0.95);

  // ---------- 줄무늬 ----------
  let stripe = 0;
  // 등·옆구리: 몸 길이 방향으로 반복, 노이즈로 구불구불, 등쪽에서 진하고 배쪽으로 사라짐
  if (y > 0.28 && z < 0.24 && z > -0.4) {
    const s = Math.sin(z * 34 + nz * 2.6 + ax * 6);
    stripe = Math.max(stripe, ss(s, 0.25, 0.75) * ss(n.y, -0.35, 0.2) * 0.9);
  }
  // 등 가운데 진한 줄
  stripe = Math.max(stripe, ss(n.y, 0.7, 0.95) * (1 - ss(ax, 0.015, 0.04)) * ss(y, 0.5, 0.56) * 0.8);
  // 다리 고리 무늬 (바깥쪽)
  if (y < 0.36) {
    const s = Math.sin(y * 52 + nz);
    const outward = Math.sign(x || 1) * n.x;
    stripe = Math.max(stripe, ss(s, 0.35, 0.8) * ss(outward, -0.2, 0.4) * ss(y, 0.08, 0.14) * 0.8);
  }
  // 이마 M 자 (세로 줄 3~4개)
  if (inHead > 0.5 && y > 0.8 && z > 0.36) {
    const s = Math.cos(x * 70);
    stripe = Math.max(stripe, ss(s, 0.3, 0.85) * ss(y, 0.8, 0.84) * (1 - ss(ax, 0.06, 0.08)) * 0.85);
  }
  // 볼 옆 줄
  if (inHead > 0.5 && ax > 0.09 && y > 0.72 && y < 0.8) {
    stripe = Math.max(stripe, ss(Math.sin(y * 90 + 1), 0.4, 0.9) * 0.6);
  }
  // 꼬리 고리
  if (z < -0.34) {
    const along = y + (-z - 0.34) * 0.6;
    stripe = Math.max(stripe, ss(Math.sin(along * 40), 0.2, 0.7) * 0.85);
  }

  out.copy(ORANGE).lerp(ORANGE_LIGHT, clamp01(nz * 0.9 - 0.15));
  // 배·볼 쪽은 살짝 밝게
  out.lerp(ORANGE_LIGHT, clamp01(ss(-n.y, 0.0, 0.5) * 0.5));
  out.lerp(STRIPE, clamp01(stripe * (1 - white)));
  tmpA.copy(WHITE).lerp(WHITE_WARM, clamp01(nz - 0.3));
  out.lerp(tmpA, clamp01(white));
  out.multiplyScalar(0.97 + nz * 0.05);
}

/* ---------- 털 길이 (고양이는 짧고 매끈) ---------- */
function catFur(p: THREE.Vector3): number {
  const { x, y, z } = p;
  let f = 0.85;
  const face = ss(y, 0.66, 0.7) * ss(z, 0.4, 0.44);
  f = Math.min(f, 1 - face * 0.75);
  for (const e of CAT_FACE.eyes) {
    const d = Math.hypot(x - e[0], y - e[1], z - e[2]);
    f = Math.min(f, ss(d, CAT_FACE.eyeRadius * 1.15, CAT_FACE.eyeRadius * 2.0));
  }
  const nd = Math.hypot(x - CAT_FACE.nose[0], y - CAT_FACE.nose[1], z - CAT_FACE.nose[2]);
  f = Math.min(f, ss(nd, 0.018, 0.04));
  f = Math.min(f, 0.35 + ss(y, 0.035, 0.1) * 0.65);
  // 볼 털 · 꼬리 · 가슴 털은 살짝 풍성
  const cheek = Math.abs(x) > 0.1 && y > 0.68 && y < 0.78 && z > 0.3 ? 0.35 : 0;
  const chest = ss(z, 0.16, 0.24) * ss(y, 0.4, 0.5) * (1 - ss(y, 0.62, 0.68)) * 0.25;
  const tail = z < -0.36 ? 0.35 : 0;
  return Math.max(0, Math.min(1.4, f * (1 + cheek + chest + tail)));
}

export const CAT_FACE = {
  eyes: [
    [0.058, 0.795, 0.444],
    [-0.058, 0.795, 0.444],
  ] as V3[],
  eyeRadius: 0.029,
  nose: [0, 0.752, 0.488] as V3,
  jawPivot: [0, 0.712, 0.43] as V3,
  ears: [
    { pos: [0.082, 0.88, 0.3] as V3, rot: [-0.12, 0, -0.26] as V3 },
    { pos: [-0.082, 0.88, 0.3] as V3, rot: [-0.12, 0, 0.26] as V3 },
  ],
};

export const CAT_RECIPE: SculptRecipe = {
  prims,
  bones,
  breathBone: DB.breath,
  bounds: { min: [-0.24, -0.02, -0.66], max: [0.24, 1.0, 0.56] },
  voxel: 0.0105,
  color: catColor,
  fur: catFur,
};
