import type { OrientationPermission } from '../types/pet';

/**
 * 자이로(DeviceOrientation) 상태를 React 렌더링과 분리된 모듈 스토어로 관리합니다.
 * useFrame 안에서 매 프레임 읽기만 하므로 리렌더링이 전혀 발생하지 않습니다.
 */
export interface OrientationState {
  enabled: boolean;
  /** 기준 자세 대비 앞뒤 기울기 변화량 (도) */
  pitch: number;
  /** 기준 자세 대비 좌우 기울기 변화량 (도) */
  yaw: number;
}

export const orientationState: OrientationState = {
  enabled: false,
  pitch: 0,
  yaw: 0,
};

let baseBeta: number | null = null;
let baseGamma: number | null = null;
let listening = false;

type DeviceOrientationEventWithPermission = typeof DeviceOrientationEvent & {
  requestPermission?: () => Promise<'granted' | 'denied'>;
};

/**
 * ⚠️ iOS 13+ : 반드시 "사용자 클릭 핸들러" 안에서, 다른 await 보다 먼저 호출해야 합니다.
 * (async 함수의 첫 await 이전 코드는 동기적으로 실행되므로 사용자 제스처가 유지됩니다.)
 */
export async function requestOrientationPermission(): Promise<OrientationPermission> {
  if (typeof window === 'undefined' || typeof DeviceOrientationEvent === 'undefined') {
    return 'unsupported';
  }

  const DOE = DeviceOrientationEvent as DeviceOrientationEventWithPermission;
  const DME = (typeof DeviceMotionEvent !== 'undefined' ? DeviceMotionEvent : undefined) as
    | (typeof DeviceMotionEvent & { requestPermission?: () => Promise<'granted' | 'denied'> })
    | undefined;

  if (typeof DOE.requestPermission === 'function') {
    // 실제 공간 AR(8th Wall SLAM)은 방향 + 가속도(모션) 둘 다 필요 → 같은 제스처 안에서 둘 다 요청
    const orientationRequest = DOE.requestPermission();
    const motionRequest =
      DME && typeof DME.requestPermission === 'function' ? DME.requestPermission() : Promise.resolve('granted' as const);
    try {
      const [orientation, motion] = await Promise.all([orientationRequest, motionRequest.catch(() => 'denied' as const)]);
      return orientation === 'granted' && motion === 'granted' ? 'granted' : 'denied';
    } catch {
      // 사용자 제스처 밖에서 호출되었거나, 비보안(http) 컨텍스트인 경우
      return 'denied';
    }
  }

  // 안드로이드 Chrome / 구형 iOS: 별도 권한 요청 없이 사용 가능
  return 'granted';
}

function getScreenAngle(): number {
  if (typeof screen !== 'undefined' && screen.orientation && typeof screen.orientation.angle === 'number') {
    return screen.orientation.angle;
  }
  const legacy = (window as unknown as { orientation?: number }).orientation;
  return typeof legacy === 'number' ? legacy : 0;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function handleOrientation(event: DeviceOrientationEvent): void {
  if (event.beta == null || event.gamma == null) return;

  // 화면 회전(가로 모드)에 맞게 축을 보정
  const angle = getScreenAngle();
  let beta = event.beta;
  let gamma = event.gamma;
  if (angle === 90) {
    beta = -event.gamma;
    gamma = event.beta;
  } else if (angle === -90 || angle === 270) {
    beta = event.gamma;
    gamma = -event.beta;
  } else if (angle === 180) {
    beta = -event.beta;
    gamma = -event.gamma;
  }

  if (baseBeta === null || baseGamma === null) {
    baseBeta = beta;
    baseGamma = gamma;
  }

  // 사용자가 폰을 잡는 자세가 바뀌어도 서서히 중앙으로 복귀 (드리프트 보정)
  baseBeta += (beta - baseBeta) * 0.015;
  baseGamma += (gamma - baseGamma) * 0.015;

  orientationState.pitch = clamp(beta - baseBeta, -25, 25);
  orientationState.yaw = clamp(gamma - baseGamma, -25, 25);
  orientationState.enabled = true;
}

export function startOrientationTracking(): void {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  baseBeta = null;
  baseGamma = null;
  window.addEventListener('deviceorientation', handleOrientation, true);
}

export function stopOrientationTracking(): void {
  if (!listening) return;
  listening = false;
  window.removeEventListener('deviceorientation', handleOrientation, true);
  orientationState.enabled = false;
  orientationState.pitch = 0;
  orientationState.yaw = 0;
}
