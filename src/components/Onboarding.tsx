import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { ContactShadows } from '@react-three/drei';
import * as THREE from 'three';
import { Cat, Dog, Heart, RotateCw } from 'lucide-react';
import type { PetProfile, PetSpecies } from '../types/pet';
import { PET_NAME_MAX_LENGTH, SPECIES_LABEL, SPECIES_NAME_PLACEHOLDER } from '../types/pet';
import { createPetProfile } from '../lib/storage';
import { PetModel } from './PetModel';
import { PetEnvironment } from './PetEnvironment';
import { FUR_LAYER } from '../lib/sculpt/furMaterial';

interface OnboardingProps {
  onComplete: (profile: PetProfile) => void;
  /** 뒤에 카메라 영상이 깔려 있으면 반투명 유리 카드로 표시 */
  overCamera: boolean;
  initialSpecies?: PetSpecies;
}

/* =====================================================================
 * 3D 미리보기: 천천히 회전하는 턴테이블 + 손가락으로 돌려 보기
 * ===================================================================== */
function Turntable({ species, spinRef }: { species: PetSpecies; spinRef: React.MutableRefObject<{ velocity: number; dragging: boolean }> }) {
  const groupRef = useRef<THREE.Group>(null);
  const pop = useRef(1);

  // 종류가 바뀌면 '뿅' 하고 튀어나오는 연출
  useEffect(() => {
    pop.current = 1;
  }, [species]);

  useFrame((state, delta) => {
    const g = groupRef.current;
    if (!g) return;
    const dt = Math.max(0, Math.min(delta, 0.1));
    const spin = spinRef.current;

    if (!spin.dragging) {
      // 손을 떼면 관성 → 기본 자동 회전 속도로 복귀
      spin.velocity = THREE.MathUtils.damp(spin.velocity, 0.55, 2.2, dt);
    }
    g.rotation.y += spin.velocity * dt;

    pop.current = THREE.MathUtils.damp(pop.current, 0, 5, dt);
    const p = pop.current;
    const squash = 1 - p * 0.35 + Math.sin(state.clock.elapsedTime * 18) * p * 0.06;
    g.scale.set(squash, 1 - p * 0.45 + p * 0.1, squash);
    g.position.y = Math.sin(Math.min(1, (1 - p) * 1.2) * Math.PI) * 0.05 * (p > 0.02 ? 1 : 0);
  });

  return (
    <group ref={groupRef} rotation={[0, -0.5, 0]}>
      <PetModel species={species} />
    </group>
  );
}

