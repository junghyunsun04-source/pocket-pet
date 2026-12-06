import * as THREE from 'three';
import type { SculptBone, SculptPrim, SculptRecipe, V3 } from './sculpt';
import { noise3 } from './sculpt';

/* =====================================================================
 * 시바견 강아지 조각 레시피
 *  좌표: 정면 +Z, 바닥 y=0, 머리 꼭대기 약 1.0 (귀 포함 1.08)
 *  비율: 실제 시바 강아지 사진을 참고해 다리는 조금 길게, 주둥이는 뚜렷하게,
 *       머리는 몸에 비해 약간 크게(아기 느낌)
 * ===================================================================== */

/** 뼈 인덱스 */
export const DB = {
  root: 0,
  hips: 1,
  spine: 2,
  chest: 3,
  neck: 4,
  head: 5,
  breath: 6,
  flUpper: 7,
  flLower: 8,
  frUpper: 9,
  frLower: 10,
  blUpper: 11,
  blLower: 12,
  brUpper: 13,
  brLower: 14,
  tail0: 15,
  tail1: 16,
  tail2: 17,
  tail3: 18,
} as const;

const FX = 0.1; // 앞다리 좌우 간격
const BX = 0.112; // 뒷다리 좌우 간격

const bones: SculptBone[] = [
  { name: 'root', pos: [0, 0, 0], parent: -1 },
  { name: 'hips', pos: [0, 0.5, -0.26], parent: DB.root },
  { name: 'spine', pos: [0, 0.52, -0.02], parent: DB.hips },
  { name: 'chest', pos: [0, 0.53, 0.2], parent: DB.spine },
  { name: 'neck', pos: [0, 0.64, 0.3], parent: DB.chest },
  { name: 'head', pos: [0, 0.84, 0.4], parent: DB.neck },
  { name: 'breath', pos: [0, 0.46, 0.04], parent: DB.spine },
  { name: 'flUpper', pos: [FX, 0.47, 0.23], parent: DB.chest },
  { name: 'flLower', pos: [FX, 0.28, 0.255], parent: DB.flUpper },
  { name: 'frUpper', pos: [-FX, 0.47, 0.23], parent: DB.chest },
  { name: 'frLower', pos: [-FX, 0.28, 0.255], parent: DB.frUpper },
  { name: 'blUpper', pos: [BX, 0.5, -0.29], parent: DB.hips },
  { name: 'blLower', pos: [BX, 0.24, -0.355], parent: DB.blUpper },
  { name: 'brUpper', pos: [-BX, 0.5, -0.29], parent: DB.hips },
  { name: 'brLower', pos: [-BX, 0.24, -0.355], parent: DB.brUpper },
  { name: 'tail0', pos: [0, 0.62, -0.44], parent: DB.hips },
  { name: 'tail1', pos: [0, 0.735, -0.505], parent: DB.tail0 },
  { name: 'tail2', pos: [0, 0.845, -0.455], parent: DB.tail1 },
  { name: 'tail3', pos: [0, 0.875, -0.355], parent: DB.tail2 },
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
    const upper = front ? (x > 0 ? DB.flUpper : DB.frUpper) : 0;
    const lower = x > 0 ? DB.flLower : DB.frLower;
    return [
      // 어깨 근육
      ell([x * 0.9, 0.45, 0.24], [0.07, 0.1, 0.085], 0.05, DB.chest),
      // 위팔 → 팔꿈치
      cone([x, 0.46, 0.235], [x, 0.28, 0.255], 0.06, 0.044, 0.05, upper, lower),
      // 아래팔 → 발목
      cone([x, 0.28, 0.255], [x, 0.065, 0.265], 0.04, 0.034, 0.025, lower),
      // 발
      ell([x, 0.034, 0.29], [0.044, 0.033, 0.058], 0.03, lower),
    ];
  }
  const upper = x > 0 ? DB.blUpper : DB.brUpper;
  const lower = x > 0 ? DB.blLower : DB.brLower;
  return [
    // 허벅지 (둥근 근육)
    ell([x * 0.95, 0.44, -0.3], [0.08, 0.13, 0.1], 0.06, upper),
    cone([x, 0.5, -0.29], [x, 0.24, -0.355], 0.075, 0.042, 0.05, upper, lower),
    // 정강이 → 발목 (뒤로 꺾인 hock)
    cone([x, 0.24, -0.355], [x, 0.065, -0.315], 0.037, 0.033, 0.025, lower),
    ell([x, 0.034, -0.29], [0.044, 0.033, 0.058], 0.03, lower),
  ];
}

