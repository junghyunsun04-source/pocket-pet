import { useMemo } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  biscuitTextures,
  feltTexture,
  knitTextures,
  leafTexture,
  speckleTexture,
  wickerTextures,
} from '../../lib/props/textures';

/**
 * 고퀄리티 소품 모음 (모두 코드로 모델링 + 절차적 텍스처)
 *  - 테니스공·털실공·뼈다귀 간식·밥그릇·물그릇·방석·화분·라탄 바구니·담요
 *  - 실제 재질 느낌: 펠트 보풀(sheen), 유약 도자기(clearcoat), 니트 천(bump + sheen), 스테인리스(metal)
 *  - 지오메트리는 모듈 단위로 한 번만 만들어 재사용
 */

const geoCache = new Map<string, THREE.BufferGeometry>();
function cachedGeo(key: string, make: () => THREE.BufferGeometry) {
  let g = geoCache.get(key);
  if (!g) {
    g = make();
    geoCache.set(key, g);
  }
  return g;
}

/* =====================================================================
 * 테니스공: 펠트 보풀 + 실제 테니스공 솔기 곡선
 * ===================================================================== */
function tennisSeamGeometry(r: number) {
  return cachedGeo(`seam-${r}`, () => {
    // 테니스공 솔기: 구 위의 "야구공 곡선"
    const a = 0.75;
    const b = 1 - a;
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 160; i++) {
      const t = (i / 160) * Math.PI * 2;
      const x = a * Math.cos(t) + b * Math.cos(3 * t);
      const y = a * Math.sin(t) - b * Math.sin(3 * t);
      const z = 2 * Math.sqrt(a * b) * Math.sin(2 * t);
      pts.push(new THREE.Vector3(x, y, z).normalize().multiplyScalar(r * 1.004));
    }
    const curve = new THREE.CatmullRomCurve3(pts, true);
    return new THREE.TubeGeometry(curve, 220, r * 0.035, 6, true);
  });
}

export function TennisBall({ radius }: { radius: number }) {
  const mats = useMemo(() => {
    const felt = new THREE.MeshPhysicalMaterial({
      map: feltTexture(),
      roughness: 0.95,
      sheen: 1,
      sheenRoughness: 0.75,
      sheenColor: new THREE.Color('#F4FFC0'),
    });
    const seam = new THREE.MeshStandardMaterial({ color: '#F7F7F0', roughness: 0.55 });
    return { felt, seam };
  }, []);
  const sphere = cachedGeo('sphere-hi', () => new THREE.SphereGeometry(1, 40, 28));
  return (
    <group>
      <mesh geometry={sphere} material={mats.felt} scale={radius} castShadow />
      <mesh geometry={tennisSeamGeometry(radius)} material={mats.seam} />
    </group>
  );
}

/* =====================================================================
 * 털실공: 여러 방향으로 감긴 실 가닥 (한 지오메트리로 합침)
 * ===================================================================== */
function yarnGeometry(r: number) {
  return cachedGeo(`yarn-${r}`, () => {
    const parts: THREE.BufferGeometry[] = [];
    const rand = (() => {
      let s = 9;
      return () => ((s = (s * 16807) % 2147483647) / 2147483647);
    })();
    for (let k = 0; k < 18; k++) {
      const axis = new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize();
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis);
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i < 48; i++) {
        const t = (i / 48) * Math.PI * 2;
        const wob = 1 + Math.sin(t * 5 + k) * 0.02;
        pts.push(new THREE.Vector3(Math.cos(t) * r * wob, 0, Math.sin(t) * r * wob).applyQuaternion(q));
      }
      parts.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true), 64, r * 0.05, 5, true));
    }
    // 풀려 나온 실 끝
    const tail = new THREE.CatmullRomCurve3([
      new THREE.Vector3(r * 0.7, -r * 0.6, r * 0.3),
      new THREE.Vector3(r * 1.2, -r * 0.95, r * 0.5),
      new THREE.Vector3(r * 1.8, -r * 1.0, r * 0.2),
    ]);
    parts.push(new THREE.TubeGeometry(tail, 20, r * 0.05, 5, false));
    return mergeGeometries(parts.map((g) => g.toNonIndexed()))!;
  });
}

