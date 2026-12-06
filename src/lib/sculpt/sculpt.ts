import * as THREE from 'three';

/* =====================================================================
 * 절차적 "조각" 메싱 — 여러 개의 둥근 형태(SDF)를 부드럽게 녹여 붙인 뒤
 * Surface Nets 로 하나의 매끈한 메시를 뽑고, 뼈대(스켈레톤)에 스키닝합니다.
 *
 *  - 구·캡슐을 따로 붙이던 방식과 달리 이음새가 없는 하나의 몸 → 실제 동물처럼 자연스러운 실루엣
 *  - 버텍스 컬러로 털 무늬(시바의 우라지로 등)를 칠함
 *  - 각 정점은 가까운 형태의 뼈에 부드럽게 가중치 → 뼈를 돌리면 피부가 자연스럽게 따라 휨
 * ===================================================================== */

export type V3 = [number, number, number];

export interface SculptPrim {
  kind: 'ellipsoid' | 'cone';
  /** ellipsoid: 중심 / cone: 시작점 */
  a: V3;
  /** cone: 끝점 */
  b?: V3;
  /** ellipsoid 반지름 */
  r?: V3;
  /** cone 시작/끝 반지름 */
  ra?: number;
  rb?: number;
  /** 앞의 형태들과 녹아 붙는 정도 (smooth-min 반경) */
  k: number;
  /** 주 뼈 인덱스 */
  bone: number;
  /** cone 끝쪽으로 갈수록 넘겨줄 뼈 */
  boneB?: number;
  /** 숨쉬기 뼈로 나눠 줄 비율 (0~1) */
  breath?: number;
}

export interface SculptBone {
  name: string;
  /** 월드(모델) 좌표의 기본 자세 위치 */
  pos: V3;
  parent: number; // -1 = 루트
}

export interface SculptRecipe {
  prims: SculptPrim[];
  bones: SculptBone[];
  /** 숨쉬기 뼈 인덱스 */
  breathBone: number;
  bounds: { min: V3; max: V3 };
  voxel: number;
  /** 정점 색 (털 무늬) */
  color: (p: THREE.Vector3, n: THREE.Vector3, out: THREE.Color) => void;
  /** 털 길이 배율 (0 = 털 없음: 눈·코 주변, 1 = 기본, 1.3 = 풍성) */
  fur?: (p: THREE.Vector3, n: THREE.Vector3) => number;
}

/* ---------- SDF ---------- */
function sdEllipsoid(px: number, py: number, pz: number, c: V3, r: V3): number {
  const x = (px - c[0]) / r[0];
  const y = (py - c[1]) / r[1];
  const z = (pz - c[2]) / r[2];
  const k0 = Math.sqrt(x * x + y * y + z * z);
  const x1 = x / r[0];
  const y1 = y / r[1];
  const z1 = z / r[2];
  const k1 = Math.sqrt(x1 * x1 + y1 * y1 + z1 * z1);
  return k1 < 1e-9 ? -Math.min(r[0], r[1], r[2]) : (k0 * (k0 - 1)) / k1;
}

/** 반지름이 선형으로 변하는 캡슐 + 진행도 h (0~1) */
function sdCone(px: number, py: number, pz: number, a: V3, b: V3, ra: number, rb: number): [number, number] {
  const bax = b[0] - a[0];
  const bay = b[1] - a[1];
  const baz = b[2] - a[2];
  const pax = px - a[0];
  const pay = py - a[1];
  const paz = pz - a[2];
  const bb = bax * bax + bay * bay + baz * baz;
  const h = Math.min(1, Math.max(0, (pax * bax + pay * bay + paz * baz) / bb));
  const dx = pax - bax * h;
  const dy = pay - bay * h;
  const dz = paz - baz * h;
  return [Math.sqrt(dx * dx + dy * dy + dz * dz) - (ra + (rb - ra) * h), h];
}

function primDist(prim: SculptPrim, x: number, y: number, z: number): [number, number] {
  if (prim.kind === 'ellipsoid') return [sdEllipsoid(x, y, z, prim.a, prim.r!), 0];
  return sdCone(x, y, z, prim.a, prim.b!, prim.ra!, prim.rb!);
}

