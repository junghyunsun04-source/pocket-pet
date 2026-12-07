import { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, advance, useFrame, useThree } from '@react-three/fiber';
import { ContactShadows, PerformanceMonitor } from '@react-three/drei';
import * as THREE from 'three';
import type { PetActionType, PetCommand, PetProfile, PetStats, SceneMode } from '../types/pet';
import { orientationState } from '../lib/orientation';
import { AR_UNIT_FLOOR, arUnitForSurface } from '../lib/realAR';
import { RealLightRig } from './RealLightRig';
import { ARFurniture, HandBridge, HandOccluder, SceneOccluders } from './ARExtras';
import { resetArProps } from '../lib/arProps';
import { petRegistry } from '../lib/petRegistry';
import { captureBridge, fulfillEngineCapture } from '../lib/photoCapture';
import { applyXRLightEstimate, sampleDrawable } from '../lib/realLight';

/** WebXR 조명 추정 타입 (TS 기본 타입에 아직 없음) */
interface XRLightProbe {
  readonly probeSpace: XRSpace;
}
interface XRLightEstimate {
  readonly sphericalHarmonicsCoefficients: Float32Array;
  readonly primaryLightDirection: DOMPointReadOnly;
  readonly primaryLightIntensity: DOMPointReadOnly;
}
import { CellState, SampleBuffer, SurfaceMap, activeSurface, makeSamplePattern, type SampleKind } from '../lib/surfaceMap';
import type { XR8HitResult, XR8Reality, XR8Runtime } from '../lib/xr8';
import { PetActor } from './PetActor';
import { PetEnvironment } from './PetEnvironment';
import { StudioBackground } from './StudioBackground';
import { FUR_LAYER } from '../lib/sculpt/furMaterial';

/* =====================================================================
 * 카메라 기본 배치 (일반 모드)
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
  /** 실제 공간 AR(WebXR) 세션. 있으면 바닥·책상 인식 모드로 전환 (안드로이드 ARCore) */
  xrSession?: XRSession | null;
  /** 실제 공간 AR(8th Wall SLAM) 런타임. 있으면 바닥·책상 인식 모드로 전환 (아이폰 등) */
  xr8Runtime?: XR8Runtime | null;
  /** 현재 스탯 (자율 행동 성향) */
  stats?: PetStats;
  /** 값이 바뀔 때마다 실제 공간 AR 에서 펫을 다시 놓을 곳을 찾음 */
  xrReplaceSignal?: number;
  /** 실제 공간 AR 에서 펫을 바닥/책상에 놓았는지 (onTable: 책상·테이블 위에 놓음) */
  onXRPlacedChange?: (placed: boolean, onTable?: boolean) => void;
  /** 놓을 수 있는 실제 면(바닥·책상)을 찾았는지 — 안내 문구용 */
  onXRSurfaceFound?: (found: boolean) => void;
  /** 손 인식 (손 가림·손 내밀기·손으로 쓰다듬기) */
  handsEnabled?: boolean;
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
      {/* 키 라이트: 따뜻한 오른쪽 위 (방 바닥에 부드러운 그림자) */}
      <directionalLight
        position={[2.6, 4.2, 3.2]}
        intensity={1.55}
        color="#FFF0DE"
        castShadow
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
        shadow-camera-left={-3.2}
        shadow-camera-right={3.2}
        shadow-camera-top={3.2}
        shadow-camera-bottom={-3.2}
        shadow-camera-near={0.5}
        shadow-camera-far={14}
        shadow-bias={-0.0004}
        shadow-normalBias={0.02}
        shadow-radius={9}
        shadow-blurSamples={16}
      />
      {/* 림 라이트: 뒤쪽 차가운 빛으로 실루엣 분리 */}
      <directionalLight position={[-3, 2.6, -2.8]} intensity={0.8} color="#D7E5FF" />
      {/* 필 라이트: 왼쪽 앞 분홍빛 */}
      <directionalLight position={[-2.6, 1.4, 3]} intensity={0.35} color="#FFE1EA" />
    </>
  );
}

/* =====================================================================
 * 자이로 패럴랙스 카메라 리그 (일반 모드 전용)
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

  useEffect(() => {
    // 실제 공간 AR 에서 돌아왔을 때 원래 시점·화각으로 복구
    const cam = camera as THREE.PerspectiveCamera;
    if (cam.isPerspectiveCamera) {
      cam.fov = CAMERA_FOV;
      cam.aspect = size.width / Math.max(1, size.height);
      cam.updateProjectionMatrix();
    }
  }, [camera, size]);

  useFrame((_, delta) => {
    const dt = Math.max(0, Math.min(delta, 0.1));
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
 * 실제 공간 AR (WebXR hit-test) 매니저
 *  1) 화면 중앙이 가리키는 실제 바닥·책상 면을 ARCore 가 인식 → 동그란 조준점 표시
 *  2) 화면을 탭하면 그 지점을 씬의 원점(0,0,0)으로 삼도록 XR 기준 공간을 옮김
 *     (펫·그림자·간식·장난감 로직은 원점 기준 그대로 → 실제 면 위에 붙어서 동작)
 *  3) 원점의 +Z 축이 사용자 쪽을 보게 회전 → 펫이 나를 바라보며 등장
 * ===================================================================== */
