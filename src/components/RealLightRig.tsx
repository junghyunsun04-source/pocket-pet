import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { realLight, resetRealLight, sampleDrawable } from '../lib/realLight';
import { petRegistry } from '../lib/petRegistry';
import { FUR_LAYER } from '../lib/sculpt/furMaterial';

/**
 * 현실 조명 리그 (카메라 모드 · 실제 공간 AR 전용)
 *
 *  - 반구광(위=벽·천장 색, 아래=바닥 색) + 주광(그림자) + 카메라 영상으로 만든 환경 반사
 *  - 색·밝기·방향은 realLight 추정값을 몇 초에 걸쳐 부드럽게 따라감 (깜빡임 없이)
 *  - 그림자 2겹:
 *     1) 주광 그림자 — 빛 방향대로 길게 드리우는 부드러운 그림자 (그림자 전용 투명 바닥에 맺힘)
 *     2) 접지 그림자 — 발·배 바로 밑의 진한 그림자 (ARScene 의 ContactShadows)
 */
interface RealLightRigProps {
  /** 장면 단위 → 미터 (AR = 펫 크기 단위, 일반 카메라 모드 = 1) */
  unit: number;
  /** 일반 카메라 모드면 배경 영상을 직접 분석 (AR 엔진 모드는 브리지에서 분석) */
  sampleVideo: boolean;
}

const UP = new THREE.Vector3(0, 1, 0);

