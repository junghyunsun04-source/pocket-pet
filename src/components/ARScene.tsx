import { useMemo, useRef } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { ContactShadows } from '@react-three/drei';
import * as THREE from 'three';
import type { PetActionType, PetCommand, PetProfile, SceneMode } from '../types/pet';
import { orientationState } from '../lib/orientation';
import { PetActor } from './PetActor';
import { PetEnvironment } from './PetEnvironment';
import { StudioBackground } from './StudioBackground';

/* =====================================================================
 * 카메라 기본 배치
 *  - 휴대폰을 들고 바닥을 비스듬히 내려다보는 시점과 비슷하게 맞춤
 *  - y = 0 평면이 화면 아래쪽에 깔리므로, 카메라 영상 속 바닥 위에 펫이 서 있는 느낌
 * ===================================================================== */
const CAMERA_POSITION: [number, number, number] = [0, 1.6, 3.9];
const CAMERA_TARGET = new THREE.Vector3(0, 0.36, 0);
const CAMERA_FOV = 45;

export interface ARSceneProps {
  profile: PetProfile;
  mode: SceneMode;
  /** 값이 바뀔 때마다 펫 위치·크기·회전을 초기화 */
  resetSignal: number;
  /** HUD 의 간식/놀기 버튼 명령 */
  command: PetCommand | null;
  isSleeping: boolean;
  /** 사용자가 처음 화면을 조작했을 때 (제스처 안내 숨기기 등) */
  onInteract?: () => void;
  onPetStroke?: (firstInGesture: boolean) => void;
  onWakeByTouch?: () => void;
  onActionComplete?: (type: PetActionType) => void;
  onBusyChange?: (busy: boolean) => void;
}

/* =====================================================================
 * 조명
 * ===================================================================== */
function SceneLights() {
  return (
    <>
      <hemisphereLight args={['#FFF6EC', '#CDBDEB', 0.7]} />
      {/* 키 라이트: 따뜻한 오른쪽 위 */}
      <directionalLight position={[2.6, 4.2, 3.2]} intensity={1.55} color="#FFF0DE" />
      {/* 림 라이트: 뒤쪽 차가운 빛으로 실루엣 분리 */}
      <directionalLight position={[-3, 2.6, -2.8]} intensity={0.8} color="#D7E5FF" />
      {/* 필 라이트: 왼쪽 앞 분홍빛 */}
      <directionalLight position={[-2.6, 1.4, 3]} intensity={0.35} color="#FFE1EA" />
    </>
  );
}

/* =====================================================================
 * 자이로 패럴랙스 카메라 리그
 *  - 기기를 기울이면 타깃(펫)을 중심으로 카메라가 아주 살짝 공전 → 입체감
 * ===================================================================== */
function ParallaxRig() {
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const base = useMemo(() => {
    const offset = new THREE.Vector3(...CAMERA_POSITION).sub(CAMERA_TARGET);
    return new THREE.Spherical().setFromVector3(offset);
  }, []);
  const current = useRef({ yaw: 0, pitch: 0 });
  const tmpSpherical = useMemo(() => new THREE.Spherical(), []);
  const tmpVec = useMemo(() => new THREE.Vector3(), []);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.1);
    const o = orientationState;
    const targetYaw = o.enabled ? THREE.MathUtils.degToRad(o.yaw) * 0.32 : 0;
    const targetPitch = o.enabled ? THREE.MathUtils.degToRad(o.pitch) * 0.22 : 0;

    const c = current.current;
    c.yaw = THREE.MathUtils.damp(c.yaw, targetYaw, 5, dt);
    c.pitch = THREE.MathUtils.damp(c.pitch, targetPitch, 5, dt);

    // 세로로 긴 휴대폰 화면에서는 가로 시야가 좁아지므로 카메라를 조금 뒤로 물림
    const aspect = size.height > 0 ? size.width / size.height : 1;
    const fit = THREE.MathUtils.clamp(1 + (0.7 - aspect) * 0.55, 1, 1.3);

    tmpSpherical.set(
      base.radius * fit,
      THREE.MathUtils.clamp(base.phi - c.pitch, 0.55, 1.42),
      base.theta - c.yaw,
    );
    tmpVec.setFromSpherical(tmpSpherical).add(CAMERA_TARGET);
    camera.position.copy(tmpVec);
    camera.lookAt(CAMERA_TARGET);
  });

  return null;
}

/* =====================================================================
 * AR 씬 (Canvas)
 * ===================================================================== */
export function ARScene({
  profile,
  mode,
  resetSignal,
  command,
  isSleeping,
  onInteract,
  onPetStroke,
  onWakeByTouch,
  onActionComplete,
  onBusyChange,
}: ARSceneProps) {
  return (
    <div className="absolute inset-0 touch-none" style={{ touchAction: 'none' }}>
      <Canvas
        className="touch-none"
        style={{ touchAction: 'none' }}
        gl={{
          alpha: true,
          antialias: true,
          preserveDrawingBuffer: true,
          toneMapping: THREE.ACESFilmicToneMapping,
          toneMappingExposure: 1.15,
        }}
        dpr={[1, 2]}
        camera={{ position: CAMERA_POSITION, fov: CAMERA_FOV, near: 0.05, far: 80 }}
        onCreated={({ gl, camera }) => {
          // 카메라 모드에서 뒤의 <video>가 비쳐 보이도록 완전 투명하게 클리어
          gl.setClearColor(0x000000, 0);
          gl.toneMapping = THREE.ACESFilmicToneMapping;
          gl.toneMappingExposure = 1.15;
          camera.lookAt(CAMERA_TARGET);
        }}
      >
        <SceneLights />

        {mode === 'studio' && <StudioBackground />}

        {/* PBR 반사광 (apartment 프리셋, 로딩 실패 시 대체 환경맵으로 자동 전환) */}
        <PetEnvironment />

        <PetActor
          profile={profile}
          resetSignal={resetSignal}
          command={command}
          isSleeping={isSleeping}
          onInteract={onInteract}
          onPetStroke={onPetStroke}
          onWakeByTouch={onWakeByTouch}
          onActionComplete={onActionComplete}
          onBusyChange={onBusyChange}
        />

        {/*
          접지 그림자: 원점에 고정된 6×6 영역이 펫 이동 반경(PET_MOVE_RADIUS) 전체를 덮음.
          ⚠️ ContactShadows 를 움직이는 부모 그룹에 넣으면 그림자 투영이 어긋나므로 고정 배치.
          간식·장난감 그림자도 함께 찍혀 바닥에 붙어 있는 느낌을 줌.
        */}
        <ContactShadows position={[0, 0, 0]} opacity={0.55} scale={6} blur={2.2} far={3} resolution={512} color="#2B1D22" />

        <ParallaxRig />
      </Canvas>
    </div>
  );
}
