import { Suspense } from 'react';
import { Environment, Lightformer } from '@react-three/drei';
import { SafeBoundary } from './SafeBoundary';

/**
 * 네트워크 없이 만드는 대체 환경맵.
 * HDR 파일을 받아올 수 없을 때(오프라인, 외부 요청을 막는 호스팅 환경 등)에도
 * 눈·코의 윤기 있는 반사광이 사라지지 않도록 빛 판(Lightformer)으로 스튜디오 조명을 직접 구성합니다.
 */
function FallbackEnvironment() {
  return (
    <Environment resolution={128} frames={1} environmentIntensity={0.45}>
      <color attach="background" args={['#6E6168']} />
      {/* 위쪽 큰 소프트박스 */}
      <Lightformer form="rect" intensity={1.2} color="#FFF6EC" position={[0, 5, 0]} rotation-x={Math.PI / 2} scale={[10, 10, 1]} />
      {/* 오른쪽 앞 따뜻한 창문빛 */}
      <Lightformer form="rect" intensity={1.6} color="#FFE9D2" position={[4, 2, 3]} rotation-y={-Math.PI / 4} scale={[3, 4, 1]} />
      {/* 왼쪽 차가운 반사 */}
      <Lightformer form="rect" intensity={0.8} color="#DCE6FF" position={[-4, 1.5, 1]} rotation-y={Math.PI / 2} scale={[4, 3, 1]} />
      {/* 눈 하이라이트용 동그란 점광 */}
      <Lightformer form="circle" intensity={3} color="#FFFFFF" position={[1.5, 3, 4]} scale={1.2} />
      {/* 바닥 반사 */}
      <Lightformer form="rect" intensity={0.3} color="#FBE6EC" position={[0, -3, 0]} rotation-x={-Math.PI / 2} scale={[10, 10, 1]} />
    </Environment>
  );
}

/**
 * `<Environment preset="apartment" />` 로 부드러운 PBR 반사광을 깔고,
 * HDR 로딩에 실패하면 자동으로 대체 환경맵으로 전환합니다.
 */
export function PetEnvironment() {
  return (
    <SafeBoundary fallback={<FallbackEnvironment />} label="environment">
      <Suspense fallback={null}>
        <Environment preset="apartment" />
      </Suspense>
    </SafeBoundary>
  );
}