function smin(a: number, b: number, k: number): number {
  if (k <= 0) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

export function evalField(prims: SculptPrim[], x: number, y: number, z: number): number {
  let d = 1e9;
  for (let i = 0; i < prims.length; i++) {
    const [pd] = primDist(prims[i], x, y, z);
    d = i === 0 ? pd : smin(d, pd, prims[i].k);
  }
  return d;
}

/* ---------- Surface Nets ---------- */
interface RawMesh {
  positions: Float32Array;
  indices: Uint32Array;
}

function surfaceNets(prims: SculptPrim[], bounds: { min: V3; max: V3 }, voxel: number): RawMesh {
  const [x0, y0, z0] = bounds.min;
  const nx = Math.ceil((bounds.max[0] - x0) / voxel) + 1;
  const ny = Math.ceil((bounds.max[1] - y0) / voxel) + 1;
  const nz = Math.ceil((bounds.max[2] - z0) / voxel) + 1;

  // 1) 격자 샘플링
  const field = new Float32Array(nx * ny * nz);
  let idx = 0;
  for (let k = 0; k < nz; k++) {
    const z = z0 + k * voxel;
    for (let j = 0; j < ny; j++) {
      const y = y0 + j * voxel;
      for (let i = 0; i < nx; i++) {
        field[idx++] = evalField(prims, x0 + i * voxel, y, z);
      }
    }
  }
  const at = (i: number, j: number, k: number) => field[i + nx * (j + ny * k)];

  // 2) 부호가 바뀌는 셀마다 정점 하나 (교차점 평균)
  const cellVert = new Int32Array((nx - 1) * (ny - 1) * (nz - 1)).fill(-1);
  const cellId = (i: number, j: number, k: number) => i + (nx - 1) * (j + (ny - 1) * k);
  const pos: number[] = [];
  const corner = new Float32Array(8);
  const EDGES: [number, number][] = [
    [0, 1], [2, 3], [4, 5], [6, 7], // x
    [0, 2], [1, 3], [4, 6], [5, 7], // y
    [0, 4], [1, 5], [2, 6], [3, 7], // z
  ];

  for (let k = 0; k < nz - 1; k++) {
    for (let j = 0; j < ny - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        let mask = 0;
        for (let c = 0; c < 8; c++) {
          const v = at(i + (c & 1), j + ((c >> 1) & 1), k + ((c >> 2) & 1));
          corner[c] = v;
          if (v < 0) mask |= 1 << c;
        }
        if (mask === 0 || mask === 255) continue;
        let sx = 0;
        let sy = 0;
        let sz = 0;
        let cnt = 0;
        for (const [c0, c1] of EDGES) {
          const v0 = corner[c0];
          const v1 = corner[c1];
          if (v0 < 0 === v1 < 0) continue;
          const t = v0 / (v0 - v1);
          const ax = c0 & 1;
          const ay = (c0 >> 1) & 1;
          const az = (c0 >> 2) & 1;
          const bx = c1 & 1;
          const by = (c1 >> 1) & 1;
          const bz = (c1 >> 2) & 1;
          sx += ax + (bx - ax) * t;
          sy += ay + (by - ay) * t;
          sz += az + (bz - az) * t;
          cnt++;
        }
        cellVert[cellId(i, j, k)] = pos.length / 3;
        pos.push(x0 + (i + sx / cnt) * voxel, y0 + (j + sy / cnt) * voxel, z0 + (k + sz / cnt) * voxel);
      }
    }
  }

  // 3) 부호가 바뀌는 격자 모서리마다 주변 4개 셀 정점으로 사각형
  const idxs: number[] = [];
  for (let k = 1; k < nz - 1; k++) {
    for (let j = 1; j < ny - 1; j++) {
      for (let i = 1; i < nx - 1; i++) {
        const inside0 = at(i, j, k) < 0;
        // x 방향 모서리 (i,j,k)-(i+1,j,k): 주변 셀은 j,k 방향으로 -1
        if (i < nx - 1 && inside0 !== at(i + 1, j, k) < 0) {
          const a = cellVert[cellId(i, j, k)];
          const b = cellVert[cellId(i, j - 1, k)];
          const c = cellVert[cellId(i, j - 1, k - 1)];
          const d = cellVert[cellId(i, j, k - 1)];
          if (a >= 0 && b >= 0 && c >= 0 && d >= 0) {
            if (inside0) idxs.push(a, b, c, a, c, d);
            else idxs.push(a, c, b, a, d, c);
          }
        }
        if (j < ny - 1 && inside0 !== at(i, j + 1, k) < 0) {
          const a = cellVert[cellId(i, j, k)];
          const b = cellVert[cellId(i, j, k - 1)];
          const c = cellVert[cellId(i - 1, j, k - 1)];
          const d = cellVert[cellId(i - 1, j, k)];
          if (a >= 0 && b >= 0 && c >= 0 && d >= 0) {
            if (inside0) idxs.push(a, b, c, a, c, d);
            else idxs.push(a, c, b, a, d, c);
          }
        }
        if (k < nz - 1 && inside0 !== at(i, j, k + 1) < 0) {
          const a = cellVert[cellId(i, j, k)];
          const b = cellVert[cellId(i - 1, j, k)];
          const c = cellVert[cellId(i - 1, j - 1, k)];
          const d = cellVert[cellId(i, j - 1, k)];
          if (a >= 0 && b >= 0 && c >= 0 && d >= 0) {
            if (inside0) idxs.push(a, b, c, a, c, d);
            else idxs.push(a, c, b, a, d, c);
          }
        }
      }
    }
  }

  return { positions: new Float32Array(pos), indices: new Uint32Array(idxs) };
}

