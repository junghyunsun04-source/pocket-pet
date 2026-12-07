import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { arProps, bedRadius, bowlRadius } from '../lib/arProps';
import { handState } from '../lib/handState';
import { detectHandFrame, ensureHandTracker, stopHandTracking, updateHand3D } from '../lib/handTracking';
import { activeSurface } from '../lib/surfaceMap';
import { captureBridge } from '../lib/photoCapture';
import { realLight } from '../lib/realLight';
import { petRegistry } from '../lib/petRegistry';
import { FUR_LAYER } from '../lib/sculpt/furMaterial';
import { DogBed, FoodBowl, KibblePile } from './props/HQProps';

/* =====================================================================
 * 가림막 재질: 색은 그리지 않고 깊이만 기록 → 그 뒤에 있는 펫이 가려짐
 * ===================================================================== */
function useOccluderMaterial() {
  const mat = useMemo(() => {
    const m = new THREE.MeshBasicMaterial({ colorWrite: false });
    m.depthWrite = true;
    m.depthTest = true;
    return m;
  }, []);
  useEffect(() => () => mat.dispose(), [mat]);
  return mat;
}

/* =====================================================================
 * 손 인식 실행 + 3D 손 위치 계산
 * ===================================================================== */
export function HandBridge({ enabled, metric, xr8 }: { enabled: boolean; metric: boolean; xr8: boolean }) {
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const acc = useRef(0);
  const v = useMemo(() => new THREE.Vector3(), []);

  useEffect(() => {
    if (!enabled) {
      stopHandTracking();
      return undefined;
    }
    void ensureHandTracker();
    return () => stopHandTracking();
  }, [enabled]);

  useFrame((_, delta) => {
    if (!enabled || handState.status !== 'ready') return;
    acc.current += delta;
    // 초당 약 12번 인식 (배터리·성능과 반응 속도의 균형)
    if (acc.current > 0.08) {
      acc.current = 0;
      if (xr8) {
        const c = captureBridge.engineCanvas;
        if (c) detectHandFrame(c, size.width, size.height);
      } else {
        const vid = realLight.video;
        if (vid && vid.readyState >= 2) {
          const mirrored = getComputedStyle(vid).transform.includes('-1');
          detectHandFrame(vid, size.width, size.height, mirrored);
        }
      }
    }
    const pet = petRegistry.object;
    const dist = pet ? camera.position.distanceTo(pet.getWorldPosition(v)) : 3;
    updateHand3D(camera, metric, dist * 0.45);
  });
  return null;
}

/* =====================================================================
 * 손 가림막: 손가락 마디를 따라 구를 촘촘히 놓아 손 모양을 만듦
 * ===================================================================== */
const BONES: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
];
const PALM_TRIS: [number, number, number][] = [
  [0, 5, 9],
  [0, 9, 13],
  [0, 13, 17],
];
const PER_BONE = 5;
const PALM_SAMPLES = 10;
const HAND_SPHERES = BONES.length * PER_BONE + PALM_TRIS.length * PALM_SAMPLES;

