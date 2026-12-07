/**
 * 실제 공간 지도 (AR 전용)
 *
 * 카메라 화면 곳곳을 계속 hitTest 해서 얻은 "실제 점"들을, 펫을 놓은 면(원점, y=0) 기준의
 * 4cm 격자에 쌓아 둠.
 *
 *  - 같은 높이(±2.5cm)의 점  → 바닥·책상 위 = 다닐 수 있는 곳 (free)
 *  - 면보다 높은 점(펫 키 높이까지) → 소파·가구·벽·물건 = 장애물 (blocked)
 *    (펫 키보다 훨씬 높은 점, 예: 식탁 상판 → 그 아래로는 지나갈 수 있으므로 무시)
 *  - 면보다 낮은 점 → 책상 가장자리 너머 바닥·계단 = 낭떠러지 (blocked)
 *  - 아직 한 번도 확인 안 된 곳 → 모름 (unknown) — 펫은 들어가지 않음
 *
 * 펫의 모든 이동(산책·우다다·다가오기·놀이·드래그)은 이 지도에서 "free" 인 칸만 밟음.
 * 일반(화면) 모드에서는 지도가 없으므로 기존 규칙 그대로.
 *
 * 좌표 단위는 실제 미터. (AR 씬은 1 단위 = 1m)
 */

export type SampleKind = 'plane' | 'point';

const CELL = 0.04;
const HALF = 70; // ±2.8m
const SIZE = HALF * 2 + 1;
const FLOOR_TOL = 0.025;
const DROP_TOL = 0.06;
const MAX_EVIDENCE = 8;

export const CellState = { Unknown: 0, Free: 1, Blocked: 2 } as const;
export type CellState = (typeof CellState)[keyof typeof CellState];

export class SurfaceMap {
  readonly cell = CELL;
  readonly half = HALF;
  readonly size = SIZE;
  private free = new Float32Array(SIZE * SIZE);
  private block = new Float32Array(SIZE * SIZE);
  /** 장애물 칸의 높이 (가림막용) */
  private top = new Float32Array(SIZE * SIZE);
  /** 장애물 칸에서 본 가장 낮은 점 (높이 분포 확인용: 진짜 물체는 옆면 점들이 여러 높이에 찍힘) */
  private low = new Float32Array(SIZE * SIZE).fill(9);
  /**
   * 바닥 높이가 확정되었는지. 임시 바닥 위에 놓아 높이를 보정하는 동안엔 false →
   * 가림막을 쓰지 않음 (어긋난 높이 때문에 바닥 전체가 "물체"로 보이는 문제 방지)
   */
  trusted = true;
  /** 펫 키(미터) — 이보다 높은 점은 "머리 위"라 장애물로 치지 않음 */
  petHeight: number;
  /** 지도가 바뀔 때마다 증가 (시각화 갱신용) */
  version = 0;
  /**
   * 실제 면의 높이 보정값 — 놓을 때 쓴 면이 "추정 면"이라 몇 cm 어긋나 있어도,
   * 놓은 자리 근처의 실제 점들로 면 높이를 다시 맞춰서 분류함
   */
  planeY = 0;
  private planeSamples = 0;

  constructor(petHeight: number) {
    this.petHeight = petHeight;
  }

  private idx(x: number, z: number): number {
    const ix = Math.round(x / CELL) + HALF;
    const iz = Math.round(z / CELL) + HALF;
    if (ix < 0 || iz < 0 || ix >= SIZE || iz >= SIZE) return -1;
    return iz * SIZE + ix;
  }

  /** 놓은 자리 주변은 이미 확인된 면이므로 처음부터 다닐 수 있게 */
  seed(radius: number, cx = 0, cz = 0) {
    const n = Math.ceil(radius / CELL);
    for (let dz = -n; dz <= n; dz++) {
      for (let dx = -n; dx <= n; dx++) {
        if (Math.hypot(dx, dz) * CELL > radius) continue;
        const i = this.idx(cx + dx * CELL, cz + dz * CELL);
        if (i >= 0) this.free[i] = Math.max(this.free[i], 2.5);
      }
    }
    this.touch();
  }