/* ---------- 결과물 ---------- */
export interface SculptResult {
  geometry: THREE.BufferGeometry;
  /** 뼈 기본 자세 위치 (모델 좌표) */
  bonePositions: THREE.Vector3[];
}

const cache = new Map<string, SculptResult>();

/**
 * 레시피 → 스킨·컬러가 들어간 BufferGeometry (같은 키는 1회만 생성해 재사용)
 */
/** 메시 생성 결과 (워커에서 넘겨받을 수 있는 순수 배열) */
export interface SculptArrays {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  furMask: Float32Array;
  skinIndex: Uint16Array;
  skinWeight: Float32Array;
  indices: Uint32Array;
}

export function buildSculpt(key: string, recipe: SculptRecipe): SculptResult {
  const hit = cache.get(key);
  if (hit) return hit;
  const result = geometryFromArrays(computeSculptArrays(recipe), recipe);
  cache.set(key, result);
  return result;
}

/** 워커가 미리 만들어 둔 결과를 캐시에 넣기 */
export function storeSculpt(key: string, arrays: SculptArrays, recipe: SculptRecipe): SculptResult {
  const hit = cache.get(key);
  if (hit) return hit;
  const result = geometryFromArrays(arrays, recipe);
  cache.set(key, result);
  return result;
}

export function hasSculpt(key: string): boolean {
  return cache.has(key);
}

/** 레시피 → 정점·법선·색·털길이·스킨 배열 (무거운 계산, 워커에서도 실행 가능) */
export function computeSculptArrays(recipe: SculptRecipe): SculptArrays {
  const { prims, bones } = recipe;
  const raw = surfaceNets(prims, recipe.bounds, recipe.voxel);
  const count = raw.positions.length / 3;

  const positions = raw.positions;
  const normals = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const furMask = new Float32Array(count);
  const skinIndex = new Uint16Array(count * 4);
  const skinWeight = new Float32Array(count * 4);

  const e = recipe.voxel * 0.5;
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const col = new THREE.Color();
  const boneW = new Float32Array(bones.length);

  for (let v = 0; v < count; v++) {
    let x = positions[v * 3];
    let y = positions[v * 3 + 1];
    let z = positions[v * 3 + 2];

    // 기울기(=법선) — 사면체 4점 샘플
    const f = (dx: number, dy: number, dz: number) => evalField(prims, x + dx, y + dy, z + dz);
    const g1 = f(e, -e, -e);
    const g2 = f(-e, -e, e);
    const g3 = f(-e, e, -e);
    const g4 = f(e, e, e);
    n.set(g1 - g2 - g3 + g4, -g1 - g2 + g3 + g4, -g1 + g2 - g3 + g4).normalize();

    // 정점을 실제 표면 위로 한 번 더 붙임 (Newton 한 스텝) → 더 매끈하게
    const d = evalField(prims, x, y, z);
    x -= n.x * d;
    y -= n.y * d;
    z -= n.z * d;
    positions[v * 3] = x;
    positions[v * 3 + 1] = y;
    positions[v * 3 + 2] = z;
    normals[v * 3] = n.x;
    normals[v * 3 + 1] = n.y;
    normals[v * 3 + 2] = n.z;

    // 털 무늬
    p.set(x, y, z);
    recipe.color(p, n, col);
    colors[v * 3] = col.r;
    colors[v * 3 + 1] = col.g;
    colors[v * 3 + 2] = col.b;
    furMask[v] = recipe.fur ? recipe.fur(p, n) : 1;

    // 스킨 가중치: 가까운 형태일수록 크게 (표면 바깥 거리 기준 지수 감쇠)
    boneW.fill(0);
    for (const prim of prims) {
      const [pd, h] = primDist(prim, x, y, z);
      const w = Math.exp(-Math.max(pd, 0) / 0.016) * (pd < 0.004 ? 1.2 : 1);
      if (w < 1e-4) continue;
      const breathShare = prim.breath ?? 0;
      const main = w * (1 - breathShare);
      if (breathShare > 0) boneW[recipe.breathBone] += w * breathShare;
      if (prim.boneB !== undefined) {
        const s = THREE.MathUtils.smoothstep(h, 0.45, 1.0);
        boneW[prim.bone] += main * (1 - s);
        boneW[prim.boneB] += main * s;
      } else {
        boneW[prim.bone] += main;
      }
    }
    // 상위 4개
    const top: [number, number][] = [];
    for (let b = 0; b < boneW.length; b++) if (boneW[b] > 0) top.push([b, boneW[b]]);
    top.sort((a1, b1) => b1[1] - a1[1]);
    const chosen = top.slice(0, 4);
    const sum = chosen.reduce((acc, [, w]) => acc + w, 0) || 1;
    for (let s = 0; s < 4; s++) {
      skinIndex[v * 4 + s] = chosen[s]?.[0] ?? 0;
      skinWeight[v * 4 + s] = chosen[s] ? chosen[s][1] / sum : 0;
    }
  }

  return { positions, normals, colors, furMask, skinIndex, skinWeight, indices: raw.indices };
}

