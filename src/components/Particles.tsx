import { forwardRef, useEffect, useImperativeHandle, useMemo } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';

/* =====================================================================
 * 3D 파티클 (하트 · 반짝이 · Zzz)
 *  - 종류별로 메시 풀을 미리 만들어 두고 재사용 → 생성/삭제 비용 0
 *  - 모든 파티클은 카메라를 바라보는 빌보드 + 살짝 흔들림
 *  - 외부 폰트/이미지 없이 Shape → ExtrudeGeometry 로 직접 모델링
 * ===================================================================== */

export type ParticleKind = 'heart' | 'sparkle' | 'z';

export interface ParticleApi {
  /** origin(월드 좌표)에서 파티클 방출 */
  emit: (kind: ParticleKind, origin: THREE.Vector3, count?: number) => void;
}

/* ---------- 지오메트리 ---------- */
function createHeartGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(0, -0.62);
  s.bezierCurveTo(-0.15, -0.45, -0.95, -0.05, -0.95, 0.38);
  s.bezierCurveTo(-0.95, 0.78, -0.48, 0.98, -0.2, 0.86);
  s.bezierCurveTo(-0.08, 0.8, 0, 0.68, 0, 0.6);
  s.bezierCurveTo(0, 0.68, 0.08, 0.8, 0.2, 0.86);
  s.bezierCurveTo(0.48, 0.98, 0.95, 0.78, 0.95, 0.38);
  s.bezierCurveTo(0.95, -0.05, 0.15, -0.45, 0, -0.62);
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.32,
    bevelEnabled: true,
    bevelThickness: 0.16,
    bevelSize: 0.12,
    bevelSegments: 5,
    curveSegments: 18,
  });
  geo.center();
  return geo;
}

function createStarGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const points = 4;
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? 1 : 0.32;
    const a = (i / (points * 2)) * Math.PI * 2 + Math.PI / 2;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) s.moveTo(x, y);
    else s.lineTo(x, y);
  }
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.12,
    bevelEnabled: true,
    bevelThickness: 0.06,
    bevelSize: 0.05,
    bevelSegments: 2,
  });
  geo.center();
  return geo;
}

function createZGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const pts: [number, number][] = [
    [-0.5, 0.5],
    [0.5, 0.5],
    [0.5, 0.3],
    [-0.16, -0.3],
    [0.5, -0.3],
    [0.5, -0.5],
    [-0.5, -0.5],
    [-0.5, -0.3],
    [0.16, 0.3],
    [-0.5, 0.3],
  ];
  pts.forEach(([x, y], i) => (i === 0 ? s.moveTo(x, y) : s.lineTo(x, y)));
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.16,
    bevelEnabled: true,
    bevelThickness: 0.06,
    bevelSize: 0.05,
    bevelSegments: 3,
  });
  geo.center();
  return geo;
}

const GEOMETRY: Record<ParticleKind, THREE.BufferGeometry> = {
  heart: createHeartGeometry(),
  sparkle: createStarGeometry(),
  z: createZGeometry(),
};

const SPARKLE_COLORS = ['#FFE27A', '#FFFFFF', '#FFC1D9', '#B8F1FF', '#FFD36E'];
const HEART_COLORS = ['#FF6F9C', '#FF86B0', '#FF5A8A'];

/* ---------- 풀 ---------- */
interface Slot {
  mesh: THREE.Mesh | null;
  material: THREE.MeshStandardMaterial | THREE.MeshBasicMaterial;
  alive: boolean;
  age: number;
  life: number;
  size: number;
  seed: number;
  spin: number;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
}

const POOL_SIZE: Record<ParticleKind, number> = { heart: 20, sparkle: 40, z: 8 };

function createMaterial(kind: ParticleKind): Slot['material'] {
  switch (kind) {
    case 'heart':
      return new THREE.MeshStandardMaterial({
        color: '#FF6F9C',
        emissive: '#FF3D7F',
        emissiveIntensity: 0.35,
        roughness: 0.3,
        metalness: 0,
        transparent: true,
        depthWrite: false,
      });
    case 'sparkle':
      return new THREE.MeshBasicMaterial({ color: '#FFE27A', transparent: true, depthWrite: false, toneMapped: false });
    case 'z':
    default:
      return new THREE.MeshStandardMaterial({
        color: '#C9BBFF',
        emissive: '#8F7BFF',
        emissiveIntensity: 0.35,
        roughness: 0.4,
        metalness: 0,
        transparent: true,
        depthWrite: false,
      });
  }
}

function createPool(kind: ParticleKind): Slot[] {
  return Array.from({ length: POOL_SIZE[kind] }, () => ({
    mesh: null,
    material: createMaterial(kind),
    alive: false,
    age: 0,
    life: 1,
    size: 0.1,
    seed: 0,
    spin: 0,
    position: new THREE.Vector3(),
    velocity: new THREE.Vector3(),
  }));
}

const easeOutBack = (x: number) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
};

const rand = (min: number, max: number) => min + Math.random() * (max - min);