const RETICLE_RING = new THREE.RingGeometry(0.055, 0.075, 40).rotateX(-Math.PI / 2);

/** 놓는 순간: 펫 크기 결정 + 공간 지도 만들기 (놓기 전에 모아 둔 점까지 반영) */
function createSurfaceAtPlacement(
  cameraHeight: number,
  buffer: SampleBuffer,
  toLocal: (x: number, y: number, z: number, out: THREE.Vector3) => THREE.Vector3,
  trusted = true,
): number {
  const unit = arUnitForSurface(cameraHeight);
  buildSurface(unit, buffer, toLocal, trusted);
  activeSurface.vizUntil = performance.now() / 1000 + 7;
  return unit;
}

/**
 * 공간 지도를 (다시) 만듦 — 모아 둔 실제 점 전부를 "지금의 바닥 기준"으로 다시 분류.
 * 임시 바닥 높이가 보정되면 예전 기준으로 분류된 칸(바닥이 물체로 잘못 들어간 칸)을 버리기 위해 사용.
 */
function buildSurface(
  unit: number,
  buffer: SampleBuffer,
  toLocal: (x: number, y: number, z: number, out: THREE.Vector3) => THREE.Vector3,
  trusted: boolean,
  petAt?: THREE.Vector3,
) {
  const map = new SurfaceMap(unit * 1.05);
  map.trusted = trusted;
  // 탭한 자리 주변은 방금 확인한 면 → 처음부터 다닐 수 있음
  map.seed(Math.max(0.1, unit * 0.75));
  // 펫이 이미 걸어가 있는 자리도 다닐 수 있는 곳으로 유지
  if (petAt) map.seed(Math.max(0.1, unit * 0.6), petAt.x, petAt.z);
  const v = new THREE.Vector3();
  for (const smp of buffer.all()) {
    toLocal(smp.x, smp.y, smp.z, v);
    map.add(v.x, v.y, v.z, smp.kind, smp.dist);
  }
  activeSurface.map = map;
}

/** 화면 곳곳에서 매 프레임 몇 개씩 hitTest 할 지점 */
const SAMPLE_PATTERN = makeSamplePattern();

/**
 * 인식한 공간 표시: 다닐 수 있는 곳 = 흰 점, 막힌 곳(가구·벽·가장자리) = 산호색 점.
 * 놓은 직후 몇 초, 그리고 펫을 손으로 옮기는 동안에만 은은하게 보였다 사라짐.
 */
const VIZ_MAX = 2600;
const VIZ_FREE = new THREE.Color('#FFFFFF');
const VIZ_BLOCKED = new THREE.Color('#FF7A6B');
function SurfaceMapViz() {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const geo = useMemo(() => new THREE.CircleGeometry(0.0065, 8).rotateX(-Math.PI / 2), []);
  const mat = useMemo(
    () => new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, toneMapped: false }),
    [],
  );
  const st = useRef({ version: -1, t: 0, m: new THREE.Matrix4() });

  useEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    mesh.layers.set(FUR_LAYER); // 접지 그림자 계산에는 안 들어가게 (메인 카메라에만 보임)
    mesh.setColorAt(0, VIZ_FREE);
    mesh.count = 0;
    return () => {
      geo.dispose();
      mat.dispose();
    };
  }, [geo, mat]);

  useFrame((_, delta) => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const dt = Math.max(0, Math.min(delta, 0.1));
    const map = activeSurface.map;
    const showing = Boolean(map) && performance.now() / 1000 < activeSurface.vizUntil;
    mat.opacity = THREE.MathUtils.damp(mat.opacity, showing ? 0.6 : 0, showing ? 5 : 2.5, dt);
    mesh.visible = mat.opacity > 0.01;
    if (!map || !mesh.visible) return;
    const s = st.current;
    s.t += dt;
    if (s.t < 0.25 || map.version === s.version) return;
    s.t = 0;
    s.version = map.version;
    let n = 0;
    map.forEachKnown(0, 0, 1.6, (x, z, state) => {
      if (n >= VIZ_MAX) return;
      s.m.makeTranslation(x, 0.003, z);
      mesh.setMatrixAt(n, s.m);
      mesh.setColorAt(n, state === CellState.Free ? VIZ_FREE : VIZ_BLOCKED);
      n++;
    });
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  });

  return <instancedMesh ref={meshRef} args={[geo, mat, VIZ_MAX]} frustumCulled={false} renderOrder={5} />;
}
const RETICLE_DOT = new THREE.CircleGeometry(0.012, 20).rotateX(-Math.PI / 2);

