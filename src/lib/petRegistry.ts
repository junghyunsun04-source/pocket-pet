import type { Object3D } from 'three';

/**
 * 현재 화면에 떠 있는 펫 3D 오브젝트를 React 바깥(App)에서 참조하기 위한 작은 저장소.
 * 아이폰 AR Quick Look 용 USDZ 내보내기, 3단계 포토카드 캡처 등에서 사용합니다.
 */
export const petRegistry: { object: Object3D | null } = {
  object: null,
};
