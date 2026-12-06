/* =====================================================================
 * 8th Wall Engine (SLAM) 연동 — 아이폰 사파리에서도 "진짜 공간 인식"
 *
 *  아이폰 사파리는 WebXR 을 지원하지 않지만, 8th Wall 엔진은 카메라 영상과
 *  자이로를 이용해 브라우저 안에서 직접 6DoF 월드 트래킹(SLAM)을 합니다.
 *   - 실제 바닥·책상 위의 점을 찾아내는 hitTest
 *   - 카메라 위치·회전 + 실제 카메라 렌즈에 맞춘 투영 행렬(intrinsics)
 *   - absolute 스케일: 단위가 실제 미터
 *
 *  구조
 *   - 엔진이 자기 캔버스(<canvas>)에 카메라 영상을 그림 (GlTextureRenderer)
 *   - 우리는 그 위에 투명한 R3F 캔버스를 겹치고, 매 프레임 엔진이 준
 *     카메라 포즈로 3D 카메라를 움직여 펫을 그림 (같은 프레임에 그려서 어긋남 없음)
 *
 *  라이선스: 8th Wall Distributed Engine Binary (Niantic Spatial XR Engine License)
 *   - 원본 그대로 배포, 유료 판매 앱의 핵심 기능으로 사용 금지
 *   - "This product includes the XR Engine software developed by Niantic Spatial, Inc."
 * ===================================================================== */

/* eslint-disable @typescript-eslint/no-explicit-any */
type XR8Api = any;

declare global {
  interface Window {
    XR8?: XR8Api;
  }
}

export interface XR8Reality {
  position: { x: number; y: number; z: number };
  rotation: { x: number; y: number; z: number; w: number };
  intrinsics: number[];
  trackingStatus?: 'LIMITED' | 'NORMAL';
  trackingReason?: string;
}

export interface XR8HitResult {
  type: 'FEATURE_POINT' | 'ESTIMATED_SURFACE' | 'DETECTED_SURFACE' | 'UNSPECIFIED';
  position: { x: number; y: number; z: number };
  rotation: { x: number; y: number; z: number; w: number };
  distance: number;
}

export type XR8Tracking = 'initializing' | 'limited' | 'normal';

export interface XR8Runtime {
  /** 엔진이 매 프레임(카메라 영상을 그린 직후) 호출 — 여기서 3D 를 렌더링 */
  onRender: ((reality: XR8Reality | null) => void) | null;
  /** 화면 좌표(0~1)에서 실제 공간의 점 찾기 */
  hitTest: (x: number, y: number, types?: XR8HitResult['type'][]) => XR8HitResult[];
  stop: () => void;
  /** 엔진이 카메라 영상을 그리는 캔버스 (현실 조명 분석용) */
  canvas: HTMLCanvasElement;
}

const ENGINE_SRC = `${import.meta.env.BASE_URL}external/xr/xr.js`;

let loadPromise: Promise<XR8Api> | null = null;

export function isLikelyMobile(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  const iPadOS = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
  return /iPhone|iPad|iPod|Android/i.test(ua) || iPadOS;
}

/** 엔진 스크립트(약 1MB + SLAM 5MB)를 한 번만 불러옴 */
export function loadXR8(): Promise<XR8Api> {
  if (typeof window === 'undefined') return Promise.reject(new Error('no window'));
  if (window.XR8) return Promise.resolve(window.XR8);
  if (loadPromise) return loadPromise;

  loadPromise = new Promise<XR8Api>((resolve, reject) => {
    const onLoaded = () => {
      if (window.XR8) resolve(window.XR8);
      else reject(new Error('XR8 not available'));
    };
    window.addEventListener('xrloaded', onLoaded, { once: true });

    const script = document.createElement('script');
    script.src = ENGINE_SRC;
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.setAttribute('data-preload-chunks', 'slam');
    script.onerror = () => {
      window.removeEventListener('xrloaded', onLoaded);
      loadPromise = null;
      reject(new Error('XR8 script failed to load'));
    };
    document.head.appendChild(script);
  }).then(async (XR8) => {
    // data-preload-chunks 가 이미 SLAM 을 불러오지만, 혹시 몰라 한 번 더 보장
    try {
      if (typeof XR8.loadChunk === 'function') await XR8.loadChunk('slam');
    } catch {
      /* 이미 로드됨 */
    }
    return XR8;
  });

  return loadPromise;
}

export function isXR8Compatible(XR8: XR8Api): boolean {
  try {
    return Boolean(
      XR8.XrDevice.isDeviceBrowserCompatible({ allowedDevices: XR8.XrConfig.device().MOBILE_AND_HEADSETS }),
    );
  } catch {
    return false;
  }
}

/* ---------------------------------------------------------------------
 * 카메라 영상 캔버스를 화면에 꽉 채우기 (영상 해상도보다 크게 만들지 않음)
 *  — 8th Wall XRExtras FullWindowCanvas 모듈의 계산 방식을 그대로 따름
 * ------------------------------------------------------------------- */
