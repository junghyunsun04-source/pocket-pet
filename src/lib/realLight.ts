import * as THREE from 'three';

/**
 * 현실 조명 추정
 *
 * 카메라에 비친 실제 방의 색·밝기·빛 방향을 읽어서, 3D 펫이 그 방의 조명을 받은 것처럼 보이게 함.
 *
 *  입력 (모드별로 가장 정확한 것 사용)
 *   - 일반 카메라 모드 : 배경 <video> 를 작은 캔버스에 줄여 그려 픽셀 분석
 *   - 8th Wall (아이폰): 엔진 캔버스(카메라 영상이 그려진 직후)를 같은 방식으로 분석
 *   - WebXR (안드로이드): ARCore 조명 추정(light-estimation) — 주광 방향·세기 + 구면조화(SH) 주변광
 *
 *  출력 (RealLightRig 가 부드럽게 따라감)
 *   - tint        : 화이트밸런스 (전구색 방이면 주황빛, 형광등이면 푸른빛)
 *   - brightness  : 방 밝기 (어두운 방이면 펫도 어둡게)
 *   - sky/ground  : 위(벽·천장)와 아래(바닥) 색 → 펫 등과 배에 비치는 반사광 색
 *   - lightDir    : 빛이 오는 방향 (그림자 방향)
 *   - directional : 빛이 한쪽에서 강하게 오는 정도 (그림자 진하기·선명도)
 *   - env         : 주변 360° 색 지도 → 눈·코·털의 반사 (PMREM 으로 변환해 scene.environment 에 사용)
 */

export type LightSource = 'none' | 'image' | 'xr';

/** 화면 기준 좌표계 방향 (x: 오른쪽, y: 위) — RealLightRig 가 카메라로 월드 방향으로 바꿈 */
export interface ScreenLightHint {
  x: number;
  y: number;
  strength: number;
}

export interface EnvImage {
  data: Uint8Array;
  width: number;
  height: number;
  version: number;
}

export const realLight = {
  source: 'none' as LightSource,
  /** 화이트밸런스 (휘도 1 기준으로 정규화한 색) */
  tint: new THREE.Color(1, 1, 1),
  /** 방 밝기 배율 (0.4 ~ 1.3) */
  brightness: 1,
  sky: new THREE.Color(1, 1, 1),
  ground: new THREE.Color(0.8, 0.8, 0.8),
  /** 이미지 분석: 화면상 밝은 쪽 (빛이 오는 쪽) */
  screenHint: { x: 0, y: 0, strength: 0 } as ScreenLightHint,
  /** WebXR: 월드 기준 빛 방향 (빛 쪽을 가리키는 단위 벡터) */
  worldDir: null as THREE.Vector3 | null,
  /** 0(흐린 날·간접광) ~ 1(창가 햇빛·스탠드 조명) */
  directional: 0.4,
  env: null as EnvImage | null,
  /** 마지막 갱신 시각 (performance.now, ms) */
  updatedAt: 0,
  /** 일반 카메라 모드의 배경 영상 (CameraBackground 가 등록) */
  video: null as HTMLVideoElement | null,
};

export function resetRealLight() {
  realLight.source = 'none';
  realLight.tint.setRGB(1, 1, 1);
  realLight.brightness = 1;
  realLight.sky.setRGB(1, 1, 1);
  realLight.ground.setRGB(0.8, 0.8, 0.8);
  realLight.screenHint = { x: 0, y: 0, strength: 0 };
  realLight.worldDir = null;
  realLight.directional = 0.4;
  realLight.env = null;
  realLight.updatedAt = 0;
}

/* =====================================================================
 * 이미지 분석
 * ===================================================================== */
const SAMPLE_W = 32;
const SAMPLE_H = 48;
let sampleCanvas: HTMLCanvasElement | null = null;
let sampleCtx: CanvasRenderingContext2D | null = null;
let envVersion = 0;

const srgbToLinear = (c: number) => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
};
const LUT = new Float32Array(256);
for (let i = 0; i < 256; i++) LUT[i] = srgbToLinear(i);

function getSampleCtx(): CanvasRenderingContext2D | null {
  if (sampleCtx) return sampleCtx;
  if (typeof document === 'undefined') return null;
  sampleCanvas = document.createElement('canvas');
  sampleCanvas.width = SAMPLE_W;
  sampleCanvas.height = SAMPLE_H;
  sampleCtx = sampleCanvas.getContext('2d', { willReadFrequently: true });
  return sampleCtx;
}