export const Particles = forwardRef<ParticleApi, { unit?: number }>(function Particles({ unit = 1 }, ref) {
  const camera = useThree((s) => s.camera);
  const pools = useMemo<Record<ParticleKind, Slot[]>>(
    () => ({ heart: createPool('heart'), sparkle: createPool('sparkle'), z: createPool('z') }),
    [],
  );

  useEffect(
    () => () => {
      (Object.values(pools) as Slot[][]).forEach((pool) => pool.forEach((slot) => slot.material.dispose()));
    },
    [pools],
  );

  useImperativeHandle(
    ref,
    () => ({
      emit(kind, origin, count = 1) {
        const pool = pools[kind];
        for (let n = 0; n < count; n++) {
          // 빈 슬롯이 없으면 가장 오래된 파티클을 재사용
          let slot = pool.find((s) => !s.alive);
          if (!slot) slot = pool.reduce((a, b) => (a.age / a.life > b.age / b.life ? a : b));

          slot.alive = true;
          slot.age = 0;
          slot.seed = Math.random() * 100;
          slot.spin = rand(-1, 1);
          slot.position.copy(origin);

          if (kind === 'heart') {
            slot.life = rand(1.2, 1.6);
            slot.size = rand(0.07, 0.1);
            slot.position.add(new THREE.Vector3(rand(-0.12, 0.12), rand(0, 0.08), rand(-0.05, 0.05)).multiplyScalar(unit));
            slot.velocity.set(rand(-0.16, 0.16), rand(0.5, 0.75), rand(-0.08, 0.08));
            slot.material.color.set(HEART_COLORS[Math.floor(Math.random() * HEART_COLORS.length)]);
          } else if (kind === 'sparkle') {
            slot.life = rand(0.6, 0.95);
            slot.size = rand(0.035, 0.06);
            const dir = new THREE.Vector3(rand(-1, 1), rand(0.2, 1.2), rand(-1, 1)).normalize();
            slot.velocity.copy(dir.multiplyScalar(rand(0.6, 1.3)));
            slot.material.color.set(SPARKLE_COLORS[Math.floor(Math.random() * SPARKLE_COLORS.length)]);
          } else {
            slot.life = 2.4;
            slot.size = rand(0.07, 0.09);
            slot.velocity.set(rand(0.05, 0.1), rand(0.2, 0.26), 0);
          }
          // 보이기는 다음 업데이트에서 위치·크기를 계산한 뒤에 (첫 프레임 번쩍임 방지)
          // 실제 공간 AR(미터 단위)에서는 크기·속도를 월드 배율에 맞춤
          slot.size *= unit;
          slot.velocity.multiplyScalar(unit);
          if (slot.mesh) slot.mesh.visible = false;
        }
      },
    }),
    [pools, unit],
  );

  useFrame((_, delta) => {
    const dt = Math.max(0, Math.min(delta, 0.1));
    (Object.keys(pools) as ParticleKind[]).forEach((kind) => {
      for (const slot of pools[kind]) {
        const mesh = slot.mesh;
        if (!mesh) continue;
        if (!slot.alive) {
          if (mesh.visible) mesh.visible = false;
          continue;
        }
        slot.age += dt;
        const p = slot.age / slot.life;
        if (p >= 1) {
          slot.alive = false;
          mesh.visible = false;
          continue;
        }

        let scale = slot.size;
        let opacity = 1;

        if (kind === 'heart') {
          slot.velocity.y *= 1 - 0.9 * dt;
          slot.position.addScaledVector(slot.velocity, dt);
          const pop = easeOutBack(Math.min(1, slot.age / 0.22));
          scale = slot.size * pop;
          opacity = 1 - THREE.MathUtils.smoothstep(p, 0.55, 1);
          mesh.position.copy(slot.position);
          mesh.position.x += Math.sin(slot.age * 6 + slot.seed) * 0.03 * unit;
          mesh.quaternion.copy(camera.quaternion);
          mesh.rotateZ(Math.sin(slot.age * 5 + slot.seed) * 0.25);
          mesh.rotateY(Math.sin(slot.age * 3 + slot.seed) * 0.5);
        } else if (kind === 'sparkle') {
          slot.velocity.y -= 1.3 * unit * dt;
          slot.velocity.multiplyScalar(1 - 1.8 * dt);
          slot.position.addScaledVector(slot.velocity, dt);
          scale = slot.size * Math.min(1, slot.age / 0.08) * Math.pow(1 - p, 0.6);
          opacity = 1 - p * p;
          mesh.position.copy(slot.position);
          mesh.quaternion.copy(camera.quaternion);
          mesh.rotateZ(slot.age * 6 * slot.spin);
        } else {
          slot.position.addScaledVector(slot.velocity, dt);
          scale = slot.size * (0.6 + 0.8 * p);
          opacity = Math.min(1, slot.age / 0.25) * (1 - THREE.MathUtils.smoothstep(p, 0.65, 1));
          mesh.position.copy(slot.position);
          mesh.position.x += Math.sin(slot.age * 2.2 + slot.seed) * 0.04 * unit;
          mesh.quaternion.copy(camera.quaternion);
          mesh.rotateZ(0.25 + Math.sin(slot.age * 2 + slot.seed) * 0.15);
        }

        mesh.scale.setScalar(Math.max(0.0001, scale));
        slot.material.opacity = opacity;
        mesh.visible = true;
      }
    });
  });

  return (
    <group>
      {(Object.keys(pools) as ParticleKind[]).map((kind) =>
        pools[kind].map((slot, i) => (
          <mesh
            key={`${kind}-${i}`}
            ref={(el) => {
              slot.mesh = el;
            }}
            geometry={GEOMETRY[kind]}
            material={slot.material}
            visible={false}
            renderOrder={10}
            frustumCulled={false}
          />
        )),
      )}
    </group>
  );
});
