import * as THREE from 'three';
import { USDZExporter } from 'three/examples/jsm/exporters/USDZExporter.js';
import { isLikelyMobile } from './xr8';

/* =====================================================================
 * "진짜 공간 인식" AR
 *
 *  - 안드로이드 Chrome (ARCore 지원 기기) : WebXR immersive-ar + hit-test (기기 내장 ARCore)
 *  - 아이폰 / 그 외 모바일 브라우저        : 8th Wall 엔진 SLAM (브라우저 안에서 직접 공간 인식)
 *      → 두 방식 모두 앱 안에서 실제 바닥·책상을 인식하고, 펫이 그 위에 고정된 채
 *        간식·놀기·쓰다듬기·자율 행동을 그대로 함
 *  - 위가 실패할 때 아이폰 예비 수단       : AR Quick Look (USDZ, 정지 모델)
 *  - PC                                   : 지원 안 함
 * ===================================================================== */

export type RealARSupport = 'webxr' | 'xr8' | 'quicklook' | 'none';

/** 실제 세계 기준 기본 펫 크기 (Quick Look 등): 1 단위 모델 → 0.22 m */
export const REAL_WORLD_UNIT = 0.22;

/**
 * 실제 공간에 놓을 때의 펫 크기 (모델 1 단위 = 키 약 1 → 미터)
 *  - 바닥: 키 약 22cm (강아지 새끼 정도)
 *  - 책상·테이블·침대 위: 키 약 15cm (책상 위에 올려 둔 느낌)
 * 카메라와 면 사이 높이로 바닥인지 책상인지 구분 (폰을 든 높이 ≈ 1.2~1.6m)
 */
export const AR_UNIT_FLOOR = 0.22;
export const AR_UNIT_TABLE = 0.15;
export function arUnitForSurface(cameraHeightAboveSurface: number): number {
  return cameraHeightAboveSurface > 0.85 ? AR_UNIT_FLOOR : AR_UNIT_TABLE;
}

export function canQuickLook(): boolean {
  if (typeof document === 'undefined') return false;
  const a = document.createElement('a');
  return Boolean(a.relList && a.relList.supports && a.relList.supports('ar'));
}

export async function detectRealAR(): Promise<RealARSupport> {
  try {
    const xr = typeof navigator !== 'undefined' ? navigator.xr : undefined;
    if (xr && (await xr.isSessionSupported('immersive-ar'))) return 'webxr';
  } catch {
    /* 보안 컨텍스트가 아니거나 권한 정책으로 막힘 */
  }
  if (isLikelyMobile()) return 'xr8';
  if (canQuickLook()) return 'quicklook';
  return 'none';
}

/**
 * WebXR AR 세션 시작.
 * ⚠️ 반드시 버튼 클릭 핸들러 안에서 (다른 await 없이) 호출해야 합니다.
 * domOverlayRoot 를 넘기면 AR 화면 위에 기존 HUD(버튼·게이지)가 그대로 보입니다.
 */
export function requestXRSession(domOverlayRoot: HTMLElement | null): Promise<XRSession> {
  const xr = navigator.xr;
  if (!xr) return Promise.reject(new Error('WebXR not available'));
  const init: XRSessionInit = {
    requiredFeatures: ['hit-test'],
    // depth-sensing: 실제 깊이로 손·가구 뒤에 펫이 자연스럽게 가려짐 (지원 기기)
    optionalFeatures: ['dom-overlay', 'local-floor', 'light-estimation', 'anchors', 'depth-sensing'],
  };
  (init as XRSessionInit & { depthSensing?: unknown }).depthSensing = {
    usagePreference: ['gpu-optimized', 'cpu-optimized'],
    dataFormatPreference: ['luminance-alpha', 'float32'],
  };
  if (domOverlayRoot) {
    (init as XRSessionInit & { domOverlay?: { root: Element } }).domOverlay = { root: domOverlayRoot };
  }
  return xr.requestSession('immersive-ar', init);
}

/* =====================================================================
 * 아이폰 AR Quick Look
 * ===================================================================== */

/**
 * 현재 펫 3D 오브젝트를 실제 크기의 USDZ 로 변환해 blob URL 반환.
 *  - USDZ 는 MeshStandardMaterial 만 지원 → 눈 하이라이트(MeshBasic)는 발광 재질로 교체
 *  - 숨겨진 메시(반달눈/감은눈)는 자동으로 제외 (traverseVisible)
 *  - 현재 위치·회전은 초기화하고 바닥(y=0)에 서도록 배치
 */
export async function exportPetUsdz(source: THREE.Object3D, meters = REAL_WORLD_UNIT): Promise<string> {
  const clone = source.clone(true);
  clone.position.set(0, 0, 0);
  clone.rotation.set(0, 0, 0);
  clone.scale.setScalar(1);

  const replaced: THREE.Material[] = [];
  clone.traverse((obj) => {
    // 털 셸 등 실시간 전용 오브젝트는 내보내지 않음
    if (obj.userData.noExport) obj.visible = false;
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mat = mesh.material as THREE.Material;
    if (mat && !(mat as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
      const basic = mat as THREE.MeshBasicMaterial;
      const color = basic.color ? basic.color.clone() : new THREE.Color('#ffffff');
      const std = new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 1,
        roughness: 0.2,
        metalness: 0,
      });
      replaced.push(std);
      mesh.material = std;
    }
  });

  const root = new THREE.Group();
  root.scale.setScalar(meters);
  root.add(clone);
  root.updateMatrixWorld(true);

  const exporter = new USDZExporter();
  const data = await exporter.parseAsync(root, {
    quickLookCompatible: true,
    ar: { anchoring: { type: 'plane' }, planeAnchoring: { alignment: 'horizontal' } },
  });

  replaced.forEach((m) => m.dispose());
  const blob = new Blob([new Uint8Array(data)], { type: 'model/vnd.usdz+zip' });
  return URL.createObjectURL(blob);
}

/** AR Quick Look 열기 (iOS: <a rel="ar"> 안에 <img> 가 있어야 AR 로 열림) */
export function openQuickLook(usdzUrl: string, fileName = 'pocket-pet.usdz'): void {
  const anchor = document.createElement('a');
  anchor.setAttribute('rel', 'ar');
  anchor.setAttribute('download', fileName);
  anchor.appendChild(document.createElement('img'));
  anchor.href = `${usdzUrl}#allowsContentScaling=1`;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  window.setTimeout(() => anchor.remove(), 1000);
}