function XRPlacementManager({
  session,
  replaceSignal,
  onPlacedChange,
  onSurfaceFound,
}: {
  session: XRSession;
  replaceSignal: number;
  onPlacedChange: (placed: boolean, unit?: number) => void;
  onSurfaceFound?: (found: boolean) => void;
}) {
  const gl = useThree((s) => s.gl);
  const reticleRef = useRef<THREE.Group>(null);
  const state = useRef({
    base: null as XRReferenceSpace | null,
    hitSource: null as XRHitTestSource | null,
    /** 공간 지도용: 화면 여러 방향으로 쏘는 hit-test 광선들 */
    sampleSources: [] as XRHitTestSource[],
    sampleIndex: 0,
    /** ARCore 조명 추정 */
    lightProbe: null as XRLightProbe | null,
    lightT: 0,
    buffer: new SampleBuffer(),
    /** 놓은 지점 기준 변환 (월드 → 지도 좌표) */
    placeInv: new THREE.Matrix4(),
    m: new THREE.Matrix4(),
    v: new THREE.Vector3(),
    placed: false,
    wantPlace: false,
    found: false,
    lastHit: null as XRPose | null,
  });
  const callbacks = useRef({ onPlacedChange, onSurfaceFound });
  callbacks.current = { onPlacedChange, onSurfaceFound };

  // 세션 연결 + hit-test 준비
  useEffect(() => {
    let cancelled = false;
    const st = state.current;
    st.placed = false;
    st.found = false;

    const setup = async () => {
      gl.xr.enabled = true;
      gl.xr.setReferenceSpaceType('local');
      await gl.xr.setSession(session);
      if (cancelled) return;
      st.base = gl.xr.getReferenceSpace();
      try {
        const viewer = await session.requestReferenceSpace('viewer');
        const source = await session.requestHitTestSource?.({ space: viewer });
        if (cancelled) {
          source?.cancel();
          return;
        }
        st.hitSource = source ?? null;
      } catch {
        st.hitSource = null;
      }
      // 현실 조명 추정 (지원 기기만)
      try {
        const probe = await (session as XRSession & { requestLightProbe?: () => Promise<XRLightProbe> }).requestLightProbe?.();
        if (!cancelled && probe) st.lightProbe = probe;
      } catch {
        st.lightProbe = null;
      }
      // 공간 지도용 광선: 화면 가로 4 × 세로 4 방향 (바닥 + 가구·벽 특징점까지)
      try {
        const viewer = await session.requestReferenceSpace('viewer');
        const sources: XRHitTestSource[] = [];
        for (const y of [-0.75, -0.45, -0.18, 0.1]) {
          for (const x of [-0.42, -0.14, 0.14, 0.42]) {
            const ray = new XRRay({ x: 0, y: 0, z: 0, w: 1 }, { x, y, z: -1, w: 0 });
            let src: XRHitTestSource | undefined;
            try {
              src = await session.requestHitTestSource?.({ space: viewer, offsetRay: ray, entityTypes: ['plane', 'point'] });
            } catch {
              src = await session.requestHitTestSource?.({ space: viewer, offsetRay: ray });
            }
            if (cancelled) {
              src?.cancel();
              break;
            }
            if (src) sources.push(src);
          }
        }
        st.sampleSources = sources;
      } catch {
        st.sampleSources = [];
      }
    };
    void setup();

    const onSelect = () => {
      if (!st.placed) st.wantPlace = true;
    };
    const onEnd = () => {
      st.hitSource = null;
      st.base = null;
      gl.xr.enabled = false;
    };
    session.addEventListener('select', onSelect);
    session.addEventListener('end', onEnd);

    return () => {
      cancelled = true;
      session.removeEventListener('select', onSelect);
      session.removeEventListener('end', onEnd);
      try {
        st.hitSource?.cancel();
        st.sampleSources.forEach((src) => src.cancel());
      } catch {
        /* 이미 종료됨 */
      }
      st.hitSource = null;
      st.sampleSources = [];
      activeSurface.map = null;
    };
  }, [gl, session]);

  // "다시 놓기": 기준 공간을 원래대로 되돌리고 바닥 찾기부터 다시
  const firstSignal = useRef(true);
  useEffect(() => {
    if (firstSignal.current) {
      firstSignal.current = false;
      return;
    }
    const st = state.current;
    if (st.base) gl.xr.setReferenceSpace(st.base);
    st.placed = false;
    st.wantPlace = false;
    activeSurface.map = null;
    callbacks.current.onPlacedChange(false);
  }, [gl, replaceSignal]);

  useFrame((_, __, frame?: XRFrame) => {
    // WebXR 은 시점(view)마다 카메라를 새로 만들고 레이어를 0번만 켜 둠 → 털 셸(FUR_LAYER)이 안 그려짐.
    // 매 프레임 시점 카메라에 털 레이어를 켜 줌 (값만 바꾸는 가벼운 작업)
    for (const cam of gl.xr.getCamera().cameras) cam.layers.enable(FUR_LAYER);

    const st = state.current;
    const reticle = reticleRef.current;
    if (!frame || !st.base || !st.hitSource || !reticle) return;

    // 현실 조명 (0.25초마다)
    st.lightT += 1;
    if (st.lightProbe && st.lightT % 15 === 0) {
      try {
        const est = (frame as XRFrame & { getLightEstimate?: (p: XRLightProbe) => XRLightEstimate | null }).getLightEstimate?.(
          st.lightProbe,
        );
        if (est) {
          const refSpace = gl.xr.getReferenceSpace();
          const pose = refSpace ? frame.getPose(st.lightProbe.probeSpace, refSpace) : null;
          const d = est.primaryLightDirection;
          const dir = new THREE.Vector3(d.x, d.y, d.z);
          if (pose) {
            const o = pose.transform.orientation;
            dir.applyQuaternion(new THREE.Quaternion(o.x, o.y, o.z, o.w));
          }
          const it = est.primaryLightIntensity;
          applyXRLightEstimate(est.sphericalHarmonicsCoefficients, { x: it.x, y: it.y, z: it.z }, dir);
        }
      } catch {
        /* 조명 추정 실패 → 기본 조명 유지 */
      }
    }

    // 공간 지도 샘플링: 매 프레임 광선 5개씩 돌아가며 (월드 좌표로 모아 두고, 놓은 뒤엔 지도에도 바로 반영)
    if (st.sampleSources.length) {
      const viewer = frame.getViewerPose(st.base);
      const cam = viewer?.transform.position;
      for (let n = 0; n < 5; n++) {
        const src = st.sampleSources[st.sampleIndex++ % st.sampleSources.length];
        const res = frame.getHitTestResults(src);
        if (!res.length || !cam) continue;
        const pose = res[0].getPose(st.base);
        if (!pose) continue;
        const p = pose.transform.position;
        const dist = Math.hypot(p.x - cam.x, p.y - cam.y, p.z - cam.z);
        if (dist > 5) continue;
        // 수평면의 위쪽을 보는 결과(바닥·책상·소파 방석)는 면, 나머지는 특징점으로 취급
        const o = pose.transform.orientation;
        const upY = 1 - 2 * (o.x * o.x + o.z * o.z);
        const kind: SampleKind = upY > 0.9 ? 'plane' : 'point';
        st.buffer.push({ x: p.x, y: p.y, z: p.z, kind, dist });
        const map = activeSurface.map;
        if (st.placed && map) {
          st.v.set(p.x, p.y, p.z).applyMatrix4(st.placeInv);
          map.add(st.v.x, st.v.y, st.v.z, kind, dist);
        }
      }
    }

    if (st.placed) {
      reticle.visible = false;
      return;
    }

    const results = frame.getHitTestResults(st.hitSource);
    const found = results.length > 0;
    if (found !== st.found) {
      st.found = found;
      callbacks.current.onSurfaceFound?.(found);
    }

    if (found) {
      const pose = results[0].getPose(st.base);
      if (pose) {
        st.lastHit = pose;
        reticle.visible = true;
        reticle.matrix.fromArray(pose.transform.matrix);
        reticle.matrixWorldNeedsUpdate = true;
      }
    } else {
      reticle.visible = false;
    }

    if (st.wantPlace) {
      st.wantPlace = false;
      const hit = st.lastHit;
      const viewer = frame.getViewerPose(st.base);
      if (!hit || !found || !viewer) return;

      const p = hit.transform.position;
      const cam = viewer.transform.position;
      // 새 원점의 +Z 가 사용자(카메라) 쪽을 향하도록 Y축 회전
      const yaw = Math.atan2(cam.x - p.x, cam.z - p.z);
      const offset = st.base.getOffsetReferenceSpace(
        new XRRigidTransform({ x: p.x, y: p.y, z: p.z }, { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }),
      );
      gl.xr.setReferenceSpace(offset);
      st.placed = true;
      reticle.visible = false;
      // 월드 → 지도(놓은 지점 기준) 변환
      st.m.compose(
        new THREE.Vector3(p.x, p.y, p.z),
        new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw),
        new THREE.Vector3(1, 1, 1),
      );
      st.placeInv.copy(st.m).invert();
      const unit = createSurfaceAtPlacement(cam.y - p.y, st.buffer, (x, y, z, out) =>
        out.set(x, y, z).applyMatrix4(st.placeInv),
      );
      callbacks.current.onPlacedChange(true, unit);
      try {
        navigator.vibrate?.(15);
      } catch {
        /* 진동 미지원 */
      }
    }
  });

  return (
    <group ref={reticleRef} matrixAutoUpdate={false} visible={false}>
      <mesh geometry={RETICLE_RING} renderOrder={20}>
        <meshBasicMaterial color="#FFFFFF" transparent opacity={0.92} depthTest={false} toneMapped={false} />
      </mesh>
      <mesh geometry={RETICLE_DOT} renderOrder={20}>
        <meshBasicMaterial color="#FF8E7A" transparent opacity={0.95} depthTest={false} toneMapped={false} />
      </mesh>
    </group>
  );
}

