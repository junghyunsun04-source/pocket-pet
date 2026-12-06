import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { ContactShadows } from '@react-three/drei';
import * as THREE from 'three';
import { Check, Hand, Heart, PawPrint, Sparkles } from 'lucide-react';
import type { PetAnimDriver, PetProfile, PetSpecies } from '../types/pet';
import { PET_NAME_MAX_LENGTH, createAnimDriver } from '../types/pet';
import { createPetProfile } from '../lib/storage';
import { josa } from '../lib/josa';
import { sound } from '../utils/sound';
import { PetModel } from './PetModel';
import { PetEnvironment } from './PetEnvironment';
import { WickerBasket } from './props/HQProps';
import { FUR_LAYER } from '../lib/sculpt/furMaterial';

/**
 * 입양 이야기 (첫 실행)
 *
 *  1. 프롤로그   — 보호소에서 누군가 기다리고 있었다는 짧은 이야기 (한 줄씩 떠오름)
 *  2. 첫 만남    — 라탄 바구니 속 아이에게 "손 내밀기" (꾹 누르고 있으면 조금씩 다가와 냄새를 맡음)
 *  3. 이름 짓기  — 이름을 부르면 고개를 들고 꼬리를 흔듦
 *  4. 입양 서약  — 약속 4가지에 체크하고 발도장 꾹
 *  5. 환영       — "오늘부터 가족이에요" → 집으로 데려가기
 */

interface OnboardingProps {
  onComplete: (profile: PetProfile) => void;
  /** (호환용) 뒤에 카메라 영상이 깔려 있는지 */
  overCamera: boolean;
  initialSpecies?: PetSpecies;
}

type Step = 'prologue' | 'meet' | 'name' | 'promise' | 'welcome';

const BREED: Record<PetSpecies, string> = { dog: '시바견', cat: '치즈냥' };
const NAME_IDEAS: Record<PetSpecies, string[]> = {
  dog: ['콩이', '보리', '두부', '호두', '밤톨이', '초코'],
  cat: ['치즈', '모찌', '나비', '망고', '레오', '구름이'],
};
const PROMISES = [
  '배고프지 않게, 매일 밥을 챙겨 줄게요',
  '자주 쓰다듬고, 많이 놀아 줄게요',
  '졸린 날엔 푹 잘 수 있게 지켜 줄게요',
  '어떤 날에도, 끝까지 곁에 있을게요',
];

/* =====================================================================
 * 3D: 라탄 바구니 속 아이
 * ===================================================================== */
interface SceneControl {
  /** 손 내밀기 진행도 0~1 */
  bond: number;
  /** 마음을 연 상태 (첫 만남 성공 이후) */
  opened: boolean;
  /** 이름을 불렀을 때 등 잠깐 신나는 연출 남은 시간 */
  cheer: number;
  /** 발도장 찍을 때 엎드려 인사(플레이 바우) */
  bow: number;
  /** 종류 바뀜 '뿅' 연출 */
  pop: number;
}

function BasketPet({ species, ctrl }: { species: PetSpecies; ctrl: React.MutableRefObject<SceneControl> }) {
  const driver = useRef<PetAnimDriver>(createAnimDriver());
  const group = useRef<THREE.Group>(null);
  const t = useRef(0);

  useFrame((state, delta) => {
    const dt = Math.max(0, Math.min(delta, 0.1));
    t.current += dt;
    const c = ctrl.current;
    const d = driver.current;
    c.cheer = Math.max(0, c.cheer - dt);
    c.pop = THREE.MathUtils.damp(c.pop, 0, 5, dt);

    const shy = c.opened ? 0 : 1 - c.bond;
    // 처음엔 바구니 속에 엎드려 살짝 딴 곳을 보다가, 손을 내밀수록 일어나 이쪽을 봄
    d.lie = c.opened ? 0 : THREE.MathUtils.clamp(shy * 1.2 - 0.1, 0, 1);
    d.lookYaw = shy * (0.55 + Math.sin(t.current * 0.4) * 0.15);
    d.lookPitch = c.opened ? -0.18 + Math.sin(t.current * 1.3) * 0.03 : -0.22 * c.bond + shy * 0.15;
    d.happy = c.opened ? (c.cheer > 0 ? 1 : 0.55) : c.bond * 0.6;
    d.excited = c.opened ? (c.cheer > 0 ? 1 : 0.45) : c.bond * 0.7;
    d.bow = c.bow > 0 ? 1 : 0;
    c.bow = Math.max(0, c.bow - dt);
    d.run = 0;
    d.gait = 10;

    const g = group.current;
    if (g) {
      const p = c.pop;
      g.scale.set(1 - p * 0.3, 1 - p * 0.42, 1 - p * 0.3);
      // 신날 때 콩콩 뛰기
      const hop = c.cheer > 0 ? Math.abs(Math.sin(state.clock.elapsedTime * 9)) * 0.06 : 0;
      g.position.y = 0.11 + hop;
    }
  });

  return (
    <group>
      <group scale={1.0}>
        <WickerBasket />
      </group>
      <group ref={group} position={[0, 0.11, 0.02]} scale={species === 'dog' ? 0.62 : 0.72}>
        <PetModel species={species} driver={driver} />
      </group>
    </group>
  );
}