const prims: SculptPrim[] = [
  // ---------- 몸통 ----------
  cone([0, 0.5, -0.3], [0, 0.53, 0.19], 0.19, 0.205, 0, DB.hips, DB.chest, 0.3),
  ell([0, 0.445, -0.03], [0.165, 0.15, 0.29], 0.07, DB.spine, 0.55),
  ell([0, 0.5, 0.26], [0.165, 0.2, 0.15], 0.07, DB.chest, 0.4),
  ell([0, 0.53, -0.33], [0.165, 0.16, 0.14], 0.06, DB.hips),
  // ---------- 목 ----------
  cone([0, 0.6, 0.25], [0, 0.79, 0.37], 0.125, 0.1, 0.07, DB.neck, DB.head),
  // ---------- 머리 ----------
  ell([0, 0.865, 0.405], [0.152, 0.14, 0.15], 0.05, DB.head),
  // 볼살 (시바 특유의 통통한 볼)
  ell([0.08, 0.81, 0.455], [0.078, 0.066, 0.085], 0.045, DB.head),
  ell([-0.08, 0.81, 0.455], [0.078, 0.066, 0.085], 0.045, DB.head),
  // 이마→주둥이로 이어지는 stop
  cone([0, 0.845, 0.5], [0, 0.812, 0.632], 0.066, 0.041, 0.045, DB.head),
  // 윗입술(주둥이 아래 볼록)
  ell([0, 0.785, 0.56], [0.058, 0.03, 0.07], 0.03, DB.head),
  // ---------- 다리 ----------
  ...leg(FX, true),
  ...leg(-FX, true),
  ...leg(BX, false),
  ...leg(-BX, false),
  // ---------- 꼬리 (등 위로 돌돌 말린 시바 꼬리) ----------
  cone([0, 0.6, -0.43], [0, 0.735, -0.505], 0.05, 0.056, 0.035, DB.tail0, DB.tail1),
  cone([0, 0.735, -0.505], [0, 0.845, -0.455], 0.056, 0.05, 0.02, DB.tail1, DB.tail2),
  cone([0, 0.845, -0.455], [0, 0.875, -0.355], 0.05, 0.042, 0.02, DB.tail2, DB.tail3),
  cone([0, 0.875, -0.355], [0, 0.825, -0.285], 0.042, 0.026, 0.02, DB.tail3),
];

/* ---------- 털 색 (시바 아카/레드 + 우라지로) ---------- */
const RED = new THREE.Color('#C8733A');
const RED_LIGHT = new THREE.Color('#DB8D4E');
const SADDLE = new THREE.Color('#A75A27');
const CREAM = new THREE.Color('#F4E4CC');
const CREAM_WARM = new THREE.Color('#EED4B2');
const tmpA = new THREE.Color();
const ss = THREE.MathUtils.smoothstep;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** 눈 위 크림색 점(마로마유) 위치 */
export const DOG_BROWS: V3[] = [
  [0.05, 0.915, 0.535],
  [-0.05, 0.915, 0.535],
];