/* =====================================================================
 * 실제 공간 AR (8th Wall SLAM) 브리지 — 아이폰 사파리에서도 동작
 *  - 엔진이 카메라 영상을 자기 캔버스에 그린 "직후" 같은 프레임 안에서
 *    엔진이 추정한 카메라 위치·회전·렌즈 투영행렬로 3D 를 그림 → 펫이 영상에 딱 붙어 있음
 *  - 화면 중앙 아래쪽을 hitTest 해서 실제 바닥·책상 위 지점에 조준점 표시
 *  - 탭하면 그 지점을 씬의 원점으로 삼음 (WebXR 버전과 같은 방식)
 * ===================================================================== */
const HIT_PRIORITY: XR8HitResult['type'][] = ['DETECTED_SURFACE', 'FEATURE_POINT', 'ESTIMATED_SURFACE'];

function XR8Bridge({
  runtime,
  replaceSignal,
  onPlacedChange,
  onSurfaceFound,
}: {
  runtime: XR8Runtime;
  replaceSignal: number;
  onPlacedChange: (placed: boolean, unit?: number) => void;
  onSurfaceFound?: (found: boolean) => void;
}) {
  const gl = useThree((s) => s.gl);
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera & { manual?: boolean };
  const setFrameloop = useThree((s) => s.setFrameloop);
  const reticleRef = useRef<THREE.Group>(null);
  const state = useRef({
    placed: false,
    wantPlace: false,
    found: false,
    hasReticle: false,
    reticle: new THREE.Vector3(),
    placeInv: new THREE.Matrix4(),
    camWorld: new THREE.Matrix4(),
    m: new THREE.Matrix4(),
    p: new THREE.Vector3(),
    q: new THREE.Quaternion(),
    one: new THREE.Vector3(1, 1, 1),
    hit: new THREE.Vector3(),
    ray: new THREE.Vector3(),
    up: new THREE.Vector3(0, 1, 0),
    startedAt: 0,
    trackStart: 0,
    lastRealHit: 0,
    initializing: true,
    provisionalHit: false,
    provisional: false,
    originY: 0,
    yaw: 0,
    settle: 0,
    unit: 0.22,
    mapOriginY: 0,
    lastRebuild: 0,
    sampleIndex: 0,
    buffer: new SampleBuffer(),
    v: new THREE.Vector3(),
  });
  const callbacks = useRef({ onPlacedChange, onSurfaceFound });
  callbacks.current = { onPlacedChange, onSurfaceFound };

  useEffect(() => {
    const st = state.current;
    st.placed = false;
    st.placeInv.identity();
    if (window.location.search.includes('debugmap')) (window as unknown as { __xr8st: unknown }).__xr8st = st;

    // R3F 자체 루프를 멈추고, 엔진 프레임에 맞춰 직접 렌더링
    setFrameloop('never');
    camera.manual = true;

    const pickHit = (camY: number): THREE.Vector3 | null => {
      const hits = runtime.hitTest(0.5, 0.56);
      for (const type of HIT_PRIORITY) {
        const h = hits.find(
          (r) => r.type === type && (type !== 'FEATURE_POINT' || r.position.y < camY - 0.15),
        );
        if (h) return st.hit.set(h.position.x, h.position.y, h.position.z);
      }
      return null;
    };

    /** 공간 지도 샘플링: 화면 곳곳 4점씩 hitTest (특징점 + 인식된 면, 추정 면은 제외) */
    const sampleSurface = (cam: { x: number; y: number; z: number }) => {
      for (let n = 0; n < 4; n++) {
        const [sx, sy] = SAMPLE_PATTERN[st.sampleIndex++ % SAMPLE_PATTERN.length];
        const hits = runtime.hitTest(sx, sy, ['FEATURE_POINT', 'DETECTED_SURFACE']);
        if (!hits.length) continue;
        let best = hits.find((h) => h.type === 'DETECTED_SURFACE') ?? null;
        let bestD = Infinity;
        if (best) bestD = Math.hypot(best.position.x - cam.x, best.position.y - cam.y, best.position.z - cam.z);
        for (const h of hits) {
          if (h.type !== 'FEATURE_POINT') continue;
          const d = Math.hypot(h.position.x - cam.x, h.position.y - cam.y, h.position.z - cam.z);
          // 인식된 면보다 확실히 앞에 있는 특징점 = 그 앞을 가로막는 물체
          if (d < bestD - 0.08) {
            best = h;
            bestD = d;
          }
        }
        if (!best || bestD > 5) continue;
        const kind: SampleKind = best.type === 'DETECTED_SURFACE' ? 'plane' : 'point';
        const { x, y, z } = best.position;
        st.buffer.push({ x, y, z, kind, dist: bestD });
        const map = activeSurface.map;
        if (st.placed && map) {
          st.v.set(x, y, z).applyMatrix4(st.placeInv);
          map.add(st.v.x, st.v.y, st.v.z, kind, bestD);
        }
      }
    };

    const applyFrame = (reality: XR8Reality | null) => {
      if (!reality) return;
      const { position: p, rotation: r, intrinsics } = reality;
      st.camWorld.compose(st.p.set(p.x, p.y, p.z), st.q.set(r.x, r.y, r.z, r.w), st.one);
      const trackingOk = reality.trackingStatus !== 'LIMITED' && reality.trackingReason !== 'INITIALIZING';
      if (trackingOk) sampleSurface(p);

      const reticle = reticleRef.current;
      const nowS = performance.now() / 1000;
      if (!st.startedAt) st.startedAt = nowS;
      // 공간 인식 초기화(스케일 추정)만 끝나면 바로 조준 가능 — LIMITED 여도 추정 면은 사용
      const initializing = reality.trackingReason === 'INITIALIZING';
      if (!st.placed) {
        let hit = !initializing ? pickHit(p.y) : null;
        if (hit) {
          st.lastRealHit = nowS;
          st.provisionalHit = false;
        } else if (!initializing && nowS - Math.max(st.lastRealHit, st.trackStart || (st.trackStart = nowS)) > 0.8) {
          // 아직 면을 못 찾았으면: 폰 높이(서서 바닥을 볼 때 약 1.3m)를 가정한 임시 바닥에 바로 조준
          // → 놓은 뒤 실제 면이 잡히면 높이를 부드럽게 맞춤
          st.ray.set(0, -0.12, 0.5).unproject(camera).sub(camera.position).normalize();
          if (st.ray.y < -0.12) {
            const tt = -1.3 / st.ray.y;
            if (tt < 4.5) {
              hit = st.hit.copy(camera.position).addScaledVector(st.ray, tt);
              st.provisionalHit = true;
            }
          }
        }
        if (initializing) st.trackStart = 0;
        const found = Boolean(hit);
        if (found !== st.found) {
          st.found = found;
          callbacks.current.onSurfaceFound?.(found);
        }
        if (hit) {
          if (!st.hasReticle) st.reticle.copy(hit);
          else st.reticle.lerp(hit, 0.35); // 조준점 떨림 완화
          st.hasReticle = true;
        }
        if (reticle) {
          reticle.visible = found;
          reticle.position.copy(st.reticle);
        }

        if (st.wantPlace) {
          st.wantPlace = false;
          if (found) {
            // 탭한 실제 면 위 지점을 원점으로, +Z 가 사용자 쪽을 보게
            const yaw = Math.atan2(p.x - st.reticle.x, p.z - st.reticle.z);
            st.m.compose(st.reticle, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw), st.one);
            st.placeInv.copy(st.m).invert();
            st.placed = true;
            st.provisional = st.provisionalHit;
            st.originY = st.reticle.y;
            st.yaw = yaw;
            st.settle = 0;
            if (reticle) reticle.visible = false;
            const unit = createSurfaceAtPlacement(
              p.y - st.reticle.y,
              st.buffer,
              (x, y, z, out) => out.set(x, y, z).applyMatrix4(st.placeInv),
              !st.provisional,
            );
            st.unit = unit;
            st.mapOriginY = st.originY;
            st.lastRebuild = nowS;
            callbacks.current.onPlacedChange(true, unit);
            try {
              navigator.vibrate?.(15);
            } catch {
              /* 진동 미지원 */
            }
          }
        }
      } else if (reticle) {
        reticle.visible = false;
      }

      // 임시 바닥에 놓았다면: 놓은 자리에서 실제 면이 잡히는 대로 높이를 부드럽게 맞춤
      if (st.placed && st.provisional && !initializing) {
        st.v.set(st.reticle.x, st.originY, st.reticle.z).project(camera);
        if (Math.abs(st.v.x) < 0.95 && Math.abs(st.v.y) < 0.95) {
          const hits = runtime.hitTest((st.v.x + 1) / 2, (1 - st.v.y) / 2, ['DETECTED_SURFACE', 'FEATURE_POINT', 'ESTIMATED_SURFACE']);
          const h = hits.find((r) => r.position.y < p.y - 0.15 && Math.abs(r.position.y - st.originY) < 0.9);
          if (h) {
            const prev = st.originY;
            st.originY += (h.position.y - st.originY) * 0.12;
            st.m.compose(
              st.p.set(st.reticle.x, st.originY, st.reticle.z),
              st.q.setFromAxisAngle(st.up, st.yaw),
              st.one,
            );
            st.placeInv.copy(st.m).invert();
            st.settle = Math.abs(st.originY - prev) < 0.004 ? st.settle + 1 : 0;
            if (st.settle > 45) st.provisional = false; // 충분히 안정되면 보정 끝
            // 바닥 높이가 바뀌었으면 지도를 새 기준으로 다시 만듦 (어긋난 높이로 쌓인 "가짜 물체" 제거)
            const drift = Math.abs(st.originY - st.mapOriginY) > 0.012 && nowS - st.lastRebuild > 0.5;
            if (drift || !st.provisional) {
              const pet = petRegistry.object;
              buildSurface(
                st.unit,
                st.buffer,
                (x, y, z, out) => out.set(x, y, z).applyMatrix4(st.placeInv),
                !st.provisional,
                pet ? pet.getWorldPosition(st.hit) : undefined,
              );
              st.mapOriginY = st.originY;
              st.lastRebuild = nowS;
            }
          }
        }
      }

      // 씬 좌표 = (배치 지점 기준) 역변환 × 실제 카메라 포즈
      st.m.multiplyMatrices(st.placeInv, st.camWorld);
      st.m.decompose(camera.position, camera.quaternion, camera.scale);
      camera.updateMatrixWorld(true);
      camera.projectionMatrix.fromArray(intrinsics);
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    };

    let lastLightSample = 0;
    runtime.onRender = (reality) => {
      // 현실 조명 분석: 엔진이 방금 카메라 영상을 그린 캔버스를 0.3초마다 작게 읽음
      const nowMs = performance.now();
      if (nowMs - lastLightSample > 300) {
        lastLightSample = nowMs;
        const c = runtime.canvas;
        const rect = c.getBoundingClientRect();
        sampleDrawable(c, c.width, c.height, rect.width || c.width, rect.height || c.height);
      }
      applyFrame(reality);
      // ⚠️ 타임스탬프를 넘기지 않음.
      // R3F 는 frameloop='never' 에서 숫자를 받으면 내부 시계(ms 기준 Clock)와 단위를 섞어 delta 를 계산함:
      //   - ms 를 넘기면 delta 가 매 프레임 +16초 → 귀·꼬리가 파바박 떨림
      //   - 초를 넘기면 둘째 프레임부터 delta 가 −수십 초 → 스프링·감쇠가 발산해 펫이 사라짐
      // 타임스탬프 없이 부르면 R3F 가 Clock.getDelta() 로 정상적인 초 단위 delta 를 줌.
      advance(undefined as unknown as number);
      // 포토카드 요청이 있으면 지금(카메라 영상 + 3D 가 막 그려진 프레임) 캡처
      fulfillEngineCapture();
    };

    const onTap = () => {
      if (!state.current.placed) state.current.wantPlace = true;
    };
    gl.domElement.addEventListener('pointerup', onTap);

    captureBridge.engineCanvas = runtime.canvas;
    return () => {
      runtime.onRender = null;
      activeSurface.map = null;
      if (captureBridge.engineCanvas === runtime.canvas) captureBridge.engineCanvas = null;
      gl.domElement.removeEventListener('pointerup', onTap);
      camera.manual = false;
      setFrameloop('always');
    };
  }, [runtime, camera, gl, setFrameloop]);

  // "다시 놓기"
  const firstSignal = useRef(true);
  useEffect(() => {
    if (firstSignal.current) {
      firstSignal.current = false;
      return;
    }
    const st = state.current;
    st.placed = false;
    st.wantPlace = false;
    st.placeInv.identity();
    activeSurface.map = null;
    callbacks.current.onPlacedChange(false);
  }, [replaceSignal]);

  return (
    <group ref={reticleRef} visible={false}>
      <mesh geometry={RETICLE_RING} renderOrder={20}>
        <meshBasicMaterial color="#FFFFFF" transparent opacity={0.92} depthTest={false} toneMapped={false} />
      </mesh>
      <mesh geometry={RETICLE_DOT} renderOrder={20}>
        <meshBasicMaterial color="#FF8E7A" transparent opacity={0.95} depthTest={false} toneMapped={false} />
      </mesh>
    </group>
  );
}