/**
 * 화면에 보이는 그대로의 영상/캔버스를 작게 줄여 분석.
 * @param mirrored 전면 카메라처럼 좌우가 뒤집혀 보이는 경우
 */
export function sampleDrawable(
  src: HTMLVideoElement | HTMLCanvasElement,
  srcW: number,
  srcH: number,
  viewW: number,
  viewH: number,
  mirrored = false,
): boolean {
  const ctx = getSampleCtx();
  if (!ctx || srcW < 2 || srcH < 2) return false;
  // 화면(object-fit: cover)에 실제로 보이는 영역만 잘라서 사용
  const viewAspect = viewW / Math.max(1, viewH);
  const srcAspect = srcW / srcH;
  let sx = 0;
  let sy = 0;
  let sw = srcW;
  let sh = srcH;
  if (srcAspect > viewAspect) {
    sw = srcH * viewAspect;
    sx = (srcW - sw) / 2;
  } else {
    sh = srcW / viewAspect;
    sy = (srcH - sh) / 2;
  }
  try {
    ctx.save();
    if (mirrored) {
      ctx.translate(SAMPLE_W, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(src, sx, sy, sw, sh, 0, 0, SAMPLE_W, SAMPLE_H);
    ctx.restore();
    const img = ctx.getImageData(0, 0, SAMPLE_W, SAMPLE_H);
    analyzePixels(img.data, SAMPLE_W, SAMPLE_H);
    return true;
  } catch {
    return false;
  }
}

/** RGBA 픽셀(위→아래 행 순서, 화면 방향)을 분석해 realLight 갱신 */
export function analyzePixels(px: Uint8ClampedArray | Uint8Array, w: number, h: number) {
  let r = 0;
  let g = 0;
  let b = 0;
  let tr = 0;
  let tg = 0;
  let tb = 0;
  let br = 0;
  let bg = 0;
  let bb = 0;
  let sumL = 0;
  let sumL2 = 0;
  const n = w * h;
  const lum = new Float32Array(n);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const lr = LUT[px[i]];
      const lg = LUT[px[i + 1]];
      const lb = LUT[px[i + 2]];
      r += lr;
      g += lg;
      b += lb;
      if (y < h * 0.4) {
        tr += lr;
        tg += lg;
        tb += lb;
      } else if (y > h * 0.6) {
        br += lr;
        bg += lg;
        bb += lb;
      }
      const l = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
      lum[y * w + x] = l;
      sumL += l;
      sumL2 += l * l;
    }
  }
  r /= n;
  g /= n;
  b /= n;
  const band = Math.max(1, Math.round(h * 0.4) * w);
  tr /= band;
  tg /= band;
  tb /= band;
  br /= band;
  bg /= band;
  bb /= band;
  const meanL = sumL / n;
  const stdL = Math.sqrt(Math.max(0, sumL2 / n - meanL * meanL));

  // 화이트밸런스: 평균색을 휘도 1로 정규화 후 절반만 반영 (사진 자체 색감은 카메라가 이미 보정하므로)
  const avgL = Math.max(1e-4, 0.2126 * r + 0.7152 * g + 0.0722 * b);
  const k = 0.55;
  const tint = realLight.tint;
  tint.setRGB(
    THREE.MathUtils.clamp(1 + (r / avgL - 1) * k, 0.65, 1.4),
    THREE.MathUtils.clamp(1 + (g / avgL - 1) * k, 0.65, 1.4),
    THREE.MathUtils.clamp(1 + (b / avgL - 1) * k, 0.65, 1.4),
  );

  // 밝기: 휴대폰 카메라는 자동 노출이라 평균이 비슷해지지만, 어두운 방은 확실히 낮게 나옴
  realLight.brightness = THREE.MathUtils.clamp(Math.pow(meanL / 0.16, 0.45), 0.42, 1.28);

  // 위·아래 색 (정규화해서 색 정보 위주로, 밝기는 따로)
  const norm = (cr: number, cg: number, cb: number, out: THREE.Color, floor: number) => {
    const l = Math.max(1e-4, 0.2126 * cr + 0.7152 * cg + 0.0722 * cb);
    const rel = THREE.MathUtils.clamp(Math.pow(l / Math.max(1e-4, meanL), 0.5), 0.55, 1.35);
    out.setRGB(
      THREE.MathUtils.clamp((cr / l) * rel, floor, 1.6),
      THREE.MathUtils.clamp((cg / l) * rel, floor, 1.6),
      THREE.MathUtils.clamp((cb / l) * rel, floor, 1.6),
    );
  };
  norm(tr, tg, tb, realLight.sky, 0.3);
  norm(br, bg, bb, realLight.ground, 0.25);

  // 빛 방향 힌트: 가장 밝은 10% 영역의 무게중심 (화면 중심 기준)
  const sorted = Array.from(lum).sort((a, c) => a - c);
  const thresh = sorted[Math.floor(n * 0.9)];
  let cx = 0;
  let cy = 0;
  let wsum = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const l = lum[y * w + x];
      if (l < thresh) continue;
      const wt = l - thresh + 1e-4;
      cx += ((x + 0.5) / w - 0.5) * 2 * wt;
      cy += (0.5 - (y + 0.5) / h) * 2 * wt;
      wsum += wt;
    }
  }
  if (wsum > 0) {
    cx /= wsum;
    cy /= wsum;
  }
  const peak = sorted[n - 1];
  // 밝은 곳이 평균보다 확실히 밝고 한쪽에 몰려 있을수록 "방향이 뚜렷한 빛"
  const contrast = THREE.MathUtils.clamp(stdL / Math.max(1e-4, meanL), 0, 1.5);
  const peakRatio = THREE.MathUtils.clamp(peak / Math.max(1e-4, meanL) / 6, 0, 1);
  const offCenter = THREE.MathUtils.clamp(Math.hypot(cx, cy) * 1.4, 0, 1);
  realLight.screenHint = { x: cx, y: cy, strength: THREE.MathUtils.clamp(peakRatio * 0.6 + offCenter * 0.4, 0, 1) };
  realLight.directional = THREE.MathUtils.clamp(0.15 + contrast * 0.45 + peakRatio * 0.3, 0.15, 0.95);

  realLight.env = buildEnvFromScreen(px, w, h, tr, tg, tb, br, bg, bb);
  realLight.source = 'image';
  realLight.updatedAt = performance.now();
}