export function RealLightRig({ unit, sampleVideo }: RealLightRigProps) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);

  const hemiRef = useRef<THREE.HemisphereLight>(null);
  const keyRef = useRef<THREE.DirectionalLight>(null);
  const catcherRef = useRef<THREE.Mesh>(null);

  const catcherMat = useMemo(
    () => new THREE.ShadowMaterial({ color: '#1E1410', opacity: 0.3, transparent: true, depthWrite: false }),
    [],
  );
  const pmrem = useMemo(() => new THREE.PMREMGenerator(gl), [gl]);

  const st = useRef({
    tint: new THREE.Color(1, 1, 1),
    sky: new THREE.Color(1, 1, 1),
    ground: new THREE.Color(0.8, 0.8, 0.8),
    brightness: 1,
    directional: 0.4,
    dir: new THREE.Vector3(0.35, 0.85, 0.4).normalize(),
    targetDir: new THREE.Vector3(),
    sampleT: 0,
    envVersion: -1,
    envT: 0,
    envAccum: null as Float32Array | null,
    envRT: null as THREE.WebGLRenderTarget | null,
    envTex: null as THREE.DataTexture | null,
    petPos: new THREE.Vector3(),
    v1: new THREE.Vector3(),
    v2: new THREE.Vector3(),
  });

  useEffect(() => {
    resetRealLight();
    const prevExposure = gl.toneMappingExposure;
    // 실제 사진과 섞일 때는 과한 노출을 빼서 펫만 붕 떠 보이지 않게
    gl.toneMappingExposure = 1.0;
    const prevEnv = scene.environment;
    const prevEnvIntensity = scene.environmentIntensity;
    return () => {
      gl.toneMappingExposure = prevExposure;
      scene.environment = prevEnv;
      scene.environmentIntensity = prevEnvIntensity;
      const s = st.current;
      s.envRT?.dispose();
      s.envTex?.dispose();
      s.envRT = null;
      s.envTex = null;
      s.envAccum = null;
      pmrem.dispose();
      catcherMat.dispose();
    };
  }, [gl, scene, pmrem, catcherMat]);

  useEffect(() => {
    const catcher = catcherRef.current;
    if (catcher) catcher.layers.set(FUR_LAYER); // 메인 카메라에만 (접지 그림자 깊이 계산에서 제외)
    const key = keyRef.current;
    if (key) {
      scene.add(key.target);
      return () => {
        scene.remove(key.target);
      };
    }
    return undefined;
  }, [scene]);

  useFrame((_, delta) => {
    const dt = Math.max(0, Math.min(delta, 0.1));
    const s = st.current;

    // ---------- 1) 일반 카메라 모드: 배경 영상 분석 (0.3초마다) ----------
    s.sampleT += dt;
    if (sampleVideo && s.sampleT > 0.3) {
      s.sampleT = 0;
      const v = realLight.video;
      if (v && v.readyState >= 2 && v.videoWidth > 0) {
        const mirrored = getComputedStyle(v).transform.includes('-1');
        sampleDrawable(v, v.videoWidth, v.videoHeight, size.width, size.height, mirrored);
      }
    }

    // ---------- 2) 추정값을 부드럽게 따라가기 ----------
    const k = 1 - Math.exp(-dt * 1.6);
    s.tint.lerp(realLight.tint, k);
    s.sky.lerp(realLight.sky, k);
    s.ground.lerp(realLight.ground, k);
    s.brightness += (realLight.brightness - s.brightness) * k;
    s.directional += (realLight.directional - s.directional) * k;

    // 펫 위치 (그림자·주광이 펫을 따라다님)
    const pet = petRegistry.object;
    if (pet) pet.getWorldPosition(s.petPos);
    s.petPos.y = 0;

    // ---------- 3) 빛 방향 ----------
    const td = s.targetDir;
    const fwd = s.v1.set(0, 0, -1).applyQuaternion(camera.quaternion);
    fwd.y = 0;
    if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1);
    fwd.normalize();
    const right = s.v2.crossVectors(fwd, UP).normalize();
    if (realLight.worldDir) {
      td.copy(realLight.worldDir);
      if (td.y < 0.35) {
        td.y = 0.35;
        td.normalize();
      }
    } else {
      // 기본: 카메라 쪽 오른편 위에서 내려오는 빛 (그림자가 펫 뒤 왼쪽으로 살짝)
      td.copy(fwd).multiplyScalar(-0.55).addScaledVector(right, 0.45);
      // 화면에서 밝은 쪽(창문·스탠드)이 보이면 그쪽으로
      const h = realLight.screenHint;
      const w = THREE.MathUtils.clamp(h.strength, 0, 1);
      if (w > 0.05) {
        const bx = right.x * h.x + fwd.x * h.y;
        const bz = right.z * h.x + fwd.z * h.y;
        const bl = Math.hypot(bx, bz);
        if (bl > 1e-3) {
          td.x = td.x * (1 - w) + (bx / bl) * w;
          td.z = td.z * (1 - w) + (bz / bl) * w;
        }
      }
      const hl = Math.hypot(td.x, td.z) || 1;
      const elev = THREE.MathUtils.degToRad(THREE.MathUtils.lerp(66, 48, w));
      td.set((td.x / hl) * Math.cos(elev), Math.sin(elev), (td.z / hl) * Math.cos(elev));
    }
    s.dir.lerp(td, 1 - Math.exp(-dt * 0.8)).normalize();

    // ---------- 4) 조명 적용 ----------
    const b = s.brightness;
    const hemi = hemiRef.current;
    if (hemi) {
      // 위·아래 색은 이미 방 색이 들어 있으므로 화이트밸런스를 또 곱하지 않고 절반쯤만 반영 (과포화 방지)
      hemi.color.setRGB(1, 1, 1).lerp(s.sky, 0.55);
      hemi.groundColor.setRGB(0.85, 0.85, 0.85).lerp(s.ground, 0.6);
      hemi.intensity = 0.95 * b;
    }
    const key = keyRef.current;
    if (key) {
      key.color.copy(s.tint);
      key.intensity = (0.75 + s.directional * 1.35) * b;
      const dist = 3 * unit;
      key.position.copy(s.petPos).addScaledVector(s.dir, dist);
      key.target.position.copy(s.petPos);
      key.target.updateMatrixWorld();
      const sc = key.shadow.camera as THREE.OrthographicCamera;
      const ext = 1.1 * unit;
      if (sc.right !== ext) {
        sc.left = -ext;
        sc.right = ext;
        sc.top = ext;
        sc.bottom = -ext;
        sc.near = 0.05 * unit;
        sc.far = 6 * unit;
        sc.updateProjectionMatrix();
      }
      // 빛이 퍼질수록(흐린 조명) 그림자 가장자리를 더 부드럽게
      key.shadow.radius = THREE.MathUtils.lerp(14, 5, s.directional);
    }
    const catcher = catcherRef.current;
    if (catcher) {
      catcher.position.set(s.petPos.x, 0.0005 * unit, s.petPos.z);
      catcher.scale.setScalar(unit);
      catcherMat.opacity = THREE.MathUtils.clamp((0.14 + s.directional * 0.36) * Math.min(1, b * 1.1), 0.1, 0.5);
    }

    // ---------- 5) 환경 반사 (카메라 영상 360° 근사 → PMREM) ----------
    s.envT += dt;
    const env = realLight.env;
    if (env && env.version !== s.envVersion && s.envT > 0.8) {
      s.envT = 0;
      s.envVersion = env.version;
      const n = env.width * env.height * 4;
      if (!s.envAccum || s.envAccum.length !== n) {
        s.envAccum = new Float32Array(n);
        for (let i = 0; i < n; i++) s.envAccum[i] = env.data[i];
      } else {
        // 시간 평균으로 부드럽게 (손이 화면을 잠깐 가려도 반사가 출렁이지 않게)
        for (let i = 0; i < n; i++) s.envAccum[i] += (env.data[i] - s.envAccum[i]) * 0.35;
      }
      const bytes = new Uint8Array(n);
      for (let i = 0; i < n; i++) bytes[i] = s.envAccum[i];
      const tex = new THREE.DataTexture(bytes, env.width, env.height, THREE.RGBAFormat);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.mapping = THREE.EquirectangularReflectionMapping;
      tex.magFilter = THREE.LinearFilter;
      tex.minFilter = THREE.LinearFilter;
      tex.needsUpdate = true;
      const rt = pmrem.fromEquirectangular(tex);
      s.envRT?.dispose();
      s.envTex?.dispose();
      s.envRT = rt;
      s.envTex = tex;
      scene.environment = rt.texture;
    }
    scene.environmentIntensity = s.envRT ? 0.75 * b : 0.5 * b;
  });

  return (
    <>
      <hemisphereLight ref={hemiRef} args={['#FFFFFF', '#CCCCCC', 0.95]} />
      <directionalLight
        ref={keyRef}
        intensity={1.4}
        castShadow
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
        shadow-bias={-0.0004}
        shadow-normalBias={0.02}
        shadow-blurSamples={16}
      />
      {/* 그림자만 받는 투명 바닥 (펫을 따라다님) */}
      <mesh ref={catcherRef} rotation-x={-Math.PI / 2} receiveShadow renderOrder={-1}>
        <circleGeometry args={[1.0, 48]} />
        <primitive object={catcherMat} attach="material" />
      </mesh>
    </>
  );
}
