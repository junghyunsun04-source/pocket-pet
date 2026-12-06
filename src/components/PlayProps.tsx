import { forwardRef, useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { BoneTreat, TennisBall, YarnBall } from './props/HQProps';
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
      fish: new THREE.MeshPhysicalMaterial({ color: '#7FB4E6', roughness: 0.3, metalness: 0.25, clearcoat: 0.8, clearcoatRoughness: 0.2 }),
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
        /* 뼈다귀 비스킷 (구운 결·기공 텍스처) */
        <BoneTreat />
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
export const Toy3D = forwardRef<THREE.Group, { species: PetSpecies }>(function Toy3D({ species }, ref) {
  const r = TOY_RADIUS[species];

  return (
    <group ref={ref} visible={false}>
      {species === 'dog' ? (
        /* 테니스공 (펠트 보풀 + 실제 솔기 곡선) */
        <TennisBall radius={r} />
      ) : (
        /* 털실 공 (여러 방향으로 감긴 실 + 풀린 실 끝) */
        <YarnBall radius={r} />
      )}
    </group>
  );
});
