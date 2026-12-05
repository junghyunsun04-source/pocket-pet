import { forwardRef, useEffect, useMemo } from 'react';
import * as THREE from 'three';
import type { PetSpecies } from '../types/pet';

/* =====================================================================
 * 교감 소품: 간식(뼈다귀 / 생선) · 장난감(테니스공 / 털실 공)
 *  - 위치·회전·스케일은 PetActor 가 매 프레임 직접 제어 (forwardRef 그룹)
 * ===================================================================== */

/** 바닥에 놓였을 때 간식 중심 높이 */
export const TREAT_REST_Y = 0.036;

/** 장난감 반지름 */
export const TOY_RADIUS: Record<PetSpecies, number> = {
  dog: 0.09,
  cat: 0.1,
};

const SPHERE = new THREE.SphereGeometry(1, 32, 20);

/* ---------- 간식 ---------- */
function useTreatMaterials() {
  const mats = useMemo(
    () => ({
      bone: new THREE.MeshStandardMaterial({ color: '#F7E7CC', roughness: 0.55, metalness: 0 }),
      fish: new THREE.MeshStandardMaterial({ color: '#7FB4E6', roughness: 0.3, metalness: 0.25 }),
      fishBelly: new THREE.MeshStandardMaterial({ color: '#E3F1FF', roughness: 0.35, metalness: 0.1 }),
      fishFin: new THREE.MeshStandardMaterial({ color: '#5E97D1', roughness: 0.4, metalness: 0.2 }),
      white: new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.3 }),
      black: new THREE.MeshStandardMaterial({ color: '#141014', roughness: 0.1 }),
    }),
    [],
  );
  useEffect(() => () => Object.values(mats).forEach((m) => m.dispose()), [mats]);
  return mats;
}

export const Treat3D = forwardRef<THREE.Group, { species: PetSpecies }>(function Treat3D({ species }, ref) {
  const m = useTreatMaterials();

  return (
    <group ref={ref} visible={false}>
      {species === 'dog' ? (
        /* 뼈다귀 */
        <group>
          <mesh material={m.bone} rotation={[0, 0, Math.PI / 2]}>
            <capsuleGeometry args={[0.024, 0.14, 6, 14]} />
          </mesh>
          {(
            [
              [0.085, 0.024],
              [0.085, -0.024],
              [-0.085, 0.024],
              [-0.085, -0.024],
            ] as const
          ).map(([x, y]) => (
            <mesh key={`${x}${y}`} geometry={SPHERE} material={m.bone} position={[x, y, 0]} scale={0.034} />
          ))}
        </group>
      ) : (
        /* 생선 */
        <group>
          <mesh geometry={SPHERE} material={m.fish} scale={[0.1, 0.05, 0.034]} />
          <mesh geometry={SPHERE} material={m.fishBelly} position={[0.005, -0.016, 0]} scale={[0.085, 0.032, 0.03]} />
          <mesh material={m.fishFin} position={[-0.12, 0, 0]} rotation={[0, 0, -Math.PI / 2]} scale={[1, 1, 0.35]}>
            <coneGeometry args={[0.05, 0.065, 16]} />
          </mesh>
          <mesh material={m.fishFin} position={[0, 0.048, 0]} rotation={[0, 0, -0.3]} scale={[1, 1, 0.3]}>
            <coneGeometry args={[0.022, 0.04, 12]} />
          </mesh>
          {[1, -1].map((side) => (
            <group key={side} position={[0.058, 0.012, side * 0.026]}>
              <mesh geometry={SPHERE} material={m.white} scale={0.011} />
              <mesh geometry={SPHERE} material={m.black} position={[0.002, 0, side * 0.006]} scale={0.0065} />
            </group>
          ))}
        </group>
      )}
    </group>
  );
});

/* ---------- 장난감 ---------- */
function useToyMaterials() {
  const mats = useMemo(
    () => ({
      tennis: new THREE.MeshStandardMaterial({ color: '#D6F25C', roughness: 0.85, metalness: 0 }),
      seam: new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.7 }),
      yarn: new THREE.MeshStandardMaterial({ color: '#F7A8C4', roughness: 0.95, metalness: 0 }),
      yarnLine: new THREE.MeshStandardMaterial({ color: '#EE86AE', roughness: 0.9, metalness: 0 }),
    }),
    [],
  );
  useEffect(() => () => Object.values(mats).forEach((m) => m.dispose()), [mats]);
  return mats;
}

/** 털실 공을 감싸는 실타래 방향들 (고정 시드) */
const YARN_RINGS: [number, number, number][] = [
  [0, 0, 0],
  [Math.PI / 2, 0, 0.3],
  [0.6, Math.PI / 2, 0],
  [1.1, 0.4, 1.2],
  [-0.7, 1.3, 0.5],
];

export const Toy3D = forwardRef<THREE.Group, { species: PetSpecies }>(function Toy3D({ species }, ref) {
  const m = useToyMaterials();
  const r = TOY_RADIUS[species];

  return (
    <group ref={ref} visible={false}>
      {species === 'dog' ? (
        /* 테니스공 */
        <group>
          <mesh geometry={SPHERE} material={m.tennis} scale={r} />
          <mesh material={m.seam} rotation={[Math.PI / 2, 0.35, 0]}>
            <torusGeometry args={[r * 1.0, r * 0.07, 8, 48]} />
          </mesh>
          <mesh material={m.seam} rotation={[0.2, Math.PI / 2, 0.9]}>
            <torusGeometry args={[r * 1.0, r * 0.07, 8, 48, Math.PI]} />
          </mesh>
        </group>
      ) : (
        /* 털실 공 */
        <group>
          <mesh geometry={SPHERE} material={m.yarn} scale={r * 0.96} />
          {YARN_RINGS.map((rot, i) => (
            <mesh key={i} material={m.yarnLine} rotation={rot}>
              <torusGeometry args={[r * 0.97, r * 0.075, 6, 40]} />
            </mesh>
          ))}
          {/* 풀려 나온 실 끝 */}
          <mesh material={m.yarnLine} position={[r * 0.6, -r * 0.75, r * 0.3]} rotation={[0.3, 0, 0.9]}>
            <torusGeometry args={[r * 0.5, r * 0.06, 6, 20, Math.PI * 0.8]} />
          </mesh>
        </group>
      )}
    </group>
  );
});