function dogColor(p: THREE.Vector3, n: THREE.Vector3, out: THREE.Color) {
  const { x, y, z } = p;
  const ax = Math.abs(x);
  const inHead = ss(y, 0.68, 0.74) * ss(z, 0.28, 0.34);

  let cream = 0;
  // 주둥이·입가
  cream = Math.max(cream, inHead * ss(z, 0.5, 0.56) * (1 - ss(y, 0.835, 0.87)));
  // 아래 볼 (눈 아래 ~ 턱)
  cream = Math.max(cream, inHead * ss(z, 0.4, 0.47) * (1 - ss(y, 0.8, 0.835)) * ss(ax, 0.02, 0.05));
  // 턱 아래·목 앞·가슴 (앞을 향한 면)
  cream = Math.max(cream, ss(n.z, 0.05, 0.45) * ss(z, 0.2, 0.3) * ss(y, 0.44, 0.52) * (1 - ss(y, 0.74, 0.79)) * (1 - ss(ax, 0.1, 0.15)));
  cream = Math.max(cream, ss(-n.y, 0.15, 0.5) * ss(z, 0.22, 0.4) * ss(y, 0.55, 0.62)); // 턱 밑
  // 배
  cream = Math.max(cream, ss(-n.y, 0.2, 0.55) * (1 - ss(y, 0.42, 0.52)) * ss(z, -0.3, -0.2));
  // 다리 안쪽
  const inward = -Math.sign(x || 1) * n.x;
  cream = Math.max(cream, (1 - ss(y, 0.34, 0.42)) * ss(inward, 0.35, 0.75) * 0.9);
  // 앞다리 뒤쪽·뒷다리 뒤쪽(바지)은 살짝 크림
  cream = Math.max(cream, (1 - ss(y, 0.3, 0.4)) * ss(-n.z, 0.55, 0.9) * 0.7);
  // 양말 (발목 아래)
  cream = Math.max(cream, (1 - ss(y, 0.07, 0.13)) * 0.9);
  // 꼬리 안쪽 (말린 꼬리의 안쪽 면)
  if (z < -0.26 && y > 0.58) {
    const cx = 0;
    const cy = 0.76;
    const cz = -0.4;
    const len = Math.hypot(cx - x, cy - y, cz - z) || 1;
    const toCenter = ((cx - x) * n.x + (cy - y) * n.y + (cz - z) * n.z) / len;
    cream = Math.max(cream, ss(toCenter, 0.05, 0.5));
  }
  // 마로마유 (눈썹 점)
  for (const b of DOG_BROWS) {
    const d = Math.hypot(x - b[0], y - b[1], z - b[2]);
    cream = Math.max(cream, 1 - ss(d, 0.012, 0.02));
  }

  // 등쪽 짙은 안장 무늬
  const saddle = ss(n.y, 0.45, 0.85) * ss(y, 0.6, 0.68) * ss(z, -0.36, -0.28) * (1 - ss(z, 0.22, 0.3));
  const tailTop = z < -0.3 && y > 0.7 ? ss(n.y, 0.2, 0.7) * 0.7 : 0;
  const forehead = inHead * ss(y, 0.92, 0.98) * 0.5;

  // 자연스러운 얼룩 변화
  // (고주파 무늬는 자글자글한 노이즈처럼 보여서 부드러운 저주파만 사용)
  const nz = noise3(x * 7, y * 7, z * 7) * 0.55 + noise3(x * 16, y * 16, z * 16) * 0.45;

  out.copy(RED).lerp(RED_LIGHT, clamp01(nz * 0.8 - 0.1));
  out.lerp(SADDLE, clamp01(Math.max(saddle, tailTop, forehead) * 0.75));
  tmpA.copy(CREAM).lerp(CREAM_WARM, clamp01(nz - 0.2));
  out.lerp(tmpA, clamp01(cream));
  // 털끝 밝기 변화
  out.multiplyScalar(0.96 + nz * 0.06);
}

/* ---------- 털 길이 (얼굴은 짧고, 목 주변·꼬리는 풍성) ---------- */
function dogFur(p: THREE.Vector3): number {
  const { x, y, z } = p;
  let f = 1;
  // 얼굴 앞쪽은 짧은 털
  const face = ss(y, 0.72, 0.78) * ss(z, 0.44, 0.5);
  f = Math.min(f, 1 - face * 0.7);
  // 눈 주변·코 주변은 털 없음 (눈알이 털에 묻히지 않도록)
  for (const e of DOG_FACE.eyes) {
    const d = Math.hypot(x - e[0], y - e[1], z - e[2]);
    f = Math.min(f, ss(d, DOG_FACE.eyeRadius * 1.2, DOG_FACE.eyeRadius * 2.3));
  }
  const nd = Math.hypot(x - DOG_FACE.nose[0], y - DOG_FACE.nose[1], z - DOG_FACE.nose[2]);
  f = Math.min(f, ss(nd, 0.03, 0.06) * 0.3 + (1 - ss(z, 0.6, 0.64)) * 0.7);
  // 발바닥·발끝은 짧게
  f = Math.min(f, 0.35 + ss(y, 0.04, 0.12) * 0.65);
  // 목둘레 털(갈기)과 꼬리는 풍성하게
  const ruff = ss(y, 0.58, 0.66) * (1 - ss(y, 0.78, 0.84)) * ss(z, 0.16, 0.24) * (1 - ss(z, 0.42, 0.5));
  const tail = z < -0.3 && y > 0.6 ? 1 : 0;
  f = Math.max(f * (1 + ruff * 0.35), f * (1 + tail * 0.45));
  return Math.max(0, Math.min(1.5, f));
}

export const DOG_RECIPE: SculptRecipe = {
  prims,
  bones,
  breathBone: DB.breath,
  bounds: { min: [-0.26, -0.02, -0.62], max: [0.26, 1.02, 0.72] },
  voxel: 0.0105,
  color: dogColor,
  fur: dogFur,
};

/* ---------- 얼굴 부품 위치 (머리 뼈 기준이 아닌 모델 좌표) ---------- */
export const DOG_FACE = {
  eyes: [
    [0.066, 0.872, 0.528],
    [-0.066, 0.872, 0.528],
  ] as V3[],
  eyeRadius: 0.026,
  nose: [0, 0.818, 0.662] as V3,
  jawPivot: [0, 0.786, 0.5] as V3,
  ears: [
    { pos: [0.083, 0.968, 0.385] as V3, rot: [-0.18, 0, -0.32] as V3 },
    { pos: [-0.083, 0.968, 0.385] as V3, rot: [-0.18, 0, 0.32] as V3 },
  ],
};