function PetPreview({ species }: { species: PetSpecies }) {
  const spinRef = useRef({ velocity: 0.55, dragging: false });
  const lastX = useRef(0);
  const lastT = useRef(0);

  return (
    <div
      className="relative h-full w-full touch-none"
      style={{ touchAction: 'none' }}
      onPointerDown={(e) => {
        (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
        spinRef.current.dragging = true;
        lastX.current = e.clientX;
        lastT.current = performance.now();
      }}
      onPointerMove={(e) => {
        if (!spinRef.current.dragging) return;
        const now = performance.now();
        const dx = e.clientX - lastX.current;
        const dt = Math.max(1, now - lastT.current) / 1000;
        spinRef.current.velocity = THREE.MathUtils.clamp((dx * 0.012) / dt, -12, 12);
        lastX.current = e.clientX;
        lastT.current = now;
      }}
      onPointerUp={() => {
        spinRef.current.dragging = false;
      }}
      onPointerCancel={() => {
        spinRef.current.dragging = false;
      }}
    >
      <Canvas
        gl={{
          alpha: true,
          antialias: true,
          preserveDrawingBuffer: true,
          toneMapping: THREE.ACESFilmicToneMapping,
          toneMappingExposure: 1.15,
        }}
        dpr={[1, 2]}
        camera={{ position: [0, 1.15, 4.4], fov: 30, near: 0.05, far: 30 }}
        onCreated={({ gl, camera }) => {
          gl.setClearColor(0x000000, 0);
          camera.lookAt(0, 0.5, 0);
          camera.layers.enable(FUR_LAYER);
        }}
      >
        <hemisphereLight args={['#FFF6EC', '#CDBDEB', 0.7]} />
        <directionalLight position={[2.6, 4.2, 3.2]} intensity={1.55} color="#FFF0DE" />
        <directionalLight position={[-3, 2.6, -2.8]} intensity={0.8} color="#D7E5FF" />
        <directionalLight position={[-2.6, 1.4, 3]} intensity={0.35} color="#FFE1EA" />
        <PetEnvironment />
        <Turntable species={species} spinRef={spinRef} />
        <ContactShadows position={[0, 0, 0]} opacity={0.45} scale={4} blur={2.4} far={2} color="#2B1D22" />
      </Canvas>
      <div className="pointer-events-none absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full bg-white/70 px-3 py-1 text-[11px] font-medium text-pet-ink/60 backdrop-blur">
        <RotateCw className="h-3 w-3" />
        좌우로 밀어서 돌려 보기
      </div>
    </div>
  );
}

/* =====================================================================
 * 온보딩 화면
 * ===================================================================== */
export function Onboarding({ onComplete, overCamera, initialSpecies = 'dog' }: OnboardingProps) {
  const [species, setSpecies] = useState<PetSpecies>(initialSpecies);
  const [name, setName] = useState('');
  const trimmed = name.trim();
  const canSubmit = trimmed.length > 0 && trimmed.length <= PET_NAME_MAX_LENGTH;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    // 키보드 내리기 (iOS에서 레이아웃이 원래대로 돌아오도록)
    (document.activeElement as HTMLElement | null)?.blur?.();
    onComplete(createPetProfile(species, trimmed));
  };

  const options: { value: PetSpecies; icon: typeof Dog; desc: string }[] = [
    { value: 'dog', icon: Dog, desc: '꼬리 살랑 시바' },
    { value: 'cat', icon: Cat, desc: '도도한 치즈냥' },
  ];

  return (
    <div
      className={`absolute inset-0 z-30 flex flex-col ${
        overCamera ? 'bg-white/55 backdrop-blur-xl' : 'bg-gradient-to-b from-[#FFF3F6] via-[#FFF0E8] to-[#F1EBFF]'
      }`}
    >
      <form
        onSubmit={handleSubmit}
        className="mx-auto flex h-full w-full max-w-md flex-col px-6 pb-[max(20px,env(safe-area-inset-bottom))] pt-[max(24px,env(safe-area-inset-top))]"
      >
        <header className="animate-fade-up text-center">
          <p className="text-xs font-bold uppercase tracking-[0.25em] text-pet-coral">New Friend</p>
          <h2 className="mt-1.5 text-[26px] font-extrabold leading-tight text-pet-ink">어떤 친구와 함께할까요?</h2>
        </header>

        {/* 3D 미리보기 */}
        <div className="relative mt-4 min-h-[220px] flex-1 overflow-hidden rounded-[32px] bg-gradient-to-b from-white/90 via-[#FFF1F4] to-[#FDE3EA] shadow-soft ring-1 ring-white/80">
          <div className="pointer-events-none absolute left-1/2 top-[62%] h-10 w-56 -translate-x-1/2 rounded-[100%] bg-white/70 blur-md" />
          <PetPreview species={species} />
        </div>

        {/* 종류 선택 */}
        <div className="mt-4 grid grid-cols-2 gap-3" role="radiogroup" aria-label="펫 종류">
          {options.map(({ value, icon: Icon, desc }) => {
            const active = species === value;
            return (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setSpecies(value)}
                className={`flex items-center gap-3 rounded-[22px] px-4 py-3.5 text-left transition active:scale-[0.97] ${
                  active
                    ? 'bg-gradient-to-br from-pet-coral to-[#FF7AA2] text-white shadow-glow'
                    : 'bg-white/80 text-pet-ink shadow-sm ring-1 ring-pet-ink/5'
                }`}
              >
                <span
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl ${
                    active ? 'bg-white/25' : 'bg-pet-peach/60'
                  }`}
                >
                  <Icon className={`h-5 w-5 ${active ? 'text-white' : 'text-pet-coral'}`} strokeWidth={2.4} />
                </span>
                <span>
                  <span className="block text-[15px] font-bold">{SPECIES_LABEL[value]}</span>
                  <span className={`block text-xs ${active ? 'text-white/80' : 'text-pet-ink/50'}`}>{desc}</span>
                </span>
              </button>
            );
          })}
        </div>

        {/* 이름 입력 (iOS 자동 확대 방지를 위해 16px 이상) */}
        <label className="mt-4 block">
          <span className="mb-1.5 block pl-1 text-sm font-semibold text-pet-ink/70">이름을 지어 주세요</span>
          <div className="relative">
            <input
              value={name}
              onChange={(e) => setName(e.target.value.slice(0, PET_NAME_MAX_LENGTH))}
              placeholder={SPECIES_NAME_PLACEHOLDER[species]}
              maxLength={PET_NAME_MAX_LENGTH}
              enterKeyHint="done"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              className="h-14 w-full select-text rounded-[20px] border-0 bg-white/90 px-5 pr-16 text-base font-semibold text-pet-ink shadow-sm outline-none ring-1 ring-pet-ink/10 placeholder:font-medium placeholder:text-pet-ink/30 focus:ring-2 focus:ring-pet-coral"
            />
            <span className="pointer-events-none absolute right-5 top-1/2 -translate-y-1/2 text-xs font-medium text-pet-ink/35">
              {trimmed.length}/{PET_NAME_MAX_LENGTH}
            </span>
          </div>
        </label>

        <button
          type="submit"
          disabled={!canSubmit}
          className="mt-4 flex h-14 w-full shrink-0 items-center justify-center gap-2 rounded-[20px] bg-gradient-to-r from-pet-coral to-[#FF7AA2] text-[17px] font-bold text-white shadow-glow transition active:scale-[0.97] disabled:from-pet-ink/20 disabled:to-pet-ink/20 disabled:shadow-none"
        >
          <Heart className="h-5 w-5" fill="currentColor" />
          함께 시작하기
        </button>
      </form>
    </div>
  );
}
