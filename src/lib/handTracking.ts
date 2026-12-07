import * as THREE from 'three';
import type { HandLandmarker, HandLandmarkerResult } from '@mediapipe/tasks-vision';
import { clearHand, handState } from './handState';

/**
 * 손 인식 (MediaPipe Hand Landmarker)
 *
 *  카메라에 비친 사용자의 손을 21개 관절로 찾아서
 *   1) 손이 펫 앞에 있으면 펫을 가림 (손 모양 가림막을 실제 깊이에 배치)
 *   2) 손바닥을 펴서 내밀면 펫이 그 아래로 다가와 앉아 올려다봄
 *   3) 손을 펫 위에서 쓰다듬듯 움직이면 쓰다듬기로 인식
 *
 *  - 엔진/영상 프레임을 "화면에 보이는 그대로" 작게 잘라서 인식 → 좌표가 곧 화면 좌표
 *  - 손 크기(손목~가운데 손가락 뿌리 실제 길이)와 화면상 길이로 카메라와의 거리를 계산
 *  - 모델은 처음 켤 때 한 번 내려받음 (약 8MB). 실패하면 조용히 끔 (터치는 그대로 동작)
 */

/** 손 인식 모델 (Google MediaPipe, Apache-2.0) — 앱과 함께 배포한 사본을 먼저, 실패하면 공식 저장소에서 */
const MODEL_URLS = [
  () => new URL('models/hand_landmarker.task', document.baseURI).href,
  () => 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
];

let landmarker: HandLandmarker | null = null;
let loading: Promise<boolean> | null = null;
let input: HTMLCanvasElement | null = null;
let inputCtx: CanvasRenderingContext2D | null = null;
let lastTs = 0;

/** 마지막 인식 결과 (화면 좌표 0~1, 실제 손 좌표 m) */
export const handRaw = {
  screen: null as { x: number; y: number }[] | null,
  world: null as { x: number; y: number; z: number }[] | null,
  at: 0,
  /** 연속으로 손이 인식된 횟수 — 한두 번 스친 오인식(바닥 무늬 등)은 무시하기 위함 */
  streak: 0,
};

/** 손으로 인정하는 최소 연속 인식 횟수 (약 12회/초 → 0.25초) */
const MIN_STREAK = 3;
/** 손목~가운데 손가락 뿌리 길이의 최소 화면 크기 (NDC, 화면 폭 2 기준) — 너무 작게 잡힌 건 손이 아님 */
const MIN_HAND_SIZE = 0.1;

export function ensureHandTracker(): Promise<boolean> {
  if (landmarker) return Promise.resolve(true);
  if (loading) return loading;
  handState.status = 'loading';
  loading = (async () => {
    try {
      const vision = await import('@mediapipe/tasks-vision');
      const base = new URL('external/mediapipe/', document.baseURI).href;
      const fileset = await vision.FilesetResolver.forVisionTasks(base);
      const make = async (delegate: 'GPU' | 'CPU') => {
        let lastErr: unknown = null;
        for (const url of MODEL_URLS) {
          try {
            return await vision.HandLandmarker.createFromOptions(fileset, {
              baseOptions: { modelAssetPath: url(), delegate },
              runningMode: 'VIDEO',
              numHands: 1,
              minHandDetectionConfidence: 0.7,
              minHandPresenceConfidence: 0.7,
              minTrackingConfidence: 0.6,
            });
          } catch (e) {
            lastErr = e;
          }
        }
        throw lastErr;
      };
      try {
        landmarker = await make('GPU');
      } catch {
        landmarker = await make('CPU');
      }
      handState.status = 'ready';
      return true;
    } catch (e) {
      console.warn('[hand] 손 인식을 켤 수 없어요', e);
      handState.status = 'error';
      loading = null;
      return false;
    }
  })();
  return loading;
}

export function stopHandTracking() {
  clearHand();
  handRaw.screen = null;
  handRaw.world = null;
  handRaw.streak = 0;
}

/**
 * 화면에 보이는 그대로(object-fit: cover) 프레임을 작게 그려서 손 인식
 * @param mirrored 전면 카메라처럼 좌우 반전되어 보이는 경우
 */
export function detectHandFrame(
  src: HTMLVideoElement | HTMLCanvasElement,
  viewW: number,
  viewH: number,
  mirrored = false,
): void {
  if (!landmarker) return;
  const sw = src instanceof HTMLVideoElement ? src.videoWidth : src.width;
  const sh = src instanceof HTMLVideoElement ? src.videoHeight : src.height;
  if (sw < 2 || sh < 2 || viewW < 2 || viewH < 2) return;
  const W = 256;
  const H = Math.round((W * viewH) / viewW);
  if (!input) {
    input = document.createElement('canvas');
    inputCtx = input.getContext('2d', { willReadFrequently: false });
  }
  if (!inputCtx) return;
  if (input.width !== W || input.height !== H) {
    input.width = W;
    input.height = H;
  }
  const scale = Math.max(W / sw, H / sh);
  const dw = sw * scale;
  const dh = sh * scale;
  inputCtx.save();
  if (mirrored) {
    inputCtx.translate(W, 0);
    inputCtx.scale(-1, 1);
  }
  inputCtx.drawImage(src, (W - dw) / 2, (H - dh) / 2, dw, dh);
  inputCtx.restore();

  let ts = performance.now();
  if (ts <= lastTs) ts = lastTs + 1;
  lastTs = ts;
  let res: HandLandmarkerResult;
  try {
    res = landmarker.detectForVideo(input, ts);
  } catch {
    return;
  }
  const score = res.handedness?.[0]?.[0]?.score ?? 1;
  if (res.landmarks.length && res.worldLandmarks.length && score >= 0.75) {
    handRaw.screen = res.landmarks[0].map((p) => ({ x: p.x, y: p.y }));
    handRaw.world = res.worldLandmarks[0].map((p) => ({ x: p.x, y: p.y, z: p.z }));
    handRaw.at = ts / 1000;
    handRaw.streak++;
  } else {
    handRaw.streak = 0;
  }
}