function AdoptionScene({ species, ctrl }: { species: PetSpecies; ctrl: React.MutableRefObject<SceneControl> }) {
  return (
    <Canvas
      shadows="variance"
      gl={{ alpha: true, antialias: true, toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1.1 }}
      dpr={[1, 2]}
      camera={{ position: [0, 1.75, 3.9], fov: 30, near: 0.05, far: 30 }}
      onCreated={({ gl, camera }) => {
        gl.setClearColor(0x000000, 0);
        camera.lookAt(0, 0.62, 0);
        camera.layers.enable(FUR_LAYER);
      }}
    >
      <hemisphereLight args={['#FFF3E6', '#E9CDBB', 0.75]} />
      <directionalLight
        position={[1.6, 3.2, 2.2]}
        intensity={1.7}
        color="#FFE6C9"
        castShadow
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
        shadow-camera-left={-1.5}
        shadow-camera-right={1.5}
        shadow-camera-top={1.5}
        shadow-camera-bottom={-1.5}
        shadow-radius={8}
        shadow-blurSamples={16}
        shadow-bias={-0.0004}
      />
      <directionalLight position={[-2.2, 1.6, -1.8]} intensity={0.7} color="#CFE0FF" />
      <PetEnvironment />
      <BasketPet species={species} ctrl={ctrl} />
      <ContactShadows position={[0, 0, 0]} opacity={0.42} scale={3} blur={2.6} far={1.2} color="#4A2E22" />
    </Canvas>
  );
}

/* =====================================================================
 * 꾹 누르는 버튼 (손 내밀기 / 발도장)
 * ===================================================================== */
function HoldButton({
  label,
  hint,
  duration,
  onProgress,
  onDone,
  icon,
  disabled,
}: {
  label: string;
  hint: string;
  duration: number;
  onProgress?: (p: number) => void;
  onDone: () => void;
  icon: React.ReactNode;
  disabled?: boolean;
}) {
  const [progress, setProgress] = useState(0);
  const holding = useRef(false);
  const prog = useRef(0);
  const raf = useRef(0);
  const last = useRef(0);
  const done = useRef(false);

  const tick = useCallback(
    (now: number) => {
      // 실제 흐른 시간 기준 (프레임이 느려도 누른 시간만큼 차오름)
      const dt = Math.min(0.5, (now - last.current) / 1000);
      last.current = now;
      if (holding.current) prog.current = Math.min(1, prog.current + dt / duration);
      else prog.current = Math.max(0, prog.current - dt / (duration * 0.6));
      setProgress(prog.current);
      onProgress?.(prog.current);
      if (prog.current >= 1 && !done.current) {
        done.current = true;
        holding.current = false;
        onDone();
        return;
      }
      if (holding.current || prog.current > 0) raf.current = requestAnimationFrame(tick);
    },
    [duration, onDone, onProgress],
  );

  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  const start = () => {
    if (disabled || done.current) return;
    holding.current = true;
    last.current = performance.now();
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(tick);
    navigator.vibrate?.(8);
  };
  const stop = () => {
    holding.current = false;
  };

  const R = 30;
  const C = 2 * Math.PI * R;
  return (
    <div className="flex flex-col items-center gap-2">
      <button
        type="button"
        disabled={disabled}
        onPointerDown={start}
        onPointerUp={stop}
        onPointerLeave={stop}
        onPointerCancel={stop}
        onContextMenu={(e) => e.preventDefault()}
        className="relative flex h-[76px] w-[76px] touch-none select-none items-center justify-center rounded-full bg-white/90 shadow-glow ring-1 ring-pet-coral/20 transition active:scale-95 disabled:opacity-40"
        style={{ touchAction: 'none', WebkitUserSelect: 'none' }}
        aria-label={label}
      >
        <svg className="absolute inset-0 -rotate-90" viewBox="0 0 76 76">
          <circle cx="38" cy="38" r={R} fill="none" stroke="#FFD9D1" strokeWidth="5" />
          <circle
            cx="38"
            cy="38"
            r={R}
            fill="none"
            stroke="url(#holdGrad)"
            strokeWidth="5"
            strokeLinecap="round"
            strokeDasharray={C}
            strokeDashoffset={C * (1 - progress)}
          />
          <defs>
            <linearGradient id="holdGrad" x1="0" x2="1">
              <stop offset="0" stopColor="#FF8E7A" />
              <stop offset="1" stopColor="#FF7AA2" />
            </linearGradient>
          </defs>
        </svg>
        <span className="relative text-pet-coral" style={{ transform: `scale(${1 + progress * 0.15})` }}>
          {icon}
        </span>
      </button>
      <p className="text-[12px] font-semibold text-pet-ink/55">{hint}</p>
    </div>
  );
}