export function HandOccluder() {
  const camera = useThree((s) => s.camera);
  const mat = useOccluderMaterial();
  const ref = useRef<THREE.InstancedMesh>(null);
  const geo = useMemo(() => new THREE.SphereGeometry(1, 10, 8), []);
  const m = useMemo(() => new THREE.Matrix4(), []);
  const v = useMemo(() => new THREE.Vector3(), []);
  const q = useMemo(() => new THREE.Quaternion(), []);
  const sc = useMemo(() => new THREE.Vector3(), []);

  useEffect(() => {
    const mesh = ref.current;
    if (mesh) mesh.layers.set(FUR_LAYER);
    return () => geo.dispose();
  }, [geo]);

  useFrame(() => {
    const mesh = ref.current;
    if (!mesh) return;
    // 손이 확실히 인식됐고, 펫보다 카메라에 가까울 때만 가림 (오인식·깊이 오차로 펫이 사라지는 것 방지)
    let show = handState.present;
    if (show) {
      const P0 = handState.points;
      const handD = camera.position.distanceTo(handState.world);
      const pet = petRegistry.object;
      const petD = pet ? camera.position.distanceTo(pet.getWorldPosition(v)) : Infinity;
      // 손은 팔이 닿는 거리(약 0.9m) 안에만 있음. 펫보다 뒤로 계산된 손은 깊이 추정 오류
      show = (!handState.hasWorld || (handD < 0.9 && P0[0].distanceTo(P0[9]) > 0.03)) && handD < petD - 0.04;
    }
    mesh.visible = show;
    if (!show) return;
    const P = handState.points;
    // 손 크기에 맞춘 반지름 (손목~가운데 뿌리 ≈ 9cm 기준)
    const s = P[0].distanceTo(P[9]) / 0.09;
    let n = 0;
    for (const [a, b] of BONES) {
      const finger = a !== 0 && !(a === 5 && b === 9) && !(a === 9 && b === 13) && !(a === 13 && b === 17);
      const r = (finger ? 0.0085 : 0.011) * s;
      for (let k = 0; k < PER_BONE; k++) {
        v.copy(P[a]).lerp(P[b], k / (PER_BONE - 1));
        m.compose(v, q, sc.setScalar(r));
        mesh.setMatrixAt(n++, m);
      }
    }
    // 손바닥 면 채우기
    for (const [a, b, c] of PALM_TRIS) {
      for (let k = 0; k < PALM_SAMPLES; k++) {
        const u = ((k * 0.618) % 1) * 0.9 + 0.05;
        const w = ((k * 0.382 + 0.2) % 1) * (1 - u);
        v.copy(P[a]).multiplyScalar(1 - u - w).addScaledVector(P[b], u).addScaledVector(P[c], w);
        m.compose(v, q, sc.setScalar(0.018 * s));
        mesh.setMatrixAt(n++, m);
      }
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
  });

  return <instancedMesh ref={ref} args={[geo, mat, HAND_SPHERES]} renderOrder={-10} frustumCulled={false} />;
}

/* =====================================================================
 * 가구 가림막: 공간 지도에서 확실한 장애물 칸을 높이만큼 상자로
 * → 펫이 소파·의자 뒤로 가면 실제로 가려짐
 * ===================================================================== */
const MAX_BOXES = 1800;
export function SceneOccluders({ unit }: { unit: number }) {
  const mat = useOccluderMaterial();
  const ref = useRef<THREE.InstancedMesh>(null);
  const geo = useMemo(() => new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), []);
  const st = useRef({ t: 0, version: -1, px: 1e9, pz: 1e9, m: new THREE.Matrix4(), v: new THREE.Vector3() });

  useEffect(() => {
    const mesh = ref.current;
    if (mesh) {
      mesh.layers.set(FUR_LAYER);
      mesh.count = 0;
    }
    return () => geo.dispose();
  }, [geo]);

  useFrame((_, delta) => {
    const mesh = ref.current;
    const map = activeSurface.map;
    if (!mesh) return;
    if (!map || !map.trusted) {
      mesh.count = 0;
      return;
    }
    const s = st.current;
    s.t += delta;
    // 펫 위치 (가림막 금지 구역 중심)
    const pet = petRegistry.object;
    let px = 0;
    let pz = 0;
    if (pet) {
      pet.getWorldPosition(s.v);
      px = s.v.x;
      pz = s.v.z;
    }
    const moved = Math.hypot(px - s.px, pz - s.pz) > 0.03;
    if (s.t < 0.25 || (map.version === s.version && !moved)) return;
    s.t = 0;
    s.version = map.version;
    s.px = px;
    s.pz = pz;
    // 펫 몸이 있는 자리 + 놓을 때 직접 확인한 바닥 + 방석·밥그릇 자리는 가림막 금지
    const keepOut: { x: number; z: number; r: number }[] = [
      { x: px, z: pz, r: unit * 0.6 + 0.05 },
      { x: 0, z: 0, r: Math.max(0.12, unit * 0.75) },
    ];
    if (arProps.bed) keepOut.push({ x: arProps.bed.x, z: arProps.bed.z, r: bedRadius() + 0.05 });
    if (arProps.bowl) keepOut.push({ x: arProps.bowl.x, z: arProps.bowl.z, r: bowlRadius() + 0.05 });
    let n = 0;
    const base = map.planeY;
    map.forEachOccluder(2.4, keepOut, (x, z, top) => {
      if (n >= MAX_BOXES) return;
      // 실제 물체보다 살짝 작게 (경계에서 펫이 먼저 잘려 보이지 않도록)
      s.m.makeScale(map.cell * 0.96, Math.max(0.01, top - 0.015), map.cell * 0.96).setPosition(x, base, z);
      mesh.setMatrixAt(n++, s.m);
    });
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
  });

  return <instancedMesh ref={ref} args={[geo, mat, MAX_BOXES]} renderOrder={-10} frustumCulled={false} />;
}