function geometryFromArrays(a: SculptArrays, recipe: SculptRecipe): SculptResult {
  const { positions, normals, colors, furMask, skinIndex, skinWeight } = a;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('furMask', new THREE.BufferAttribute(furMask, 1));
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(skinIndex, 4));
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4));
  // 털 패턴이 피부에 붙어 다니도록 기본 자세 좌표를 따로 보관
  geometry.setAttribute('restPosition', new THREE.BufferAttribute(new Float32Array(positions), 3));
  geometry.setIndex(new THREE.BufferAttribute(a.indices, 1));
  geometry.computeBoundingSphere();
  geometry.computeBoundingBox();

  return {
    geometry,
    bonePositions: recipe.bones.map((b) => new THREE.Vector3(...b.pos)),
  };
}

/** 레시피의 뼈 목록으로 THREE.Skeleton 생성 (부모 기준 지역 좌표로 변환) */
export function createSkeleton(recipe: SculptRecipe): { bones: THREE.Bone[]; skeleton: THREE.Skeleton; root: THREE.Bone } {
  const bones = recipe.bones.map((b) => {
    const bone = new THREE.Bone();
    bone.name = b.name;
    return bone;
  });
  let root: THREE.Bone | null = null;
  recipe.bones.forEach((b, i) => {
    const bone = bones[i];
    if (b.parent < 0) {
      bone.position.set(...b.pos);
      root = bone;
    } else {
      const parent = recipe.bones[b.parent];
      bone.position.set(b.pos[0] - parent.pos[0], b.pos[1] - parent.pos[1], b.pos[2] - parent.pos[2]);
      bones[b.parent].add(bone);
    }
  });
  if (!root) throw new Error('sculpt recipe has no root bone');
  return { bones, skeleton: new THREE.Skeleton(bones), root };
}

/* ---------- 털 무늬용 노이즈 ---------- */
export function hash3(x: number, y: number, z: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
}

/** 부드러운 3D value noise (0~1) */
export function noise3(x: number, y: number, z: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const xf = x - xi;
  const yf = y - yi;
  const zf = z - zi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const w = zf * zf * (3 - 2 * zf);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  const c = (dx: number, dy: number, dz: number) => hash3(xi + dx, yi + dy, zi + dz);
  return lerp(
    lerp(lerp(c(0, 0, 0), c(1, 0, 0), u), lerp(c(0, 1, 0), c(1, 1, 0), u), v),
    lerp(lerp(c(0, 0, 1), c(1, 0, 1), u), lerp(c(0, 1, 1), c(1, 1, 1), u), v),
    w,
  );
}