/** 사진 찍기용으로 렌더러·카메라를 바깥에 알려 줌 */
function CaptureBridge({ webxr }: { webxr: boolean }) {
  const gl = useThree((s) => s.gl);
  const camera = useThree((s) => s.camera);
  const scene = useThree((s) => s.scene);
  useEffect(() => {
    captureBridge.gl = gl;
    captureBridge.camera = camera;
    captureBridge.scene = scene;
    captureBridge.webxr = webxr;
    return () => {
      if (captureBridge.gl === gl) {
        captureBridge.gl = null;
        captureBridge.camera = null;
      }
      captureBridge.webxr = false;
    };
  }, [gl, camera, scene, webxr]);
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
  xrSession = null,
  xr8Runtime = null,
  stats,
  xrReplaceSignal = 0,
  onXRPlacedChange,
  onXRSurfaceFound,
  handsEnabled = true,
  onInteract,
  onPetStroke,
  onWakeByTouch,
  onActionComplete,
  onBusyChange,
}: ARSceneProps) {
  /** 실제 공간 AR 중인지 (WebXR 또는 8th Wall) */
  const inXR = Boolean(xrSession || xr8Runtime);
  const [xrPlaced, setXrPlaced] = useState(false);
  /** 실제 공간에서의 펫 크기 (바닥/책상에 따라 놓는 순간 결정) */
  const [xrUnit, setXrUnit] = useState(AR_UNIT_FLOOR);

  useEffect(() => {
    if (!inXR) {
      setXrPlaced(false);
      activeSurface.map = null;
      resetArProps();
    }
  }, [inXR]);

  const handlePlaced = (placed: boolean, placedUnit?: number) => {
    if (!placed) resetArProps();
    if (placed && placedUnit) setXrUnit(placedUnit);
    setXrPlaced(placed);
    onXRPlacedChange?.(placed, placed ? (placedUnit ?? AR_UNIT_FLOOR) < AR_UNIT_FLOOR : undefined);
  };

  const unit = inXR ? xrUnit : 1;
  /** 배경이 실제 카메라 영상인지 (일반 카메라 모드 또는 실제 공간 AR) */
  const realCamera = inXR || mode === 'camera';

  /**
   * 성능 자동 조절: 프레임이 떨어지면 렌더 해상도를 낮추고, 여유가 생기면 다시 올림
   * (털 셸·부드러운 그림자는 화소 수에 비례해 무거워서 해상도가 가장 효과가 큼)
   */
  const maxDpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
  const [dpr, setDpr] = useState(maxDpr);

  return (
    <div className="absolute inset-0 touch-none" style={{ touchAction: 'none' }}>
      <Canvas
        className="touch-none"
        // 실제 공간 AR 중에는 3D 가 카메라 화면 위에 직접 합성되므로,
        // 캔버스 자체는 투명하게 두고 터치 입력만 받음
        // (WebXR 만 해당. 8th Wall 은 엔진 캔버스 위에 이 캔버스를 투명하게 겹쳐 그림)
        style={{ touchAction: 'none', opacity: xrSession ? 0 : 1 }}
        gl={{
          alpha: true,
          antialias: true,
          preserveDrawingBuffer: true,
          toneMapping: THREE.ACESFilmicToneMapping,
          toneMappingExposure: 1.15,
        }}
        dpr={dpr}
        // 부드러운 그림자 (VSM: 가장자리가 자연스럽게 번짐)
        shadows="variance"
        camera={{ position: CAMERA_POSITION, fov: CAMERA_FOV, near: 0.02, far: 80 }}
        onCreated={({ gl, camera }) => {
          // 카메라 모드에서 뒤의 <video>가 비쳐 보이도록 완전 투명하게 클리어
          gl.setClearColor(0x000000, 0);
          gl.toneMapping = THREE.ACESFilmicToneMapping;
          gl.toneMappingExposure = 1.15;
          camera.lookAt(CAMERA_TARGET);
          camera.layers.enable(FUR_LAYER); // 털 셸 레이어 보이기 (접지 그림자 계산에서는 제외됨)
        }}
      >
        {realCamera ? (
          // 카메라 영상 위: 실제 방의 색·밝기·빛 방향에 맞춘 조명 + 그림자
          <RealLightRig unit={unit} sampleVideo={!inXR} />
        ) : (
          <>
            <SceneLights />
            {/* PBR 반사광 (apartment 프리셋, 로딩 실패 시 대체 환경맵으로 자동 전환) */}
            <PetEnvironment />
          </>
        )}

        {mode === 'studio' && !inXR && <StudioBackground />}

        <PetActor
          // 일반 모드 ↔ 실제 공간 AR 전환 시 크기 단위가 달라지므로 새로 마운트
          // (실제 공간에서는 놓는 면에 따라 크기가 정해지므로 크기별로도 새로 마운트)
          key={inXR ? `xr-${xrUnit}` : 'screen'}
          profile={profile}
          resetSignal={resetSignal}
          command={command}
          isSleeping={isSleeping}
          unit={unit}
          hidden={inXR && !xrPlaced}
          stats={stats}
          onInteract={onInteract}
          onPetStroke={onPetStroke}
          onWakeByTouch={onWakeByTouch}
          onActionComplete={onActionComplete}
          onBusyChange={onBusyChange}
        />

        {/*
          접지 그림자: 원점에 고정된 영역이 펫 이동 반경 전체를 덮음.
          ⚠️ ContactShadows 를 움직이는 부모 그룹에 넣으면 그림자 투영이 어긋나므로 고정 배치.
          실제 공간 AR 에서는 "원점 = 탭한 바닥/책상 지점" 이므로 실제 면 위에 그림자가 생김.
        */}
        {(!inXR || xrPlaced) && (
          <ContactShadows
            key={inXR ? 'xr-shadow' : 'screen-shadow'}
            position={[0, 0, 0]}
            opacity={inXR ? 0.62 : realCamera ? 0.58 : 0.55}
            scale={inXR ? 4 : 6}
            blur={inXR ? 2.6 : 2.2}
            far={inXR ? 1 : 3}
            resolution={inXR ? 1024 : 512}
            color="#2B1D22"
          />
        )}

        {inXR && xrPlaced && <SurfaceMapViz />}

        <CaptureBridge webxr={Boolean(xrSession)} />

        {/* 실제 공간: 방석·밥그릇, 가구 가림막 */}
        {inXR && xrPlaced && <ARFurniture unit={unit} />}
        {Boolean(xr8Runtime) && xrPlaced && <SceneOccluders unit={unit} />}

        {/* 손 인식: 카메라 영상을 읽을 수 있는 모드에서만 (일반 카메라 · 아이폰 실제 공간) */}
        {handsEnabled && !xrSession && (mode === 'camera' || Boolean(xr8Runtime)) && (!inXR || xrPlaced) && (
          <>
            <HandBridge enabled metric={Boolean(xr8Runtime)} xr8={Boolean(xr8Runtime)} />
            <HandOccluder />
          </>
        )}

        <PerformanceMonitor
          flipflops={4}
          onDecline={() => setDpr((d) => Math.max(1, Math.round((d - 0.25) * 4) / 4))}
          onIncline={() => setDpr((d) => Math.min(maxDpr, Math.round((d + 0.25) * 4) / 4))}
          onFallback={() => setDpr(1)}
        />

        {xrSession ? (
          <XRPlacementManager
            session={xrSession}
            replaceSignal={xrReplaceSignal}
            onPlacedChange={handlePlaced}
            onSurfaceFound={onXRSurfaceFound}
          />
        ) : xr8Runtime ? (
          <XR8Bridge
            runtime={xr8Runtime}
            replaceSignal={xrReplaceSignal}
            onPlacedChange={handlePlaced}
            onSurfaceFound={onXRSurfaceFound}
          />
        ) : (
          <ParallaxRig />
        )}
      </Canvas>
    </div>
  );
}
