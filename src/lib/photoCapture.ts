import * as THREE from 'three';
import { petRegistry } from './petRegistry';
import { realLight } from './realLight';

/**
 * 사진 찍기: 카메라 영상(실제 방) + 3D 펫을 한 장으로 합성
 *
 *  - 일반 카메라 모드 : 배경 <video> 프레임 + 3D 캔버스
 *  - 8th Wall (아이폰 실제 공간): 엔진이 카메라 영상을 그린 "바로 그 프레임"에 3D 를 겹쳐 캡처
 *    (엔진 캔버스는 프레임이 끝나면 지워질 수 있어서 렌더 직후에 읽어야 함)
 *  - 스튜디오 모드   : 3D 방 그대로
 *  - WebXR(안드로이드): 브라우저가 카메라 영상을 직접 합성해 웹에서 읽을 수 없음 → 3D 만 부드러운 배경 위에
 */

export interface CapturedPhoto {
  canvas: HTMLCanvasElement;
  /** 사진 안에서 펫(머리~몸 가운데)의 위치 0~1 */
  focus: { x: number; y: number };
  /** 사진 높이 대비 펫이 차지하는 대략적인 크기 0~1 */
  petSize: number;
  /** 배경이 실제 카메라 영상인지 */
  real: boolean;
}

export const captureBridge = {
  gl: null as THREE.WebGLRenderer | null,
  camera: null as THREE.Camera | null,
  /** 8th Wall 엔진 캔버스 (실제 공간 모드일 때만) */
  engineCanvas: null as HTMLCanvasElement | null,
  /** 8th Wall 렌더 직후에 채워 줄 요청 */
  pendingEngine: null as ((c: HTMLCanvasElement) => void) | null,
  /** WebXR 중인지 (카메라 영상을 읽을 수 없음) */
  webxr: false,
  scene: null as THREE.Scene | null,
};

/**
 * WebXR 중에는 캔버스가 아니라 XR 화면에 그려지므로, 3D 를 따로 한 번 더 그려서 읽음.
 * (렌더 타깃에는 톤매핑·sRGB 변환이 안 들어가서 CPU 에서 ACES + 감마를 근사 적용)
 */
function renderXRSnapshot(): HTMLCanvasElement | null {
  const gl = captureBridge.gl;
  const scene = captureBridge.scene;
  if (!gl || !scene) return null;
  const xrCam = gl.xr.getCamera();
  const cam = (xrCam.cameras[0] as THREE.PerspectiveCamera | undefined) ?? (captureBridge.camera as THREE.PerspectiveCamera | null);
  if (!cam) return null;
  const w = 960;
  const h = Math.round(w * 16 / 9);
  const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.UnsignedByteType });
  const wasXR = gl.xr.enabled;
  const prevBg = scene.background;
  try {
    gl.xr.enabled = false;
    scene.background = null;
    gl.setRenderTarget(rt);
    gl.setClearColor(0x000000, 0);
    gl.clear();
    gl.render(scene, cam);
    const px = new Uint8Array(w * h * 4);
    gl.readRenderTargetPixels(rt, 0, 0, w, h, px);
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    const ctx = out.getContext('2d')!;
    const img = ctx.createImageData(w, h);
    const exp = gl.toneMappingExposure;
    const aces = (x: number) => {
      const v = x * exp * 0.6;
      const t = (v * (2.51 * v + 0.03)) / (v * (2.43 * v + 0.59) + 0.14);
      const c = Math.min(1, Math.max(0, t));
      return Math.round((c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055) * 255);
    };
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const si = ((h - 1 - y) * w + x) * 4;
        const di = (y * w + x) * 4;
        img.data[di] = aces(px[si] / 255);
        img.data[di + 1] = aces(px[si + 1] / 255);
        img.data[di + 2] = aces(px[si + 2] / 255);
        img.data[di + 3] = px[si + 3];
      }
    }
    ctx.putImageData(img, 0, 0);
    return out;
  } catch {
    return null;
  } finally {
    gl.setRenderTarget(null);
    gl.xr.enabled = wasXR;
    scene.background = prevBg;
    rt.dispose();
  }
}