export function YarnBall({ radius }: { radius: number }) {
  const mats = useMemo(
    () => ({
      core: new THREE.MeshPhysicalMaterial({ color: '#E98BB0', roughness: 1, sheen: 1, sheenRoughness: 0.8, sheenColor: new THREE.Color('#FFD6E6') }),
      yarn: new THREE.MeshPhysicalMaterial({ color: '#F4A3C3', roughness: 1, sheen: 1, sheenRoughness: 0.7, sheenColor: new THREE.Color('#FFE3EE') }),
    }),
    [],
  );
  const sphere = cachedGeo('sphere-hi', () => new THREE.SphereGeometry(1, 40, 28));
  return (
    <group>
      <mesh geometry={sphere} material={mats.core} scale={radius * 0.95} castShadow />
      <mesh geometry={yarnGeometry(radius)} material={mats.yarn} />
    </group>
  );
}

/* =====================================================================
 * 뼈다귀 비스킷 간식
 * ===================================================================== */
function boneGeometry() {
  return cachedGeo('bone', () => {
    const parts: THREE.BufferGeometry[] = [];
    // 가운데 기둥: 가운데가 살짝 잘록한 회전체
    const prof: THREE.Vector2[] = [];
    for (let i = 0; i <= 16; i++) {
      const t = i / 16;
      const rr = 0.022 + Math.pow(Math.abs(t - 0.5) * 2, 3) * 0.008;
      prof.push(new THREE.Vector2(rr, (t - 0.5) * 0.15));
    }
    const shaft = new THREE.LatheGeometry(prof, 20);
    shaft.rotateZ(Math.PI / 2);
    parts.push(shaft);
    for (const x of [-0.08, 0.08]) {
      for (const y of [-0.021, 0.021]) {
        const knob = new THREE.SphereGeometry(0.031, 20, 14);
        knob.scale(1, 1, 0.82);
        knob.translate(x, y, 0);
        parts.push(knob);
      }
    }
    return mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)))!;
  });
}

export function BoneTreat() {
  const mat = useMemo(() => {
    const { map, bump } = biscuitTextures();
    return new THREE.MeshStandardMaterial({ map, bumpMap: bump, bumpScale: 1.2, roughness: 0.82 });
  }, []);
  return <mesh geometry={boneGeometry()} material={mat} castShadow />;
}

/* =====================================================================
 * 도자기 밥그릇 + 사료 / 스테인리스 물그릇
 * ===================================================================== */
function bowlGeometry(r: number, h: number) {
  return cachedGeo(`bowl-${r}-${h}`, () => {
    // 바깥 바닥 → 바깥 벽 → 둥근 입술 → 안쪽 벽 → 안쪽 바닥 (한 줄로 회전)
    const p: THREE.Vector2[] = [];
    p.push(new THREE.Vector2(0, 0.004));
    p.push(new THREE.Vector2(r * 0.7, 0));
    p.push(new THREE.Vector2(r * 0.86, h * 0.08));
    p.push(new THREE.Vector2(r * 0.97, h * 0.55));
    p.push(new THREE.Vector2(r, h * 0.9));
    for (let i = 0; i <= 6; i++) {
      const a = (i / 6) * Math.PI;
      p.push(new THREE.Vector2(r - 0.012 + Math.cos(a) * 0.012, h + Math.sin(a) * 0.01 - 0.004));
    }
    p.push(new THREE.Vector2(r * 0.86, h * 0.72));
    p.push(new THREE.Vector2(r * 0.72, h * 0.3));
    p.push(new THREE.Vector2(r * 0.5, h * 0.2));
    p.push(new THREE.Vector2(0, h * 0.19));
    return new THREE.LatheGeometry(p, 48);
  });
}