/* =====================================================================
 * 실제 공간의 방석 · 밥그릇 (+ 놓을 자리 미리보기)
 * ===================================================================== */
export function ARFurniture({ unit }: { unit: number }) {
  const camera = useThree((s) => s.camera);
  const bedRef = useRef<THREE.Group>(null);
  const bowlRef = useRef<THREE.Group>(null);
  const ringRef = useRef<THREE.Mesh>(null);
  const [food, setFood] = useState(0);
  const st = useRef({
    ray: new THREE.Raycaster(),
    ndc: new THREE.Vector2(0, -0.1),
    plane: new THREE.Plane(new THREE.Vector3(0, 1, 0), 0),
    hit: new THREE.Vector3(),
    food: -1,
  });
  const ringMat = useMemo(
    () => new THREE.MeshBasicMaterial({ color: '#FFFFFF', transparent: true, opacity: 0.85, depthWrite: false, toneMapped: false }),
    [],
  );
  const ringGeo = useMemo(() => new THREE.RingGeometry(0.88, 1, 48).rotateX(-Math.PI / 2), []);

  useEffect(() => {
    arProps.unit = unit;
  }, [unit]);

  useFrame(() => {
    const s = st.current;
    // ---------- 놓을 자리 미리보기 ----------
    if (arProps.placing) {
      s.ray.setFromCamera(s.ndc, camera);
      const hit = s.ray.ray.intersectPlane(s.plane, s.hit);
      if (hit) {
        const r = arProps.placing === 'bed' ? bedRadius() : bowlRadius();
        const camDist = Math.hypot(hit.x - camera.position.x, hit.z - camera.position.z);
        const map = activeSurface.map;
        const pet = petRegistry.object;
        const petDist = pet ? Math.hypot(hit.x - pet.position.x, hit.z - pet.position.z) : 9;
        const ok =
          camDist < 3 &&
          petDist > r + unit * 0.3 &&
          (!map || map.isWalkable(hit.x, hit.z, Math.max(0.02, r * 0.55)));
        arProps.preview = {
          x: hit.x,
          z: hit.z,
          rotY: Math.atan2(camera.position.x - hit.x, camera.position.z - hit.z),
          ok,
        };
      } else {
        arProps.preview = null;
      }
    } else {
      arProps.preview = null;
    }

    const pv = arProps.preview;
    const bed = arProps.placing === 'bed' && pv ? pv : arProps.bed;
    const bowl = arProps.placing === 'bowl' && pv ? pv : arProps.bowl;

    const bg = bedRef.current;
    if (bg) {
      bg.visible = Boolean(bed);
      if (bed) {
        bg.position.set(bed.x, 0, bed.z);
        bg.rotation.y = bed.rotY;
        bg.scale.setScalar(bedRadius() / 0.57);
      }
    }
    const wg = bowlRef.current;
    if (wg) {
      wg.visible = Boolean(bowl);
      if (bowl) {
        wg.position.set(bowl.x, 0, bowl.z);
        wg.rotation.y = bowl.rotY;
        wg.scale.setScalar(bowlRadius() / 0.15);
      }
    }
    const ring = ringRef.current;
    if (ring) {
      ring.visible = Boolean(arProps.placing && pv);
      if (pv && arProps.placing) {
        const r = (arProps.placing === 'bed' ? bedRadius() : bowlRadius()) * 1.15;
        ring.position.set(pv.x, 0.002, pv.z);
        ring.scale.setScalar(r);
        ringMat.color.set(pv.ok ? '#FFFFFF' : '#FF6B5E');
      }
    }
    // 사료 양 (먹는 만큼 줄어듦)
    const f = arProps.bowl ? Math.round(arProps.bowl.food * 20) / 20 : 0;
    if (f !== s.food) {
      s.food = f;
      setFood(f);
    }
  });

  return (
    <group>
      <group ref={bedRef} visible={false}>
        <DogBed />
      </group>
      <group ref={bowlRef} visible={false}>
        <FoodBowl withFood={false} />
        <KibblePile fill={food} />
      </group>
      <mesh ref={ringRef} geometry={ringGeo} material={ringMat} visible={false} renderOrder={3} />
    </group>
  );
}