/* =====================================================================
 * 인식 결과 → 3D (매 프레임, 카메라 기준)
 * ===================================================================== */
const prevWorld = new THREE.Vector3();
const prevNdc = new THREE.Vector2();
let prevAt = 0;
let lastRawAt = -1;
const tmpV = new THREE.Vector3();

/**
 * @param metric 장면 단위가 실제 미터인지 (실제 공간 AR). 아니면 펫보다 조금 앞 깊이에 배치
 * @param fallbackDepth metric 이 아닐 때 손을 둘 깊이 (장면 단위)
 */
export function updateHand3D(camera: THREE.Camera, metric: boolean, fallbackDepth: number) {
  const now = performance.now() / 1000;
  const fresh = handRaw.screen && handRaw.world && now - handRaw.at < 0.3 && handRaw.streak >= MIN_STREAK;
  if (!fresh) {
    if (handState.present) clearHand();
    return;
  }
  const scr = handRaw.screen!;
  const wl = handRaw.world!;
  const proj = (camera as THREE.PerspectiveCamera).projectionMatrix.elements;
  const p0 = proj[0] || 1;
  const p5 = proj[5] || 1;
  // 화면 좌표 → 깊이 1 에서의 카메라 공간 좌표
  const camXY = (i: number) => {
    const nx = scr[i].x * 2 - 1;
    const ny = 1 - scr[i].y * 2;
    return { x: nx / p0, y: ny / p5, nx, ny };
  };
  const a = camXY(0);
  const b = camXY(9);
  const lenScreen = Math.hypot(a.x - b.x, a.y - b.y);
  // 화면에서 너무 작게 잡힌 "손" = 멀리 있는 무늬·사물의 오인식 → 손으로 치지 않음
  if (Math.hypot(a.nx - b.nx, a.ny - b.ny) < MIN_HAND_SIZE) {
    if (handState.present) clearHand();
    return;
  }
  const lenWorld = Math.hypot(wl[0].x - wl[9].x, wl[0].y - wl[9].y, wl[0].z - wl[9].z) || 0.085;
  let depth = THREE.MathUtils.clamp(lenWorld / Math.max(lenScreen, 1e-4), 0.12, 1.4);
  let k = 1; // 장면 단위 / m
  if (!metric) {
    k = fallbackDepth / depth;
    depth = fallbackDepth;
  }
  const cz = wl[9].z;
  camera.updateMatrixWorld();
  for (let i = 0; i < 21; i++) {
    const c = camXY(i);
    const di = depth + (wl[i].z - cz) * k;
    tmpV.set(c.x * di, c.y * di, -di).applyMatrix4(camera.matrixWorld);
    handState.points[i].copy(tmpV);
  }
  // 손바닥 중심
  const palm = handState.world.set(0, 0, 0);
  for (const i of [0, 5, 9, 13, 17]) palm.add(handState.points[i]);
  palm.multiplyScalar(1 / 5);
  const ndcX = [0, 5, 9, 13, 17].reduce((s2, i) => s2 + camXY(i).nx, 0) / 5;
  const ndcY = [0, 5, 9, 13, 17].reduce((s2, i) => s2 + camXY(i).ny, 0) / 5;
  handState.ndc.set(ndcX, ndcY);
  handState.size = Math.hypot(a.nx - b.nx, a.ny - b.ny);

  // 손가락이 펴졌는지 (손목~끝 > 손목~뿌리 × 1.55)
  const dist = (i: number, j: number) => Math.hypot(wl[i].x - wl[j].x, wl[i].y - wl[j].y, wl[i].z - wl[j].z);
  let extended = 0;
  for (const [tip, mcp] of [
    [8, 5],
    [12, 9],
    [16, 13],
    [20, 17],
  ]) {
    if (dist(tip, 0) > dist(mcp, 0) * 1.55) extended++;
  }
  const open = extended >= 3;

  // 속도·멈춤 판정은 새 인식 결과가 들어왔을 때만 (그 사이 프레임은 3D 위치만 카메라에 맞춰 갱신)
  if (handRaw.at === lastRawAt) {
    handState.present = true;
    handState.hasWorld = metric;
    return;
  }
  lastRawAt = handRaw.at;
  const dt = Math.max(1e-3, now - prevAt);
  if (handState.present && prevAt > 0) {
    const sp = palm.distanceTo(prevWorld) / dt;
    const ssp = handState.ndc.distanceTo(prevNdc) / dt;
    handState.speed = THREE.MathUtils.lerp(handState.speed, sp, 0.35);
    handState.screenSpeed = THREE.MathUtils.lerp(handState.screenSpeed, ssp, 0.35);
  }
  prevWorld.copy(palm);
  prevNdc.copy(handState.ndc);
  prevAt = now;

  if (open && handState.screenSpeed < 0.7) handState.steadyFor += dt;
  else handState.steadyFor = 0;
  handState.open = open;
  handState.present = true;
  handState.hasWorld = metric;
  handState.updatedAt = now;
}

// 점검용: 주소에 ?debugmap 이 있으면 손 인식 결과를 직접 넣어 볼 수 있게
if (typeof window !== 'undefined' && window.location.search.includes('debugmap')) {
  (window as unknown as { __hand: unknown }).__hand = { handRaw, handState };
}