function kibbleGeometry() {
  return cachedGeo('kibble', () => {
    const parts: THREE.BufferGeometry[] = [];
    let s = 3;
    const rand = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 70; i++) {
      const g = new THREE.SphereGeometry(0.014, 8, 6);
      g.scale(1, 0.62, 1 + rand() * 0.3);
      g.rotateY(rand() * Math.PI);
      g.rotateX((rand() - 0.5) * 0.8);
      const a = rand() * Math.PI * 2;
      const rr = Math.sqrt(rand()) * 0.1;
      const y = 0.045 + (0.1 - rr) * 0.25 + rand() * 0.01;
      g.translate(Math.cos(a) * rr, y, Math.sin(a) * rr);
      parts.push(g.toNonIndexed());
    }
    return mergeGeometries(parts)!;
  });
}

export function FoodBowl({ color = '#F6C9D3', withFood = true }: { color?: string; withFood?: boolean }) {
  const mats = useMemo(
    () => ({
      glaze: new THREE.MeshPhysicalMaterial({
        map: speckleTexture(color, color),
        roughness: 0.35,
        clearcoat: 0.8,
        clearcoatRoughness: 0.15,
        side: THREE.DoubleSide,
      }),
      kibble: new THREE.MeshStandardMaterial({ color: '#9A5B2E', roughness: 0.7 }),
    }),
    [color],
  );
  return (
    <group>
      <mesh geometry={bowlGeometry(0.15, 0.085)} material={mats.glaze} castShadow receiveShadow />
      {withFood && <mesh geometry={kibbleGeometry()} material={mats.kibble} castShadow />}
    </group>
  );
}

/** 밥그릇 속 사료 (fill: 0 빈 그릇 ~ 1 가득) */
export function KibblePile({ fill }: { fill: number }) {
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ color: '#9A5B2E', roughness: 0.7 }), []);
  if (fill < 0.02) return null;
  return (
    <mesh
      geometry={kibbleGeometry()}
      material={mat}
      castShadow
      position={[0, -0.05 * (1 - fill), 0]}
      scale={[0.75 + 0.25 * fill, 0.4 + 0.6 * fill, 0.75 + 0.25 * fill]}
    />
  );
}

export function WaterBowl() {
  const mats = useMemo(
    () => ({
      steel: new THREE.MeshStandardMaterial({ color: '#D9DEE4', metalness: 1, roughness: 0.22, side: THREE.DoubleSide }),
      water: new THREE.MeshPhysicalMaterial({
        color: '#BFE3F5',
        roughness: 0.05,
        metalness: 0,
        transparent: true,
        opacity: 0.55,
        clearcoat: 1,
      }),
    }),
    [],
  );
  return (
    <group>
      <mesh geometry={bowlGeometry(0.13, 0.065)} material={mats.steel} castShadow receiveShadow />
      <mesh position={[0, 0.048, 0]} rotation-x={-Math.PI / 2} material={mats.water}>
        <circleGeometry args={[0.108, 40]} />
      </mesh>
    </group>
  );
}

/* =====================================================================
 * 도넛 방석 (플리스 + 니트 결)
 * ===================================================================== */
export function DogBed({ color = '#D8CBEF' }: { color?: string }) {
  const mats = useMemo(() => {
    const outer = knitTextures(color, `bed-${color}`, 2);
    const inner = knitTextures('#FFF4EA', 'bed-inner', 1.5);
    return {
      ring: new THREE.MeshPhysicalMaterial({
        map: outer.map,
        bumpMap: outer.bump,
        bumpScale: 2.5,
        roughness: 0.95,
        sheen: 1,
        sheenRoughness: 0.6,
        sheenColor: new THREE.Color('#FFFFFF'),
      }),
      cushion: new THREE.MeshPhysicalMaterial({
        map: inner.map,
        bumpMap: inner.bump,
        bumpScale: 2,
        roughness: 0.95,
        sheen: 1,
        sheenRoughness: 0.5,
        sheenColor: new THREE.Color('#FFFFFF'),
      }),
    };
  }, [color]);
  const ring = cachedGeo('bed-ring', () => {
    const g = new THREE.TorusGeometry(0.42, 0.15, 28, 64);
    g.rotateX(Math.PI / 2);
    // 위아래로 살짝 눌린 쿠션 모양 + 불룩불룩한 퀼팅
    const pos = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const a = Math.atan2(z, x);
      const quilt = 1 + Math.cos(a * 10) * 0.025;
      pos.setXYZ(i, x * quilt, pos.getY(i) * 0.82, z * quilt);
    }
    g.computeVertexNormals();
    g.translate(0, 0.13, 0);
    return g;
  });
  const cushion = cachedGeo('bed-cushion', () => {
    const g = new THREE.SphereGeometry(0.4, 40, 20);
    g.scale(1, 0.16, 1);
    g.translate(0, 0.07, 0);
    return g;
  });
  return (
    <group>
      <mesh geometry={ring} material={mats.ring} castShadow receiveShadow />
      <mesh geometry={cushion} material={mats.cushion} receiveShadow />
    </group>
  );
}

