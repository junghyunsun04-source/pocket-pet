/**
 * 실제 공간(AR)에 놓은 강아지 살림살이 — 쉼터(방석)와 밥그릇
 *  좌표: 펫을 놓은 면 기준 (원점 = 놓은 자리, y = 0 이 그 면), 단위 미터
 *  - 방석: 졸리거나 피곤하면 걸어가서 그 위에서 쉼/잠
 *  - 밥그릇: "밥 주기"를 누르면 사료가 그릇에 담기고 강아지가 와서 먹음.
 *            배고프면 빈 그릇 앞에서 킁킁거리며 쳐다봄
 */
export interface PlacedProp {
  x: number;
  z: number;
  rotY: number;
}

export const arProps = {
  bed: null as PlacedProp | null,
  bowl: null as (PlacedProp & { food: number }) | null,
  /** 지금 놓는 중인 물건 (미리보기) */
  placing: null as 'bed' | 'bowl' | null,
  /** 미리보기 위치 (화면 가운데 → 바닥) */
  preview: null as (PlacedProp & { ok: boolean }) | null,
  /** 펫 크기 단위 (방석·그릇 크기 맞춤) */
  unit: 0.22,
  version: 0,
};

/** 방석 반지름 · 그릇 반지름 (미터, 펫 크기에 비례) */
export const bedRadius = () => arProps.unit * 0.78;
export const bowlRadius = () => arProps.unit * 0.24;

export function resetArProps() {
  arProps.bed = null;
  arProps.bowl = null;
  arProps.placing = null;
  arProps.preview = null;
  arProps.version++;
}

/** 지도에서 그 자리가 밥그릇에 막혀 있는지 (강아지는 그릇 앞에서 멈춤) */
export function blockedByProps(x: number, z: number, r: number): boolean {
  const b = arProps.bowl;
  if (b && Math.hypot(x - b.x, z - b.z) < bowlRadius() + r * 0.6) return true;
  return false;
}

// 점검용: 주소에 ?debugmap 이 있으면 콘솔에서 살림살이를 직접 놓아 볼 수 있게
if (typeof window !== 'undefined' && window.location.search.includes('debugmap')) {
  (window as unknown as { __arProps: typeof arProps }).__arProps = arProps;
}