  /**
   * 실제 공간의 점 하나 추가 (원점 기준 좌표, 미터)
   * @param camDist 카메라와의 거리 — 멀수록 위치 오차가 커서 가중치를 낮춤
   */
  add(x: number, y: number, z: number, kind: SampleKind, camDist: number) {
    const i = this.idx(x, z);
    if (i < 0) return;
    if (this.planeSamples < 120 && Math.hypot(x, z) < 0.35 && Math.abs(y - this.planeY) < 0.05) {
      this.planeSamples++;
      this.planeY += (y - this.planeY) * 0.08;
    }
    y -= this.planeY;
    const trust = camDist > 3.5 ? 0.4 : camDist > 2 ? 0.7 : 1;
    // 멀리 있는 점일수록 깊이 오차가 커서 높이 허용 오차를 넓힘 (바닥 점을 장애물로 오인하지 않게)
    const floorTol = FLOOR_TOL + (kind === 'point' ? 0.015 * camDist : 0.005);
    if (Math.abs(y) <= floorTol) {
      const w = (kind === 'plane' ? 1.6 : 1) * trust;
      this.free[i] = Math.min(MAX_EVIDENCE, this.free[i] + w);
      this.block[i] = Math.max(0, this.block[i] - 0.35 * w);
      // 면 위의 점은 바로 옆 칸도 같은 면일 가능성이 높음 (듬성듬성한 특징점 보완)
      const ix = i % SIZE;
      const iz = (i - ix) / SIZE;
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dz) continue;
          const jx = ix + dx;
          const jz = iz + dz;
          if (jx < 0 || jz < 0 || jx >= SIZE || jz >= SIZE) continue;
          const j = jz * SIZE + jx;
          this.free[j] = Math.min(MAX_EVIDENCE, this.free[j] + 0.35 * w);
        }
      }
    } else if (y > floorTol + 0.01 && y < this.petHeight + 0.1) {
      // 펫이 부딪힐 높이의 물체 (낮고 애매한 점은 약하게: 여러 번 겹쳐야 장애물로 확정)
      const w = (kind === 'plane' ? 2 : y > 0.08 ? 1 : 0.6) * trust;
      this.block[i] = Math.min(MAX_EVIDENCE, this.block[i] + w);
      this.free[i] = Math.max(0, this.free[i] - 0.5 * w);
      this.top[i] = Math.max(this.top[i] * 0.995, y);
      this.low[i] = Math.min(this.low[i], y);
    } else if (y > this.petHeight + 0.1 && y < 1.6) {
      // 펫 키보다 높은 점: 길은 막지 않지만, 그 칸 아래쪽이 물체로 채워져 있을 수 있어 높이만 기록
      // (식탁 상판처럼 아래가 비어 있는 경우도 있으므로 확실한 장애물 칸에만 가림막으로 사용)
      if (this.block[i] > 0) this.top[i] = Math.max(this.top[i], Math.min(y, this.top[i] + 0.05));
      return;
    } else if (y < -(DROP_TOL + (kind === 'point' ? 0.02 * camDist : 0))) {
      // 면보다 아래 = 가장자리 너머 (떨어짐)
      const w = (kind === 'plane' ? 2 : 0.8) * trust;
      this.block[i] = Math.min(MAX_EVIDENCE, this.block[i] + w);
      this.free[i] = Math.max(0, this.free[i] - 0.5 * w);
    } else {
      return;
    }
    this.touch();
  }

  private touch() {
    this.version++;
  }

  stateAt(i: number): CellState {
    const b = this.block[i];
    const f = this.free[i];
    if (b >= 1.9 && b >= f * 0.6) return CellState.Blocked;
    if (f >= 1) return CellState.Free;
    return CellState.Unknown;
  }

  /** 반지름 r(미터) 원 안이 전부 다닐 수 있는 칸인지 */
  isWalkable(x: number, z: number, r = 0): boolean {
    const n = Math.max(0, Math.ceil(r / CELL - 0.35));
    const cx = Math.round(x / CELL) + HALF;
    const cz = Math.round(z / CELL) + HALF;
    for (let dz = -n; dz <= n; dz++) {
      for (let dx = -n; dx <= n; dx++) {
        if (n > 0 && Math.hypot(dx, dz) > n + 0.25) continue;
        const ix = cx + dx;
        const iz = cz + dz;
        if (ix < 0 || iz < 0 || ix >= SIZE || iz >= SIZE) return false;
        if (this.stateAt(iz * SIZE + ix) !== CellState.Free) return false;
      }
    }
    return true;
  }

  /**
   * (fx,fz) → (tx,tz) 로 가는 길에서 막히기 직전까지의 지점.
   * 출발점부터 이미 막힌 곳이면(지도가 새로 갱신된 경우) 빠져나올 수 있게 그대로 허용.
   */
  clampSegment(fx: number, fz: number, tx: number, tz: number, r: number): { x: number; z: number; blocked: boolean } {
    if (!this.isWalkable(fx, fz, r)) return { x: tx, z: tz, blocked: false };
    const dist = Math.hypot(tx - fx, tz - fz);
    const steps = Math.max(1, Math.ceil(dist / (CELL * 0.5)));
    let lx = fx;
    let lz = fz;
    for (let s = 1; s <= steps; s++) {
      const p = s / steps;
      const x = fx + (tx - fx) * p;
      const z = fz + (tz - fz) * p;
      if (!this.isWalkable(x, z, r)) return { x: lx, z: lz, blocked: true };
      lx = x;
      lz = z;
    }
    return { x: tx, z: tz, blocked: false };
  }

  /** 두 점 사이가 막힘 없이 이어지는지 */
  pathClear(fx: number, fz: number, tx: number, tz: number, r: number): boolean {
    return !this.clampSegment(fx, fz, tx, tz, r).blocked && this.isWalkable(tx, tz, r);
  }

  /** (x,z) 근처에서 다닐 수 있는 칸 중 가장 가까운 곳 */
  nearestWalkable(x: number, z: number, r: number, maxDist = 1.2): { x: number; z: number } | null {
    if (this.isWalkable(x, z, r)) return { x, z };
    const maxN = Math.ceil(maxDist / CELL);
    for (let n = 1; n <= maxN; n++) {
      let best: { x: number; z: number } | null = null;
      let bestD = Infinity;
      for (let dz = -n; dz <= n; dz++) {
        for (let dx = -n; dx <= n; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== n) continue;
          const px = x + dx * CELL;
          const pz = z + dz * CELL;
          if (!this.isWalkable(px, pz, r)) continue;
          const d = dx * dx + dz * dz;
          if (d < bestD) {
            bestD = d;
            best = { x: px, z: pz };
          }
        }
      }
      if (best) return best;
    }
    return null;
  }

  /** 가림막용: 확실한 장애물 칸과 그 높이 */
  forEachObstacle(maxDist: number, fn: (x: number, z: number, top: number) => void) {
    this.forEachOccluder(maxDist, [], fn);
  }

  /**
   * 가림막용 장애물 칸 — "확실한 물체"만.
   *  - 증거가 충분하고(여러 번 겹쳐 관측), 높이가 펫을 가릴 만하고,
   *  - 주변에 같은 장애물 칸이 여럿 붙어 있고(덩어리), 높이 분포가 있어야(옆면) 인정
   *  - 펫이 서 있는 자리·놓은 자리(확인된 바닥) 근처는 절대 가림막 없음
   *  - 주변 바닥 대부분이 "물체"로 나오면 = 바닥 높이 추정이 어긋난 것 → 가림막 전부 끔
   * @returns 가림막 칸 수
   */
  forEachOccluder(
    maxDist: number,
    keepOut: readonly { x: number; z: number; r: number }[],
    fn: (x: number, z: number, top: number) => void,
  ): number {
    if (!this.trusted) return 0;
    const n = Math.ceil(maxDist / CELL);
    const cand: number[] = [];
    let known = 0;
    let near = 0;
    for (let iz = HALF - n; iz <= HALF + n; iz++) {
      if (iz < 1 || iz >= SIZE - 1) continue;
      for (let ix = HALF - n; ix <= HALF + n; ix++) {
        if (ix < 1 || ix >= SIZE - 1) continue;
        const i = iz * SIZE + ix;
        const st = this.stateAt(i);
        const dx = (ix - HALF) * CELL;
        const dz = (iz - HALF) * CELL;
        const close = dx * dx + dz * dz < 1.44;
        if (close && st !== CellState.Unknown) known++;
        if (st !== CellState.Blocked || this.block[i] < 4 || this.top[i] < 0.08) continue;
        if (close) near++;
        cand.push(i);
      }
    }
    // 바닥 높이가 어긋났을 때의 전형적 모습: 넓은 바닥이 한꺼번에 낮은 "물체"로 분류됨
    if (known > 60 && near > known * 0.3) return 0;
    let count = 0;
    for (const i of cand) {
      const ix = i % SIZE;
      const iz = (i - ix) / SIZE;
      const x = (ix - HALF) * CELL;
      const z = (iz - HALF) * CELL;
      let skip = false;
      for (const k of keepOut) {
        if ((x - k.x) ** 2 + (z - k.z) ** 2 < k.r * k.r) {
          skip = true;
          break;
        }
      }
      if (skip) continue;
      // 덩어리 확인: 8방향 이웃 중 장애물 칸이 3개 이상
      let nb = 0;
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dz) continue;
          const j = i + dz * SIZE + dx;
          if (this.block[j] >= 2 && this.top[j] >= 0.05 && this.stateAt(j) === CellState.Blocked) nb++;
        }
      }
      if (nb < 3) continue;
      // 높이 분포: 윗면 점만 한 높이로 찍힌 칸(=살짝 들뜬 바닥으로 오인)은 꽤 높을 때만 인정
      const spread = this.top[i] - this.low[i];
      if (spread < 0.04 && this.top[i] < 0.2) continue;
      fn(x, z, this.top[i]);
      count++;
    }
    return count;
  }

  /** 시각화용: 다닐 수 있는/막힌 칸 목록 (중심 주변 maxDist 안) */
  forEachKnown(cx: number, cz: number, maxDist: number, fn: (x: number, z: number, state: CellState) => void) {
    const n = Math.ceil(maxDist / CELL);
    const ox = Math.round(cx / CELL) + HALF;
    const oz = Math.round(cz / CELL) + HALF;
    for (let dz = -n; dz <= n; dz++) {
      const iz = oz + dz;
      if (iz < 0 || iz >= SIZE) continue;
      for (let dx = -n; dx <= n; dx++) {
        const ix = ox + dx;
        if (ix < 0 || ix >= SIZE) continue;
        const st = this.stateAt(iz * SIZE + ix);
        if (st !== CellState.Unknown) fn((ix - HALF) * CELL, (iz - HALF) * CELL, st);
      }
    }
  }
}