/* =====================================================================
 * 화분 (도자기 화분 + 흙 + 휘어진 잎)
 * ===================================================================== */
function leafGeometry() {
  return cachedGeo('leaf', () => {
    const s = new THREE.Shape();
    s.moveTo(0, 0);
    s.bezierCurveTo(0.09, 0.08, 0.11, 0.28, 0, 0.42);
    s.bezierCurveTo(-0.11, 0.28, -0.09, 0.08, 0, 0);
    const g = new THREE.ShapeGeometry(s, 16);
    // UV: 잎맥 텍스처를 잎 길이 방향으로
    const pos = g.attributes.position as THREE.BufferAttribute;
    const uv = g.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      uv.setXY(i, x / 0.24 + 0.5, y / 0.42);
      // 가운데가 접히고 끝이 아래로 휘게
      const z = Math.abs(x) * 0.35 - (y / 0.42) ** 2 * 0.08;
      pos.setZ(i, z);
    }
    g.computeVertexNormals();
    return g;
  });
}

export function PottedPlant({ potColor = '#F3EEE6' }: { potColor?: string }) {
  const mats = useMemo(
    () => ({
      pot: new THREE.MeshPhysicalMaterial({ map: speckleTexture(potColor, `pot-${potColor}`), roughness: 0.55, clearcoat: 0.3 }),
      soil: new THREE.MeshStandardMaterial({ color: '#4A3426', roughness: 1 }),
      leaf: new THREE.MeshPhysicalMaterial({
        map: leafTexture(),
        roughness: 0.55,
        side: THREE.DoubleSide,
        sheen: 0.3,
        sheenColor: new THREE.Color('#D9FFD0'),
      }),
      stem: new THREE.MeshStandardMaterial({ color: '#3F7A45', roughness: 0.7 }),
    }),
    [potColor],
  );
  const pot = cachedGeo('pot', () => {
    const p = [
      new THREE.Vector2(0, 0),
      new THREE.Vector2(0.15, 0),
      new THREE.Vector2(0.17, 0.02),
      new THREE.Vector2(0.21, 0.36),
      new THREE.Vector2(0.225, 0.37),
      new THREE.Vector2(0.225, 0.4),
      new THREE.Vector2(0.2, 0.4),
      new THREE.Vector2(0.19, 0.36),
    ];
    return new THREE.LatheGeometry(p, 48);
  });
  const leaves = useMemo(() => {
    const out: { pos: [number, number, number]; rot: [number, number, number]; scale: number; stem: THREE.BufferGeometry }[] = [];
    let seed = 5;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2 + rand() * 0.5;
      const reach = 0.08 + rand() * 0.16;
      const h = 0.5 + rand() * 0.5;
      const tip = new THREE.Vector3(Math.cos(a) * reach, h, Math.sin(a) * reach);
      const stem = new THREE.TubeGeometry(
        new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, 0.36, 0), new THREE.Vector3(Math.cos(a) * reach * 0.3, h * 0.7, Math.sin(a) * reach * 0.3), tip),
        10,
        0.006,
        5,
      );
      out.push({
        pos: [tip.x, tip.y, tip.z],
        // Y: 잎이 바깥(줄기 방향)을 향하게, X: 위로 솟았다가 바깥으로 눕게
        rot: [-(0.75 + rand() * 0.7), -a - Math.PI / 2, (rand() - 0.5) * 0.5],
        scale: 0.75 + rand() * 0.5,
        stem,
      });
    }
    return out;
  }, []);
  return (
    <group>
      <mesh geometry={pot} material={mats.pot} castShadow receiveShadow />
      <mesh position={[0, 0.375, 0]} rotation-x={-Math.PI / 2} material={mats.soil}>
        <circleGeometry args={[0.195, 32]} />
      </mesh>
      {leaves.map((l, i) => (
        <group key={i}>
          <mesh geometry={l.stem} material={mats.stem} />
          <group position={l.pos} rotation={new THREE.Euler(...l.rot, 'YXZ')} scale={l.scale}>
            <mesh geometry={leafGeometry()} material={mats.leaf} castShadow />
          </group>
        </group>
      ))}
    </group>
  );
}