/* =====================================================================
 * 떠오르는 하트 (성공 연출)
 * ===================================================================== */
function HeartBurst({ burstKey }: { burstKey: number }) {
  const hearts = useMemo(
    () =>
      Array.from({ length: 14 }, (_, i) => ({
        x: (Math.random() - 0.5) * 220,
        delay: Math.random() * 0.35,
        size: 14 + Math.random() * 16,
        dur: 1.3 + Math.random() * 0.8,
        hue: i % 3,
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [burstKey],
  );
  if (!burstKey) return null;
  return (
    <div key={burstKey} className="pointer-events-none absolute inset-x-0 bottom-[38%] z-10 flex justify-center">
      {hearts.map((h, i) => (
        <Heart
          key={i}
          className="absolute"
          fill="currentColor"
          style={{
            color: ['#FF7A8F', '#FF9DB5', '#FFB38A'][h.hue],
            width: h.size,
            height: h.size,
            left: `calc(50% + ${h.x}px)`,
            animation: `adopt-heart ${h.dur}s ease-out ${h.delay}s both`,
          }}
        />
      ))}
    </div>
  );
}

/* =====================================================================
 * 온보딩
 * ===================================================================== */
export function Onboarding({ onComplete, initialSpecies = 'dog' }: OnboardingProps) {
  const [step, setStep] = useState<Step>('prologue');
  const [species, setSpecies] = useState<PetSpecies>(initialSpecies);
  const [bonded, setBonded] = useState(false);
  const [bondMsg, setBondMsg] = useState('');
  const [name, setName] = useState('');
  const [named, setNamed] = useState(false);
  const [checks, setChecks] = useState<boolean[]>(PROMISES.map(() => false));
  const [stamped, setStamped] = useState(false);
  const [burst, setBurst] = useState(0);
  const [prologueReady, setPrologueReady] = useState(false);
  const profileRef = useRef<PetProfile | null>(null);
  const ctrl = useRef<SceneControl>({ bond: 0, opened: false, cheer: 0, bow: 0, pop: 0 });
  const lastSniff = useRef(0);

  const trimmed = name.trim();
  const canName = trimmed.length > 0 && trimmed.length <= PET_NAME_MAX_LENGTH;
  const allChecked = checks.every(Boolean);
  const today = useMemo(() => {
    const d = new Date();
    return `${d.getFullYear()}. ${String(d.getMonth() + 1).padStart(2, '0')}. ${String(d.getDate()).padStart(2, '0')}`;
  }, []);
  const adoptNo = useMemo(() => {
    const d = new Date();
    return `No. ${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(
      Math.floor(1000 + Math.random() * 9000),
    )}`;
  }, []);

  // 프롤로그 문장이 다 떠오르면 버튼 표시
  useEffect(() => {
    if (step !== 'prologue') return undefined;
    const id = window.setTimeout(() => setPrologueReady(true), 3600);
    return () => window.clearTimeout(id);
  }, [step]);

  const goMeet = () => {
    sound.unlock();
    sound.whoosh();
    setStep('meet');
  };

  const changeSpecies = (next: PetSpecies) => {
    if (next === species || bonded) return;
    sound.tap();
    ctrl.current.pop = 1;
    ctrl.current.bond = 0;
    setSpecies(next);
  };

  const onBondProgress = useCallback(
    (p: number) => {
      ctrl.current.bond = p;
      const now = performance.now();
      if (p > 0.05 && p < 1 && now - lastSniff.current > 520) {
        lastSniff.current = now;
        sound.sniff();
      }
      if (!bonded) {
        setBondMsg(
          p <= 0.02
            ? ''
            : p < 0.35
              ? '천천히… 아직 조금 낯설어해요'
              : p < 0.75
                ? species === 'dog'
                  ? '코를 킁킁, 냄새를 맡아 봐요'
                  : '살금살금, 손끝 냄새를 맡아 봐요'
                : '조금만 더…',
        );
      }
    },
    [bonded, species],
  );

  const onBonded = useCallback(() => {
    ctrl.current.opened = true;
    ctrl.current.cheer = 2.2;
    setBonded(true);
    setBurst((v) => v + 1);
    sound.voice(species, 'happy');
    window.setTimeout(() => sound.heartPop(), 150);
    navigator.vibrate?.([20, 40, 20]);
    setBondMsg(
      species === 'dog'
        ? '꼬리가 살랑살랑… 당신 냄새가 마음에 들었나 봐요!'
        : '골골골… 당신 손에 살며시 머리를 기댔어요!',
    );
  }, [species]);

  const submitName = (e?: FormEvent) => {
    e?.preventDefault();
    if (!canName) return;
    (document.activeElement as HTMLElement | null)?.blur?.();
    setNamed(true);
    ctrl.current.cheer = 2.4;
    setBurst((v) => v + 1);
    sound.voice(species, 'call');
    window.setTimeout(() => setStep('promise'), 2300);
  };

  const toggleCheck = (i: number) => {
    setChecks((prev) => {
      const next = [...prev];
      next[i] = !next[i];
      if (next[i]) {
        sound.boop();
        navigator.vibrate?.(10);
      } else sound.tap();
      return next;
    });
  };

  const onStamp = useCallback(() => {
    setStamped(true);
    ctrl.current.bow = 1.4;
    ctrl.current.cheer = 1.6;
    sound.boop();
    window.setTimeout(() => sound.sparkle(), 160);
    navigator.vibrate?.(30);
    window.setTimeout(() => {
      setBurst((v) => v + 1);
      sound.voice(species, 'happy');
      setStep('welcome');
    }, 1500);
  }, [species]);

  const finish = () => {
    if (!profileRef.current) profileRef.current = createPetProfile(species, trimmed);
    sound.whoosh();
    onComplete(profileRef.current);
  };

  const nameWithIs = canName ? josa(trimmed, '은/는') : '';

  /* ---------- 프롤로그 ---------- */
  if (step === 'prologue') {
    const lines = ['어느 따뜻한 오후,', '작은 보호소 한쪽에서', '누군가 조용히', '당신을 기다리고 있었어요.'];
    return (
      <div
        className="absolute inset-0 z-30 flex flex-col items-center justify-center overflow-hidden bg-[radial-gradient(120%_80%_at_50%_30%,#5A3A2E_0%,#2E1D18_60%,#1E1310_100%)] px-8 text-center"
        onClick={() => setPrologueReady(true)}
      >
        <AdoptionStyles />
        {/* 창으로 드는 햇살 */}
        <div className="pointer-events-none absolute -top-24 left-1/2 h-[70%] w-[140%] -translate-x-1/2 rotate-[8deg] bg-[linear-gradient(180deg,rgba(255,214,160,0.22),transparent)] blur-2xl" />
        {Array.from({ length: 18 }, (_, i) => (
          <span
            key={i}
            className="pointer-events-none absolute rounded-full bg-[#FFE2B8]"
            style={{
              width: 2 + (i % 3),
              height: 2 + (i % 3),
              left: `${(i * 53) % 100}%`,
              top: `${(i * 37) % 100}%`,
              opacity: 0.35,
              animation: `adopt-dust ${6 + (i % 5)}s ease-in-out ${i * 0.3}s infinite`,
            }}
          />
        ))}
        <div className="relative space-y-2">
          {lines.map((l, i) => (
            <p
              key={l}
              className="text-[22px] font-bold leading-snug text-[#FFEBD6]"
              style={{ animation: `adopt-line 1.1s ease-out ${prologueReady ? 0 : 0.25 + i * 0.75}s both` }}
            >
              {l}
            </p>
          ))}
        </div>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            goMeet();
          }}
          className={`relative mt-12 flex h-14 items-center gap-2 rounded-full bg-[#FFE7D2] px-8 text-[16px] font-bold text-[#5A3A2E] shadow-[0_10px_40px_rgba(255,190,140,0.35)] transition active:scale-95 ${
            prologueReady ? 'opacity-100' : 'pointer-events-none opacity-0'
          }`}
          style={{ transition: 'opacity 0.8s ease' }}
        >
          <PawPrint className="h-5 w-5" />
          만나러 가기
        </button>
        <p className={`relative mt-4 text-[12px] text-[#FFE7D2]/50 transition-opacity ${prologueReady ? 'opacity-100' : 'opacity-0'}`}>
          소리를 켜면 더 생생해요
        </p>
      </div>
    );
  }

  /* ---------- 환영 ---------- */
  if (step === 'welcome') {
    return (
      <div className="absolute inset-0 z-30 flex flex-col items-center justify-center overflow-hidden bg-gradient-to-b from-[#FFF4EA] via-[#FFE9E4] to-[#F6E6FF] px-8 text-center">
        <AdoptionStyles />
        <HeartBurst burstKey={burst} />
        <div className="relative" style={{ animation: 'adopt-line 0.9s ease-out both' }}>
          <Sparkles className="mx-auto h-8 w-8 text-pet-coral" />
          <p className="mt-4 text-[15px] font-semibold text-pet-ink/55">{today}</p>
          <h2 className="mt-2 text-[28px] font-extrabold leading-tight text-pet-ink">
            오늘부터 {nameWithIs}
            <br />
            당신의 가족이에요
          </h2>
          <p className="mt-4 text-[15px] leading-relaxed text-pet-ink/60">
            {josa(trimmed, '이/가')} 새 집을 기다리고 있어요.
            <br />
            함께 가 볼까요?
          </p>
        </div>
        <button
          type="button"
          onClick={finish}
          className="relative mt-10 flex h-14 w-full max-w-xs items-center justify-center gap-2 rounded-[20px] bg-gradient-to-r from-pet-coral to-[#FF7AA2] text-[17px] font-bold text-white shadow-glow transition active:scale-[0.97]"
          style={{ animation: 'adopt-line 0.9s ease-out 0.5s both' }}
        >
          <Heart className="h-5 w-5" fill="currentColor" />
          우리 집으로 데려가기
        </button>
      </div>
    );
  }

  /* ---------- 첫 만남 · 이름 · 서약 (3D 장면 공유) ---------- */
  return (
    <div className="absolute inset-0 z-30 flex flex-col overflow-hidden bg-gradient-to-b from-[#FFF3E8] via-[#FCE9E1] to-[#F3E3F6]">
      <AdoptionStyles />
      <HeartBurst burstKey={burst} />

      {/* 위: 바구니 속 아이 */}
      <div className="relative min-h-0 flex-1">
        <div className="pointer-events-none absolute inset-x-0 top-0 z-10 px-6 pt-[max(20px,env(safe-area-inset-top))] text-center">
          <p className="text-[11px] font-bold uppercase tracking-[0.28em] text-pet-coral/80">
            {step === 'meet' ? 'First Meeting' : step === 'name' ? 'Your Name' : 'Promise'}
          </p>
          <h2 key={step} className="mt-1.5 animate-fade-up text-[22px] font-extrabold leading-snug text-pet-ink">
            {step === 'meet' && (bonded ? '마음을 열어 줬어요' : '바구니 속 작은 친구가\n당신을 바라봐요').split('\n').map((l) => <span key={l} className="block">{l}</span>)}
            {step === 'name' && (named ? `“${trimmed}!”` : '이 아이를 뭐라고 불러 줄까요?')}
            {step === 'promise' && '입양 서약서'}
          </h2>
        </div>
        <div className="absolute inset-0">
          <AdoptionScene species={species} ctrl={ctrl} />
        </div>
        {bondMsg && step === 'meet' && (
          <div className="pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center px-6">
            <p key={bondMsg} className="animate-fade-up rounded-full bg-white/80 px-4 py-2 text-center text-[13px] font-semibold text-pet-ink/75 shadow-sm backdrop-blur">
              {bondMsg}
            </p>
          </div>
        )}
        {named && step === 'name' && (
          <div className="pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center px-6">
            <p className="animate-fade-up rounded-full bg-white/80 px-4 py-2 text-center text-[13px] font-semibold text-pet-ink/75 shadow-sm backdrop-blur">
              {species === 'dog' ? '이름을 부르자 귀를 쫑긋, 꼬리를 흔들어요!' : '이름을 부르자 “냐앙” 하고 대답해요!'}
            </p>
          </div>
        )}
      </div>

      {/* 아래: 단계별 카드 */}
      <div className="relative z-10 mx-auto w-full max-w-md px-5 pb-[max(18px,env(safe-area-inset-bottom))]">
        {step === 'meet' && (
          <div key="meet" className="animate-fade-up rounded-[28px] bg-white/75 p-5 shadow-soft ring-1 ring-white/80 backdrop-blur-xl">
            {!bonded && (
              <div className="mb-4 grid grid-cols-2 gap-2 rounded-2xl bg-pet-ink/[0.04] p-1" role="radiogroup" aria-label="펫 종류">
                {(['dog', 'cat'] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    role="radio"
                    aria-checked={species === v}
                    onClick={() => changeSpecies(v)}
                    className={`rounded-xl py-2 text-[14px] font-bold transition ${
                      species === v ? 'bg-white text-pet-ink shadow-sm' : 'text-pet-ink/45'
                    }`}
                  >
                    {v === 'dog' ? '🐕 꼬리 살랑 시바' : '🐈 도도한 치즈냥'}
                  </button>
                ))}
              </div>
            )}
            {!bonded ? (
              <div className="flex items-center gap-4">
                <HoldButton
                  label="손 내밀기"
                  hint="꾹 누르고 있기"
                  duration={2.2}
                  onProgress={onBondProgress}
                  onDone={onBonded}
                  icon={<Hand className="h-8 w-8" strokeWidth={2.2} />}
                />
                <p className="flex-1 text-[14px] leading-relaxed text-pet-ink/70">
                  아직 조금 낯을 가려요.
                  <br />
                  <b className="text-pet-ink">손을 살며시 내밀고</b>
                  <br />
                  천천히 기다려 주세요.
                </p>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  sound.tap();
                  setStep('name');
                }}
                className="flex h-14 w-full items-center justify-center gap-2 rounded-[20px] bg-gradient-to-r from-pet-coral to-[#FF7AA2] text-[17px] font-bold text-white shadow-glow transition active:scale-[0.97]"
              >
                <Heart className="h-5 w-5" fill="currentColor" />이 아이와 가족이 될래요
              </button>
            )}
          </div>
        )}

        {step === 'name' && (
          <form key="name" onSubmit={submitName} className="animate-fade-up rounded-[28px] bg-white/75 p-5 shadow-soft ring-1 ring-white/80 backdrop-blur-xl">
            <p className="mb-3 text-[13px] leading-relaxed text-pet-ink/60">
              매일 불러 줄 이름이에요. 이름을 부르면 이 아이가 알아들어요.
            </p>
            <div className="relative">
              <input
                value={name}
                onChange={(e) => {
                  setName(e.target.value.slice(0, PET_NAME_MAX_LENGTH));
                  ctrl.current.cheer = Math.max(ctrl.current.cheer, 0.25);
                }}
                placeholder={NAME_IDEAS[species][0]}
                maxLength={PET_NAME_MAX_LENGTH}
                enterKeyHint="done"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                disabled={named}
                className="h-14 w-full select-text rounded-[20px] border-0 bg-white px-5 pr-16 text-base font-semibold text-pet-ink shadow-sm outline-none ring-1 ring-pet-ink/10 placeholder:font-medium placeholder:text-pet-ink/30 focus:ring-2 focus:ring-pet-coral"
              />
              <span className="pointer-events-none absolute right-5 top-1/2 -translate-y-1/2 text-xs font-medium text-pet-ink/35">
                {trimmed.length}/{PET_NAME_MAX_LENGTH}
              </span>
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {NAME_IDEAS[species].map((n) => (
                <button
                  key={n}
                  type="button"
                  disabled={named}
                  onClick={() => {
                    sound.tap();
                    setName(n);
                  }}
                  className="rounded-full bg-pet-peach/50 px-3 py-1.5 text-[13px] font-semibold text-pet-ink/70 transition active:scale-95"
                >
                  {n}
                </button>
              ))}
            </div>
            <button
              type="submit"
              disabled={!canName || named}
              className="mt-4 flex h-14 w-full items-center justify-center gap-2 rounded-[20px] bg-gradient-to-r from-pet-coral to-[#FF7AA2] text-[17px] font-bold text-white shadow-glow transition active:scale-[0.97] disabled:from-pet-ink/20 disabled:to-pet-ink/20 disabled:shadow-none"
            >
              {canName ? `“${trimmed}” 하고 불러 보기` : '이름을 지어 주세요'}
            </button>
          </form>
        )}

        {step === 'promise' && (
          <div key="promise" className="animate-fade-up overflow-hidden rounded-[28px] bg-[#FFFCF7] shadow-soft ring-1 ring-[#EAD9C8]">
            <div className="relative border-b border-dashed border-[#E6D3C0] px-5 pb-3 pt-4">
              <div className="flex items-baseline justify-between">
                <p className="text-[15px] font-extrabold text-[#5A3A2E]">
                  {trimmed} <span className="text-[12px] font-semibold text-[#5A3A2E]/50">· {BREED[species]}</span>
                </p>
                <p className="text-[11px] font-semibold text-[#5A3A2E]/45">{adoptNo}</p>
              </div>
              <p className="mt-0.5 text-[12px] text-[#5A3A2E]/55">입양일 {today} · 보호자: 나</p>
              {/* 발도장 */}
              {stamped && (
                <div
                  className="pointer-events-none absolute right-4 top-2 flex h-16 w-16 rotate-[-14deg] items-center justify-center rounded-full border-[3px] border-[#E25A5A]/80 text-[#E25A5A]/85"
                  style={{ animation: 'adopt-stamp 0.45s cubic-bezier(.2,1.6,.4,1) both' }}
                >
                  <PawPrint className="h-8 w-8" fill="currentColor" />
                </div>
              )}
            </div>
            <ul className="space-y-1.5 px-4 py-3">
              {PROMISES.map((p, i) => (
                <li key={p}>
                  <button
                    type="button"
                    onClick={() => toggleCheck(i)}
                    disabled={stamped}
                    className={`flex w-full items-center gap-3 rounded-2xl px-2.5 py-2 text-left text-[14px] font-semibold transition active:scale-[0.98] ${
                      checks[i] ? 'bg-[#FFEDE6] text-[#5A3A2E]' : 'text-[#5A3A2E]/60'
                    }`}
                  >
                    <span
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 transition ${
                        checks[i] ? 'border-pet-coral bg-pet-coral text-white' : 'border-[#D9C3B0]'
                      }`}
                    >
                      {checks[i] && <Check className="h-3.5 w-3.5" strokeWidth={3.5} />}
                    </span>
                    {p}
                  </button>
                </li>
              ))}
            </ul>
            <div className="flex items-center gap-4 border-t border-[#F0E3D6] px-5 pb-4 pt-3">
              <HoldButton
                label="발도장 찍기"
                hint={allChecked ? '꾹 눌러 발도장' : '약속을 모두 체크해요'}
                duration={1.1}
                disabled={!allChecked || stamped}
                onDone={onStamp}
                icon={<PawPrint className="h-8 w-8" />}
              />
              <p className="flex-1 text-[13px] leading-relaxed text-[#5A3A2E]/65">
                {stamped
                  ? `${josa(trimmed, '이/가')} 앞발을 쭉 뻗어 인사해요. 이제 정말 가족이에요!`
                  : `${trimmed}의 보호자가 되며 이 약속들을 지킬게요.`}
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** 입양 화면 전용 애니메이션 */
function AdoptionStyles() {
  return (
    <style>{`
      @keyframes adopt-line { 0% { opacity: 0; transform: translateY(14px); filter: blur(6px); } 100% { opacity: 1; transform: none; filter: none; } }
      @keyframes adopt-dust { 0%,100% { transform: translate(0,0); opacity: .15; } 50% { transform: translate(12px,-18px); opacity: .55; } }
      @keyframes adopt-heart { 0% { opacity: 0; transform: translateY(0) scale(.4); } 15% { opacity: 1; } 100% { opacity: 0; transform: translateY(-260px) scale(1.1) rotate(12deg); } }
      @keyframes adopt-stamp { 0% { opacity: 0; transform: rotate(-14deg) scale(2.2); } 100% { opacity: 1; transform: rotate(-14deg) scale(1); } }
    `}</style>
  );
}