function fitCanvas(canvas: HTMLCanvasElement, videoW: number, videoH: number) {
  const ww = window.innerWidth * devicePixelRatio;
  const wh = window.innerHeight * devicePixelRatio;
  const ph = Math.max(ww, wh);
  const pw = Math.min(ww, wh);
  const pa = ph / pw;
  const pvh = Math.max(videoW, videoH) || ph;
  const pvw = Math.min(videoW, videoH) || pw;

  let ch = pvh;
  let cw = Math.round(pvh / pa);
  if (cw > pvw) {
    cw = pvw;
    ch = Math.round(pvw * pa);
  }
  if (cw > pw || ch > ph) {
    cw = pw;
    ch = ph;
  }
  if (ww > wh) {
    const tmp = cw;
    cw = ch;
    ch = tmp;
  }
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.width = Math.max(1, Math.round(cw));
  canvas.height = Math.max(1, Math.round(ch));
}

export interface XR8Callbacks {
  onTracking?: (tracking: XR8Tracking) => void;
  onCameraStatus?: (status: string) => void;
  onError?: (error: unknown) => void;
}

/**
 * 월드 트래킹 시작. (loadXR8() 이 끝난 뒤 호출)
 * 카메라 권한은 엔진이 직접 요청합니다. 동작(자이로) 권한은 시작 화면에서 미리 받아 둠.
 */
export function startXR8(XR8: XR8Api, canvas: HTMLCanvasElement, cb: XR8Callbacks = {}): XR8Runtime {
  let latest: XR8Reality | null = null;
  let video = { w: 0, h: 0 };
  let stopped = false;

  const runtime: XR8Runtime = {
    onRender: null,
    canvas,
    hitTest: (x, y, types = ['FEATURE_POINT', 'ESTIMATED_SURFACE', 'DETECTED_SURFACE']) => {
      try {
        return (XR8.XrController.hitTest(x, y, types) ??
          []) as XR8HitResult[];
      } catch {
        return [];
      }
    },
    stop: () => {
      if (stopped) return;
      stopped = true;
      window.removeEventListener('resize', onResize);
      try {
        XR8.stop();
      } catch {
        /* 이미 멈춤 */
      }
      try {
        XR8.clearCameraPipelineModules();
      } catch {
        /* noop */
      }
    },
  };

  const onResize = () => fitCanvas(canvas, video.w, video.h);

  const reportTracking = (status?: string, reason?: string) => {
    if (reason === 'INITIALIZING') cb.onTracking?.('initializing');
    else if (status === 'NORMAL') cb.onTracking?.('normal');
    else cb.onTracking?.('limited');
  };

  const bridgeModule = {
    name: 'pocketpet-bridge',
    onAttach: ({ videoWidth, videoHeight }: { videoWidth: number; videoHeight: number }) => {
      video = { w: videoWidth, h: videoHeight };
      fitCanvas(canvas, video.w, video.h);
      window.addEventListener('resize', onResize);
    },
    onVideoSizeChange: ({ videoWidth, videoHeight }: { videoWidth: number; videoHeight: number }) => {
      video = { w: videoWidth, h: videoHeight };
      fitCanvas(canvas, video.w, video.h);
    },
    onDeviceOrientationChange: () => fitCanvas(canvas, video.w, video.h),
    onStart: ({ canvasWidth, canvasHeight }: { canvasWidth: number; canvasHeight: number }) => {
      // 3D 장면의 기준: 시작 시 카메라가 원점 위, 정면(-Z)을 바라봄. absolute 모드에서 높이는 실제 폰 높이로 추정됨
      XR8.XrController.updateCameraProjectionMatrix({
        cam: { pixelRectWidth: canvasWidth, pixelRectHeight: canvasHeight, nearClipPlane: 0.01, farClipPlane: 100 },
        origin: { x: 0, y: 1.4, z: 0 },
        facing: { w: 1, x: 0, y: 0, z: 0 },
      });
    },
    onCameraStatusChange: ({ status }: { status: string }) => cb.onCameraStatus?.(status),
    onUpdate: ({ processCpuResult }: { processCpuResult?: { reality?: XR8Reality } }) => {
      const reality = processCpuResult?.reality;
      if (reality && reality.intrinsics) latest = reality;
    },
    onRender: () => {
      runtime.onRender?.(latest);
    },
    onException: (error: unknown) => cb.onError?.(error),
    listeners: [
      {
        event: 'reality.trackingstatus',
        process: ({ detail }: { detail: { status?: string; reason?: string } }) =>
          reportTracking(detail?.status, detail?.reason),
      },
    ],
  };

  XR8.XrController.configure({
    scale: 'absolute', // 실제 미터 단위 → 펫이 실제 크기로 보임
    disableWorldTracking: false,
    enableLighting: false,
  });
  XR8.addCameraPipelineModules([XR8.GlTextureRenderer.pipelineModule(), XR8.XrController.pipelineModule(), bridgeModule]);

  try {
    XR8.run({
      canvas,
      allowedDevices: XR8.XrConfig.device().MOBILE_AND_HEADSETS,
      cameraConfig: { direction: XR8.XrConfig.camera().BACK },
      sessionConfiguration: { disableXrTablet: true },
    });
  } catch (error) {
    runtime.stop();
    cb.onError?.(error);
  }

  cb.onTracking?.('initializing');
  return runtime;
}

/** 8th Wall 엔진 저작권 고지 (라이선스 요구사항) */
export const XR8_NOTICE = 'This product includes the XR Engine software developed by Niantic Spatial, Inc.';