/* =====================================================================
 * 라탄 바구니 + 니트 담요 (입양 첫 만남 장면)
 * ===================================================================== */
export function WickerBasket() {
  const mats = useMemo(() => {
    const w = wickerTextures();
    const k = knitTextures('#F3D9C6', 'blanket', 1.2);
    return {
      wicker: new THREE.MeshStandardMaterial({ map: w.map, bumpMap: w.bump, bumpScale: 3, roughness: 0.85, side: THREE.DoubleSide }),
      rim: new THREE.MeshStandardMaterial({ map: w.map, bumpMap: w.bump, bumpScale: 3, roughness: 0.8 }),
      blanket: new THREE.MeshPhysicalMaterial({
        map: k.map,
        bumpMap: k.bump,
        bumpScale: 2.5,
        roughness: 0.95,
        sheen: 1,
        sheenRoughness: 0.55,
        sheenColor: new THREE.Color('#FFFFFF'),
        side: THREE.DoubleSide,
      }),
    };
  }, []);
  const body = cachedGeo('basket', () => {
    const p: THREE.Vector2[] = [];
    for (let i = 0; i <= 12; i++) {
      const t = i / 12;
      p.push(new THREE.Vector2(0.62 + Math.sin(t * Math.PI * 0.5) * 0.14, t * 0.36));
    }
    p.unshift(new THREE.Vector2(0, 0));
    return new THREE.LatheGeometry(p, 64);
  });
  const rim = cachedGeo('basket-rim', () => {
    const g = new THREE.TorusGeometry(0.76, 0.035, 12, 72);
    g.rotateX(Math.PI / 2);
    g.translate(0, 0.36, 0);
    return g;
  });
  const blanket = cachedGeo('blanket', () => {
    // 바구니 안에 깔린 담요: 가장자리가 바구니 테두리 밖으로 살짝 접혀 넘어가는 물결
    const g = new THREE.CircleGeometry(0.86, 64, 0, Math.PI * 2);
    g.rotateX(-Math.PI / 2);
    const pos = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const r = Math.hypot(x, z);
      const a = Math.atan2(z, x);
      // 바닥(r<0.62) → 안쪽 벽을 타고 올라가(0.62~0.77) → 테두리를 넘어 바깥으로 살짝 늘어짐(>0.77)
      let y: number;
      if (r < 0.62) y = 0.1 + Math.sin(a * 3 + r * 4) * 0.015;
      else if (r < 0.77) y = 0.1 + ((r - 0.62) / 0.15) * 0.29;
      else y = 0.39 + 0.012 - (r - 0.77) * 2.4;
      // 천이 접힌 주름
      y += Math.sin(a * 7) * 0.012 * (r / 0.86);
      const push = r > 0.77 ? 1 + (r - 0.77) * 0.15 : 1;
      pos.setX(i, x * push);
      pos.setZ(i, z * push);
      pos.setY(i, y);
    }
    g.computeVertexNormals();
    return g;
  });
  return (
    <group>
      <mesh geometry={body} material={mats.wicker} castShadow receiveShadow />
      <mesh geometry={rim} material={mats.rim} castShadow />
      <mesh geometry={blanket} material={mats.blanket} receiveShadow />
    </group>
  );
}