function compose(bg: HTMLVideoElement | HTMLCanvasElement | null, fg: HTMLCanvasElement, mirrored = false): HTMLCanvasElement {
  const w = fg.width;
  const h = fg.height;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d')!;
  if (bg) {
    const bw = bg instanceof HTMLVideoElement ? bg.videoWidth : bg.width;
    const bh = bg instanceof HTMLVideoElement ? bg.videoHeight : bg.height;
    if (bw > 1 && bh > 1) {
      // object-fit: cover 와 똑같이 잘라 그리기
      const scale = Math.max(w / bw, h / bh);
      const dw = bw * scale;
      const dh = bh * scale;
      ctx.save();
      if (mirrored) {
        ctx.translate(w, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(bg, (w - dw) / 2, (h - dh) / 2, dw, dh);
      ctx.restore();
    }
  } else if (captureBridge.webxr) {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#FBEFE6');
    g.addColorStop(1, '#EFE3F7');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }
  ctx.drawImage(fg, 0, 0, w, h);
  return out;
}

function petFocus(): { focus: { x: number; y: number }; petSize: number } {
  const cam = captureBridge.camera;
  const pet = petRegistry.object;
  if (!cam || !pet) return { focus: { x: 0.5, y: 0.55 }, petSize: 0.4 };
  pet.updateMatrixWorld();
  const s = pet.scale.y || 1;
  const base = new THREE.Vector3();
  pet.getWorldPosition(base);
  const top = base.clone().add(new THREE.Vector3(0, 1.0 * s, 0));
  const mid = base.clone().add(new THREE.Vector3(0, 0.5 * s, 0));
  const pb = base.clone().project(cam);
  const pt = top.project(cam);
  const pm = mid.project(cam);
  const size = Math.abs(pt.y - pb.y) / 2;
  return {
    focus: { x: THREE.MathUtils.clamp((pm.x + 1) / 2, 0.1, 0.9), y: THREE.MathUtils.clamp((1 - pm.y) / 2, 0.1, 0.9) },
    petSize: THREE.MathUtils.clamp(size, 0.08, 1),
  };
}

export function capturePhoto(): Promise<CapturedPhoto | null> {
  const gl = captureBridge.gl;
  if (!gl) return Promise.resolve(null);
  const fg = gl.domElement;

  // 8th Wall: 다음 렌더 직후에 캡처
  if (captureBridge.engineCanvas) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (c: HTMLCanvasElement) => {
        if (done) return;
        done = true;
        captureBridge.pendingEngine = null;
        resolve({ canvas: c, ...petFocus(), real: true });
      };
      captureBridge.pendingEngine = finish;
      // 엔진이 멈춰 있으면 3D 만이라도
      window.setTimeout(() => finish(compose(null, fg)), 700);
    });
  }

  if (captureBridge.webxr) {
    const snap = renderXRSnapshot();
    if (snap) {
      const cam = captureBridge.gl?.xr.getCamera().cameras[0] ?? null;
      const prevCam = captureBridge.camera;
      if (cam) captureBridge.camera = cam;
      const f = petFocus();
      captureBridge.camera = prevCam;
      return Promise.resolve({ canvas: compose(null, snap), ...f, real: false });
    }
  }

  const video = realLight.video;
  const useVideo = Boolean(video && video.readyState >= 2 && video.videoWidth > 0);
  const mirrored = useVideo && getComputedStyle(video!).transform.includes('-1');
  return Promise.resolve({
    canvas: compose(useVideo ? video : null, fg, mirrored),
    ...petFocus(),
    real: useVideo,
  });
}

/** 8th Wall 브리지가 렌더 직후 호출 */
export function fulfillEngineCapture() {
  const req = captureBridge.pendingEngine;
  const engine = captureBridge.engineCanvas;
  const gl = captureBridge.gl;
  if (!req || !engine || !gl) return;
  req(compose(engine, gl.domElement));
}
