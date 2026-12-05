import { Grid, RoundedBox } from '@react-three/drei';

/** 스튜디오 모드 공통 색상 */
export const STUDIO_BG = '#FCEFF3';

/**
 * 카메라를 쓸 수 없을 때(권한 거부 / PC / 카메라 OFF) 보여 주는
 * 파스텔 톤 3D 실내 스튜디오.
 *
 * ⚠️ ContactShadows 가 바닥면 아래에서 위로 깊이를 찍기 때문에,
 *    바닥·러그·그리드는 모두 y < 0 에 살짝 내려 둡니다.
 *    (y ≥ 0 에 두면 바닥 전체가 그림자로 새카맣게 찍힘)
 */
export function StudioBackground() {
  return (
    <group>
      <color attach="background" args={[STUDIO_BG]} />
      <fog attach="fog" args={[STUDIO_BG, 9, 20]} />

      {/* ---------- 바닥 ---------- */}
      <mesh rotation-x={-Math.PI / 2} position={[0, -0.012, 0]}>
        <circleGeometry args={[14, 72]} />
        <meshStandardMaterial color="#FBE6EC" roughness={0.92} metalness={0} />
      </mesh>

      {/* 바닥 그리드 */}
      <Grid
        position={[0, -0.008, 0]}
        args={[24, 24]}
        cellSize={0.25}
        cellThickness={0.7}
        cellColor="#EDB6C8"
        sectionSize={1}
        sectionThickness={1.15}
        sectionColor="#DE8FAE"
        fadeDistance={16}
        fadeStrength={1.3}
        followCamera={false}
        infiniteGrid
      />

      {/* 펫 아래 둥근 러그 */}
      <mesh rotation-x={-Math.PI / 2} position={[0, -0.006, 0]}>
        <circleGeometry args={[1.05, 64]} />
        <meshStandardMaterial color="#FFF8F3" roughness={1} metalness={0} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position={[0, -0.005, 0]}>
        <ringGeometry args={[0.92, 1.0, 64]} />
        <meshStandardMaterial color="#F7C6D6" roughness={1} metalness={0} />
      </mesh>

      {/* ---------- 뒷벽 + 아치형 창문 ---------- */}
      <mesh position={[0, 3, -5.2]}>
        <planeGeometry args={[30, 6]} />
        <meshStandardMaterial color="#FDE9EF" roughness={0.95} metalness={0} />
      </mesh>
      {/* 걸레받이 */}
      <mesh position={[0, 0.1, -5.15]}>
        <boxGeometry args={[30, 0.2, 0.06]} />
        <meshStandardMaterial color="#F6D3DE" roughness={0.9} />
      </mesh>
      {/* 아치 창문 */}
      <group position={[0, 0, -5.16]}>
        <mesh position={[0, 1.55, 0]}>
          <planeGeometry args={[1.8, 1.7]} />
          <meshStandardMaterial color="#E6F2FF" roughness={0.6} emissive="#E6F2FF" emissiveIntensity={0.35} />
        </mesh>
        <mesh position={[0, 2.4, 0]}>
          <circleGeometry args={[0.9, 48, 0, Math.PI]} />
          <meshStandardMaterial color="#E6F2FF" roughness={0.6} emissive="#E6F2FF" emissiveIntensity={0.35} />
        </mesh>
        <mesh position={[0, 1.95, 0.005]}>
          <planeGeometry args={[0.05, 2.6]} />
          <meshStandardMaterial color="#FFFFFF" roughness={0.7} />
        </mesh>
        <mesh position={[0, 1.8, 0.005]}>
          <planeGeometry args={[1.8, 0.05]} />
          <meshStandardMaterial color="#FFFFFF" roughness={0.7} />
        </mesh>
      </group>

      {/* 벽 액자 */}
      <RoundedBox args={[0.8, 0.6, 0.05]} radius={0.04} smoothness={4} position={[-2.1, 2.1, -5.12]}>
        <meshStandardMaterial color="#BFE8D6" roughness={0.7} />
      </RoundedBox>
      <mesh position={[2.1, 2.2, -5.12]}>
        <circleGeometry args={[0.36, 48]} />
        <meshStandardMaterial color="#FFE08A" roughness={0.7} />
      </mesh>

      {/* ---------- 소품 ---------- */}
      {/* 화분 */}
      <group position={[-1.25, 0, -2.9]}>
        <mesh position={[0, 0.22, 0]}>
          <cylinderGeometry args={[0.22, 0.17, 0.44, 32]} />
          <meshStandardMaterial color="#BFE3F2" roughness={0.6} />
        </mesh>
        <mesh position={[0, 0.62, 0]} scale={[0.32, 0.36, 0.32]}>
          <sphereGeometry args={[1, 32, 24]} />
          <meshStandardMaterial color="#9ED9B5" roughness={0.8} />
        </mesh>
        <mesh position={[0.14, 0.86, 0.05]} scale={[0.2, 0.22, 0.2]}>
          <sphereGeometry args={[1, 24, 16]} />
          <meshStandardMaterial color="#8CCFA6" roughness={0.8} />
        </mesh>
      </group>

      {/* 푹신한 쿠션 */}
      <group position={[1.3, 0, -2.6]}>
        <mesh position={[0, 0.2, 0]} scale={[0.5, 0.22, 0.5]}>
          <sphereGeometry args={[1, 40, 24]} />
          <meshStandardMaterial color="#D9C8F5" roughness={0.85} />
        </mesh>
        <mesh position={[0, 0.27, 0]} scale={[0.36, 0.16, 0.36]}>
          <sphereGeometry args={[1, 32, 20]} />
          <meshStandardMaterial color="#E6DAFA" roughness={0.85} />
        </mesh>
      </group>

      {/* 장난감 공 */}
      <mesh position={[0.95, 0.11, -1.25]}>
        <sphereGeometry args={[0.11, 32, 20]} />
        <meshStandardMaterial color="#FFCF6E" roughness={0.45} />
      </mesh>
      <mesh position={[0.95, 0.11, -1.25]} rotation={[0.4, 0.3, 0.9]}>
        <torusGeometry args={[0.108, 0.012, 8, 40]} />
        <meshStandardMaterial color="#FF8E7A" roughness={0.5} />
      </mesh>

      {/* 밥그릇 */}
      <group position={[-0.95, 0, -1.4]}>
        <mesh position={[0, 0.06, 0]}>
          <cylinderGeometry args={[0.17, 0.13, 0.12, 32]} />
          <meshStandardMaterial color="#FFB7C9" roughness={0.5} />
        </mesh>
        <mesh position={[0, 0.121, 0]} rotation-x={-Math.PI / 2}>
          <circleGeometry args={[0.145, 32]} />
          <meshStandardMaterial color="#C98B5E" roughness={0.9} />
        </mesh>
      </group>
    </group>
  );
}