/**
 * 화면 이미지로 360° 환경 지도(정거리 원통, 64×32) 만들기
 *  - 위쪽 띠: 화면 위쪽 평균색 (벽·천장)
 *  - 가운데: 화면 가로줄을 앞쪽에, 좌우 뒤집은 것을 뒤쪽에 (사방이 비슷한 방이라고 가정)
 *  - 아래쪽: 화면 아래 평균색 (바닥)
 * PMREM 으로 흐리게 만들어 쓰므로 거친 근사로도 털·눈 반사 색이 방과 자연스럽게 맞음
 */
function buildEnvFromScreen(
  px: Uint8ClampedArray | Uint8Array,
  w: number,
  h: number,
  tr: number,
  tg: number,
  tb: number,
  br: number,
  bg: number,
  bb: number,
): EnvImage {
  const EW = 64;
  const EH = 32;
  const out = new Uint8Array(EW * EH * 4);
  const toS = (v: number) => {
    const c = Math.max(0, v);
    const s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
    return Math.round(THREE.MathUtils.clamp(s, 0, 1) * 255);
  };
  for (let y = 0; y < EH; y++) {
    const v = y / (EH - 1); // 0 = 위(천장), 1 = 아래(바닥)
    for (let x = 0; x < EW; x++) {
      const u = x / EW; // 0~1 둘레
      // 둘레 → 화면 x (앞쪽 반원은 그대로, 뒤쪽 반원은 거울)
      const around = (u * 2) % 1;
      const sxN = u < 0.5 ? around : 1 - around;
      // 높이 → 화면 y (가운데 띠만 화면 사용)
      const mid = THREE.MathUtils.clamp((v - 0.25) / 0.5, 0, 1);
      const sx = Math.min(w - 1, Math.floor(sxN * w));
      const sy = Math.min(h - 1, Math.floor(mid * h));
      const i = (sy * w + sx) * 4;
      let lr = LUT[px[i]];
      let lg = LUT[px[i + 1]];
      let lb = LUT[px[i + 2]];
      // 위·아래로 갈수록 평균색으로 녹여 이음새 없애기
      const topW = THREE.MathUtils.smoothstep(0.35, 0.05, v);
      const botW = THREE.MathUtils.smoothstep(0.65, 0.95, v);
      lr = lr * (1 - topW - botW) + tr * 1.15 * topW + br * botW;
      lg = lg * (1 - topW - botW) + tg * 1.15 * topW + bg * botW;
      lb = lb * (1 - topW - botW) + tb * 1.15 * topW + bb * botW;
      const o = (y * EW + x) * 4;
      out[o] = toS(lr);
      out[o + 1] = toS(lg);
      out[o + 2] = toS(lb);
      out[o + 3] = 255;
    }
  }
  return { data: out, width: EW, height: EH, version: ++envVersion };
}

