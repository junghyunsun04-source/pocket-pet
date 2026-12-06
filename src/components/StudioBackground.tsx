import { useMemo } from 'react';
import * as THREE from 'three';
import { RoundedBox } from '@react-three/drei';
import { plasterTexture, pawArtTexture, rugTextures, skyTexture, woodFloorTextures } from '../lib/props/textures';
import { DogBed, FoodBowl, PottedPlant, TennisBall, WaterBowl } from './props/HQProps';

/** 스튜디오 모드 공통 색상 (따뜻한 크림색 방) */
export const STUDIO_BG = '#F4E9DF';

/**
 * 카메라를 쓸 수 없을 때(권한 거부 / PC / 카메라 OFF) 보여 주는 3D 방.
 *  - 오크 마루 · 회벽 + 징두리 판넬 · 햇살 드는 창 + 얇은 커튼 · 양털 러그
 *  - 도넛 방석 · 화분 · 도자기 밥그릇 · 물그릇 · 테니스공 · 발바닥 액자
 *  - 키 라이트 그림자를 바닥과 소품이 받음
 *
 * ⚠️ ContactShadows 가 바닥면 아래에서 위로 깊이를 찍기 때문에,
 *    바닥·러그는 모두 y < 0 에 살짝 내려 둡니다.
 */
