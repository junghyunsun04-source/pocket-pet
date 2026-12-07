import * as THREE from 'three';

/**
 * 손 인식 결과 (MediaPipe 손 랜드마크 → 3D)
 *  handTracking.ts 가 채우고, ARScene(손 가림막)·PetActor(다가오기·쓰다듬기)가 읽음
 */
export const handState = {
  /** 손이 보이는지 */
  present: false,
  /** 손바닥을 펴서 내밀고 있는지 */
  open: false,
  /** 손바닥 중심의 화면 좌표 (NDC, -1~1) */
  ndc: new THREE.Vector2(),
  /** 손바닥 중심 3D 위치 (장면 좌표) — 실제 공간 AR 에서만 정확 */
  world: new THREE.Vector3(),
  hasWorld: false,
  /** 21개 랜드마크 3D (가림막용) */
  points: Array.from({ length: 21 }, () => new THREE.Vector3()),
  /** 손 이동 속도 (장면 단위/초) */
  speed: 0,
  /** 화면상 이동 속도 (NDC/초) */
  screenSpeed: 0,
  /** 손바닥을 편 채로 비교적 가만히 내밀고 있는 시간 (초) */
  steadyFor: 0,
  /** 손 크기 (NDC, 손목~가운데 손가락 뿌리) */
  size: 0,
  updatedAt: 0,
  /** 손 인식 상태 (UI 표시용) */
  status: 'off' as 'off' | 'loading' | 'ready' | 'error',
};

export function clearHand() {
  handState.present = false;
  handState.open = false;
  handState.hasWorld = false;
  handState.steadyFor = 0;
  handState.speed = 0;
  handState.screenSpeed = 0;
}