/* =====================================================================
 * WebXR 조명 추정 (ARCore)
 * ===================================================================== */
/** 구면조화 9계수(RGB) → 방향 d 에서의 복사 휘도 */
function evalSH(sh: Float32Array, x: number, y: number, z: number, out: number[]) {
  const c = [
    0.282095,
    0.488603 * y,
    0.488603 * z,
    0.488603 * x,
    1.092548 * x * y,
    1.092548 * y * z,
    0.315392 * (3 * z * z - 1),
    1.092548 * x * z,
    0.546274 * (x * x - y * y),
  ];
  out[0] = 0;
  out[1] = 0;
  out[2] = 0;
  for (let i = 0; i < 9; i++) {
    out[0] += sh[i * 3] * c[i];
    out[1] += sh[i * 3 + 1] * c[i];
    out[2] += sh[i * 3 + 2] * c[i];
  }
}

export function applyXRLightEstimate(
  sh: Float32Array | null,
  intensity: { x: number; y: number; z: number } | null,
  dirWorld: THREE.Vector3 | null,
) {
  if (intensity) {
    const l = Math.max(1e-4, 0.2126 * intensity.x + 0.7152 * intensity.y + 0.0722 * intensity.z);
    realLight.tint.setRGB(
      THREE.MathUtils.clamp(1 + (intensity.x / l - 1) * 0.6, 0.65, 1.4),
      THREE.MathUtils.clamp(1 + (intensity.y / l - 1) * 0.6, 0.65, 1.4),
      THREE.MathUtils.clamp(1 + (intensity.z / l - 1) * 0.6, 0.65, 1.4),
    );
    realLight.brightness = THREE.MathUtils.clamp(Math.pow(l / 1.2, 0.4), 0.42, 1.28);
    realLight.directional = THREE.MathUtils.clamp(0.25 + l * 0.18, 0.2, 0.9);
  }
  if (dirWorld) realLight.worldDir = dirWorld.clone().normalize();
  if (sh) {
    const tmp = [0, 0, 0];
    const EW = 32;
    const EH = 16;
    const out = new Uint8Array(EW * EH * 4);
    let maxV = 1e-4;
    const vals = new Float32Array(EW * EH * 3);
    for (let y = 0; y < EH; y++) {
      const theta = ((y + 0.5) / EH) * Math.PI;
      for (let x = 0; x < EW; x++) {
        const phi = ((x + 0.5) / EW) * Math.PI * 2;
        const dx = Math.sin(theta) * Math.sin(phi);
        const dy = Math.cos(theta);
        const dz = Math.sin(theta) * Math.cos(phi);
        // WebXR SH 는 (x, y, z) 순서 기저 사용
        evalSH(sh, dx, dy, dz, tmp);
        const o = (y * EW + x) * 3;
        vals[o] = Math.max(0, tmp[0]);
        vals[o + 1] = Math.max(0, tmp[1]);
        vals[o + 2] = Math.max(0, tmp[2]);
        maxV = Math.max(maxV, vals[o], vals[o + 1], vals[o + 2]);
      }
    }
    // 위/아래 색
    evalSH(sh, 0, 1, 0, tmp);
    const up = tmp.slice();
    evalSH(sh, 0, -1, 0, tmp);
    const down = tmp.slice();
    const lUp = Math.max(1e-4, 0.2126 * up[0] + 0.7152 * up[1] + 0.0722 * up[2]);
    const lDown = Math.max(1e-4, 0.2126 * down[0] + 0.7152 * down[1] + 0.0722 * down[2]);
    const lMid = (lUp + lDown) / 2;
    realLight.sky.setRGB(up[0] / lMid, up[1] / lMid, up[2] / lMid);
    realLight.ground.setRGB(down[0] / lMid, down[1] / lMid, down[2] / lMid);
    for (let i = 0; i < EW * EH; i++) {
      for (let c = 0; c < 3; c++) {
        const v = vals[i * 3 + c] / maxV;
        out[i * 4 + c] = Math.round(Math.pow(THREE.MathUtils.clamp(v, 0, 1), 1 / 2.2) * 255);
      }
      out[i * 4 + 3] = 255;
    }
    realLight.env = { data: out, width: EW, height: EH, version: ++envVersion };
  }
  realLight.source = 'xr';
  realLight.updatedAt = performance.now();
}