export function StudioBackground() {
  const mats = useMemo(() => {
    const wood = woodFloorTextures();
    const rug = rugTextures();
    return {
      floor: new THREE.MeshStandardMaterial({ map: wood.map, bumpMap: wood.bump, bumpScale: 1.5, roughness: 0.55, metalness: 0 }),
      rug: new THREE.MeshPhysicalMaterial({
        map: rug.map,
        bumpMap: rug.bump,
        bumpScale: 3,
        roughness: 1,
        sheen: 1,
        sheenRoughness: 0.7,
        sheenColor: new THREE.Color('#FFFFFF'),
      }),
      wall: new THREE.MeshStandardMaterial({ map: plasterTexture('#F7ECE4'), roughness: 0.95 }),
      panel: new THREE.MeshStandardMaterial({ color: '#FFF8F2', roughness: 0.6 }),
      trim: new THREE.MeshStandardMaterial({ color: '#FFFDFB', roughness: 0.45 }),
      sky: new THREE.MeshBasicMaterial({ map: skyTexture(), toneMapped: false }),
      curtain: new THREE.MeshPhysicalMaterial({
        color: '#FFF7EE',
        roughness: 0.9,
        transparent: true,
        opacity: 0.82,
        side: THREE.DoubleSide,
        sheen: 0.6,
        sheenColor: new THREE.Color('#FFFFFF'),
      }),
      frameWood: new THREE.MeshStandardMaterial({ color: '#C9A27C', roughness: 0.5 }),
      art1: new THREE.MeshStandardMaterial({ map: pawArtTexture('#CFE8DC', '#7FB89E', 'mint'), roughness: 0.8 }),
      art2: new THREE.MeshStandardMaterial({ map: pawArtTexture('#FBE3D6', '#E9A88B', 'peach'), roughness: 0.8 }),
    };
  }, []);

  // 커튼: 세로 주름 물결
  const curtainGeo = useMemo(() => {
    const g = new THREE.PlaneGeometry(0.9, 2.9, 40, 1);
    const pos = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      pos.setZ(i, Math.sin(x * 22) * 0.04 + Math.sin(x * 9) * 0.02);
    }
    g.computeVertexNormals();
    return g;
  }, []);

  return (
    <group>
      <color attach="background" args={[STUDIO_BG]} />
      <fog attach="fog" args={[STUDIO_BG, 10, 22]} />

      {/* ---------- 오크 마루 ---------- */}
      <mesh rotation-x={-Math.PI / 2} position={[0, -0.012, 0]} material={mats.floor} receiveShadow>
        <circleGeometry args={[14, 72]} />
      </mesh>

      {/* 양털 러그 */}
      <mesh rotation-x={-Math.PI / 2} position={[0, -0.006, 0]} material={mats.rug} receiveShadow>
        <circleGeometry args={[1.15, 72]} />
      </mesh>

      {/* ---------- 뒷벽 ---------- */}
      <mesh position={[0, 3, -5.2]} material={mats.wall} receiveShadow>
        <planeGeometry args={[30, 6]} />
      </mesh>
      {/* 징두리 판넬 + 몰딩 */}
      <mesh position={[0, 0.5, -5.17]} material={mats.panel} receiveShadow>
        <boxGeometry args={[30, 1.0, 0.04]} />
      </mesh>
      <mesh position={[0, 1.02, -5.14]} material={mats.trim}>
        <boxGeometry args={[30, 0.05, 0.07]} />
      </mesh>
      <mesh position={[0, 0.07, -5.13]} material={mats.trim}>
        <boxGeometry args={[30, 0.14, 0.06]} />
      </mesh>
      {Array.from({ length: 9 }, (_, i) => (
        <RoundedBox key={i} args={[1.1, 0.6, 0.02]} radius={0.01} smoothness={2} position={[(i - 4) * 1.4, 0.55, -5.15]} material={mats.trim} />
      ))}

      {/* ---------- 창문 (하늘 + 창틀 + 커튼) ---------- */}
      <group position={[-1.6, 0, -5.12]}>
        <mesh position={[0, 2.25, -0.01]} material={mats.sky}>
          <planeGeometry args={[1.7, 1.9]} />
        </mesh>
        {/* 창틀 */}
        {(
          [
            [0, 3.22, 1.86, 0.08],
            [0, 1.28, 1.86, 0.1],
            [-0.9, 2.25, 0.08, 2.02],
            [0.9, 2.25, 0.08, 2.02],
            [0, 2.25, 0.05, 1.9],
            [0, 2.25, 1.7, 0.05],
          ] as const
        ).map(([x, y, w, h], i) => (
          <mesh key={i} position={[x, y, 0.02]} material={mats.trim} castShadow>
            <boxGeometry args={[w, h, 0.07]} />
          </mesh>
        ))}
        {/* 창턱 */}
        <mesh position={[0, 1.22, 0.1]} material={mats.trim} castShadow receiveShadow>
          <boxGeometry args={[2.05, 0.05, 0.22]} />
        </mesh>
        {/* 커튼 */}
        <mesh geometry={curtainGeo} material={mats.curtain} position={[-1.15, 1.95, 0.14]} />
        <mesh geometry={curtainGeo} material={mats.curtain} position={[1.15, 1.95, 0.14]} />
        <mesh position={[0, 3.42, 0.15]} rotation-z={Math.PI / 2} material={mats.frameWood}>
          <cylinderGeometry args={[0.02, 0.02, 3.1, 12]} />
        </mesh>
      </group>

      {/* 발바닥 액자 2개 */}
      <group position={[1.35, 2.15, -5.13]}>
        <RoundedBox args={[0.78, 0.6, 0.05]} radius={0.015} smoothness={3} material={mats.frameWood} castShadow />
        <mesh position={[0, 0, 0.027]} material={mats.art1}>
          <planeGeometry args={[0.66, 0.48]} />
        </mesh>
      </group>
      <group position={[2.25, 2.35, -5.13]}>
        <RoundedBox args={[0.5, 0.62, 0.05]} radius={0.015} smoothness={3} material={mats.frameWood} castShadow />
        <mesh position={[0, 0, 0.027]} material={mats.art2}>
          <planeGeometry args={[0.4, 0.52]} />
        </mesh>
      </group>

      {/* ---------- 소품 ---------- */}
      <group position={[-1.35, 0, -2.9]} scale={1.6}>
        <PottedPlant />
      </group>
      <group position={[1.35, -0.005, -2.55]} scale={1.35} rotation-y={0.3}>
        <DogBed />
      </group>
      <group position={[0.95, 0.12, -1.3]} rotation={[0.4, 0.8, 0.2]}>
        <TennisBall radius={0.12} />
      </group>
      <group position={[-0.95, 0, -1.4]} scale={1.35}>
        <FoodBowl />
      </group>
      <group position={[-0.5, 0, -1.75]} scale={1.3}>
        <WaterBowl />
      </group>
    </group>
  );
}