/* ---------------------------------------------------------------------
 * 놓기 전에 모아 둔 점들 (월드 좌표) — 놓는 순간 지도로 옮겨 담음
 * (사용자가 바닥을 찾느라 폰을 둘러본 정보까지 활용)
 * --------------------------------------------------------------------- */
export interface WorldSample {
  x: number;
  y: number;
  z: number;
  kind: SampleKind;
  dist: number;
}

export class SampleBuffer {
  private items: WorldSample[] = [];
  private head = 0;
  constructor(private readonly cap = 6000) {}
  push(s: WorldSample) {
    if (this.items.length < this.cap) this.items.push(s);
    else {
      this.items[this.head] = s;
      this.head = (this.head + 1) % this.cap;
    }
  }
  /** 지금까지 모은 점 전부 (다시 놓기 때도 재사용) */
  all(): readonly WorldSample[] {
    return this.items;
  }
  clear() {
    this.items = [];
    this.head = 0;
  }
}

/* ---------------------------------------------------------------------
 * 현재 활성 지도 (AR 중에만 존재). 펫 로직·제스처가 여기서 읽음.
 * --------------------------------------------------------------------- */
export const activeSurface: { map: SurfaceMap | null; vizUntil: number } = { map: null, vizUntil: 0 };

/** 화면 위 hitTest 샘플 지점 (0~1 정규화 좌표) — 매 프레임 몇 개씩 돌아가며 사용 */
export function makeSamplePattern(cols = 9, rows = 13): [number, number][] {
  const pts: [number, number][] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      pts.push([(c + 0.5) / cols, 0.18 + ((r + 0.5) / rows) * 0.8]);
    }
  }
  // 골고루 섞어서 매 프레임 화면 여러 곳이 섞여 나오도록
  for (let i = pts.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pts[i], pts[j]] = [pts[j], pts[i]];
  }
  return pts;
}

// 점검용: 주소에 ?debugmap 이 있으면 콘솔에서 공간 지도를 볼 수 있게 노출
if (typeof window !== 'undefined' && window.location.search.includes('debugmap')) {
  (window as unknown as { __surface: typeof activeSurface }).__surface = activeSurface;
  void import('./petRegistry').then(({ petRegistry }) => {
    (window as unknown as { __pet: typeof petRegistry }).__pet = petRegistry;
  });
}
