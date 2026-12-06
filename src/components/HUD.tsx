import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Aperture,
  Bone,
  Camera,
  CameraOff,
  Cat,
  Dog,
  Drumstick,
  Fish,
  Hand,
  Heart,
  Loader2,
  LocateFixed,
  Moon,
  Move,
  RotateCcw,
  Scan,
  Share2,
  Sun,
  Volleyball,
  Volume2,
  VolumeX,
  X,
  Zap,
  ZoomIn,
} from 'lucide-react';
import type { CameraStatus, PetProfile, PetStats, SceneMode, SleepReason, StatKey } from '../types/pet';
import type { RealARSupport } from '../lib/realAR';
import type { XR8Tracking } from '../lib/xr8';
import { josa } from '../lib/josa';
import { STAT_LABEL } from '../types/pet';

interface HUDProps {
  profile: PetProfile;
  mode: SceneMode;
  cameraStatus: CameraStatus;
  stats: PetStats;
  titles: [string, string];
  mood: string;
  sleepReason: SleepReason;
  busy: boolean;
  muted: boolean;
  showHint: boolean;
  toast: string | null;
  onResetPosition: () => void;
  onToggleCamera: () => void;
  onToggleMute: () => void;
  onChangePet: () => void;
  onFeed: () => void;
  onPlay: () => void;
  onPhotoCard: () => void;
  onShare: () => void;
  onWake: () => void;
  /** 실제 공간 인식 AR 지원 방식 */
  realAR: RealARSupport;
  /** 아이폰 AR Quick Look 모델 준비 중 */
  realARPreparing: boolean;
  /** 실제 공간 AR 진행 중 (WebXR 또는 8th Wall) */
  xrActive: boolean;
  /** 8th Wall 엔진 공간 인식 상태 (WebXR 이면 'normal') */
  arTracking: XR8Tracking;
  /** 8th Wall 엔진 사용 중 (저작권 고지 표시용) */
  usingXR8: boolean;
  xrPlaced: boolean;
  xrSurfaceFound: boolean;
  onRealAR: () => void;
  onXRReplace: () => void;
  onXRExit: () => void;
}

/** 글래스모피즘 공통 스타일 */
const GLASS =
  'border border-white/50 bg-white/30 shadow-[0_8px_32px_-8px_rgba(59,47,53,0.35)] backdrop-blur-xl backdrop-saturate-150';

/* =====================================================================
 * 상단: 스탯 미니 게이지
 * ===================================================================== */
const STAT_STYLE: Record<StatKey, { icon: typeof Heart; color: string; track: string }> = {
  hunger: { icon: Drumstick, color: '#FF9F5A', track: 'from-[#FFC27A] to-[#FF8E5A]' },
  happiness: { icon: Heart, color: '#FF6F9C', track: 'from-[#FFA3C4] to-[#FF6F9C]' },
  energy: { icon: Zap, color: '#5CC8A8', track: 'from-[#9BE7CF] to-[#4FC3A1]' },
};

function MiniGauge({ stat, value }: { stat: StatKey; value: number }) {
  const { icon: Icon, color, track } = STAT_STYLE[stat];
  const v = Math.round(value);
  const low = v < 25;
  return (
    <div className="flex items-center gap-1.5" aria-label={`${STAT_LABEL[stat]} ${v}`}>
      <Icon className={`h-3.5 w-3.5 shrink-0 ${low ? 'animate-pulse' : ''}`} style={{ color }} strokeWidth={2.6} fill={stat === 'happiness' ? color : 'none'} />
      <span className="w-[30px] shrink-0 text-[10px] font-bold text-pet-ink/60">{STAT_LABEL[stat]}</span>
      <div className="h-[7px] flex-1 overflow-hidden rounded-full bg-pet-ink/10">
        <div
          className={`h-full rounded-full bg-gradient-to-r ${low ? 'from-[#FF8A8A] to-[#FF5C6C]' : track} transition-[width] duration-700 ease-out`}
          style={{ width: `${Math.max(3, v)}%` }}
        />
      </div>
      <span className={`w-6 shrink-0 text-right text-[10px] font-extrabold tabular-nums ${low ? 'text-[#FF5C6C]' : 'text-pet-ink/70'}`}>
        {v}
      </span>
    </div>
  );
}

/* =====================================================================
 * 우측 상단 아이콘 버튼
 * ===================================================================== */
function IconButton({
  label,
  onClick,
  active = false,
  disabled = false,
  children,
}: {
  label: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className={`flex h-11 w-11 items-center justify-center rounded-full transition active:scale-90 disabled:opacity-60 ${
        active ? 'border border-white/60 bg-pet-coral/90 text-white shadow-glow backdrop-blur-xl' : `${GLASS} text-pet-ink`
      }`}
    >
      {children}
    </button>
  );
}

/* =====================================================================
 * 하단 플로팅 액션 버튼
 * ===================================================================== */
function ActionButton({
  label,
  onClick,
  gradient,
  dimmed = false,
  children,
}: {
  label: string;
  onClick: () => void;
  gradient: string;
  dimmed?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={`group flex h-[74px] w-[70px] flex-col items-center justify-center gap-1 rounded-[26px] ${GLASS} transition active:scale-90 ${
        dimmed ? 'opacity-55' : ''
      }`}
    >
      <span
        className={`flex h-10 w-10 items-center justify-center rounded-[16px] bg-gradient-to-br ${gradient} text-white shadow-md transition group-active:scale-95`}
      >
        {children}
      </span>
      <span className="text-[11px] font-bold leading-none text-pet-ink/80">{label}</span>
    </button>
  );
}

/* =====================================================================
 * HUD
 * ===================================================================== */
export function HUD({
  profile,
  mode,
  cameraStatus,
  stats,
  titles,
  mood,
  sleepReason,
  busy,
  muted,
  showHint,
  toast,
  onResetPosition,
  onToggleCamera,
  onToggleMute,
  onChangePet,
  onFeed,
  onPlay,
  onPhotoCard,
  onShare,
  onWake,
  realAR,
  realARPreparing,
  xrActive,
  arTracking,
  usingXR8,
  xrPlaced,
  xrSurfaceFound,
  onRealAR,
  onXRReplace,
  onXRExit,
}: HUDProps) {
  // 실제 공간 AR 중 HUD 버튼을 눌러도 "펫 놓기(select)" 가 같이 실행되지 않도록 막음
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return undefined;
    const block = (e: Event) => e.preventDefault();
    el.addEventListener('beforexrselect', block);
    return () => el.removeEventListener('beforexrselect', block);
  }, []);

  // 놓은 직후 8초 동안 "공간 익히기" 안내
  const [showSpaceTip, setShowSpaceTip] = useState(false);
  useEffect(() => {
    if (!(xrActive && xrPlaced)) {
      setShowSpaceTip(false);
      return undefined;
    }
    setShowSpaceTip(true);
    const id = window.setTimeout(() => setShowSpaceTip(false), 8000);
    return () => window.clearTimeout(id);
  }, [xrActive, xrPlaced]);

  const SpeciesIcon = profile.species === 'dog' ? Dog : Cat;
  const TreatIcon = profile.species === 'dog' ? Bone : Fish;
  const cameraOn = mode === 'camera';
  const requesting = cameraStatus === 'requesting';
  const sleeping = sleepReason !== null;

  return (
    <div ref={rootRef} className="pointer-events-none absolute inset-0 z-20">
      {/* ================= 상단 ================= */}
      <div className="flex items-start justify-between gap-3 px-3.5 pt-[max(12px,env(safe-area-inset-top))]">
        {/* 유리 이름표 + 해시태그 + 미니 게이지 */}
        <div className={`pointer-events-auto w-[min(250px,64vw)] rounded-[26px] p-3 ${GLASS}`}>
          <button type="button" onClick={onChangePet} className="flex w-full min-w-0 items-center gap-2.5 text-left transition active:scale-[0.98]">
            <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-[14px] bg-gradient-to-br from-pet-peach to-pet-coral shadow-md">
              <SpeciesIcon className="h-5 w-5 text-white" strokeWidth={2.4} />
              {sleeping && (
                <span className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-[#8F7BFF] shadow">
                  <Moon className="h-3 w-3 text-white" fill="currentColor" />
                </span>
              )}
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline gap-1.5">
                <span className="truncate text-[16px] font-extrabold leading-tight text-pet-ink">{profile.name}</span>
                {/* 입양한 날부터 함께한 날 (입양일 = 1일째) */}
                {profile.createdAt > 1e12 && (
                  <span className="shrink-0 rounded-full bg-pet-coral/12 px-1.5 py-px text-[10px] font-bold text-pet-coral">
                    함께한 지 {Math.max(1, Math.floor((Date.now() - new Date(profile.createdAt).setHours(0, 0, 0, 0)) / 86400000) + 1)}일
                  </span>
                )}
              </span>
              <span className="block truncate text-[11px] font-medium leading-tight text-pet-ink/60">{mood}</span>
            </span>
          </button>

          <div className="mt-2 flex flex-wrap gap-1">
            {titles.map((title) => (
              <span
                key={title}
                className="rounded-full border border-white/60 bg-white/45 px-2 py-[3px] text-[10.5px] font-bold leading-none text-pet-coral"
              >
                {title}
              </span>
            ))}
          </div>

          <div className="mt-2.5 space-y-1.5">
            <MiniGauge stat="hunger" value={stats.hunger} />
            <MiniGauge stat="happiness" value={stats.happiness} />
            <MiniGauge stat="energy" value={stats.energy} />
          </div>
        </div>

        {/* 우측 상단 컨트롤 */}
        <div className="pointer-events-auto flex flex-col items-end gap-2">
          <IconButton label="위치 초기화" onClick={onResetPosition}>
            <RotateCcw className="h-[18px] w-[18px]" strokeWidth={2.5} />
          </IconButton>
          {xrActive ? (
            <IconButton label="실제 공간 AR 끝내기" onClick={onXRExit} active>
              <X className="h-[18px] w-[18px]" strokeWidth={2.8} />
            </IconButton>
          ) : (
            <IconButton label={cameraOn ? '카메라 끄기 (스튜디오 모드)' : '카메라 켜기'} onClick={onToggleCamera} active={cameraOn} disabled={requesting}>
              {requesting ? (
                <Loader2 className="h-[18px] w-[18px] animate-spin" />
              ) : cameraOn ? (
                <Camera className="h-[18px] w-[18px]" strokeWidth={2.5} />
              ) : (
                <CameraOff className="h-[18px] w-[18px]" strokeWidth={2.5} />
              )}
            </IconButton>
          )}
          <IconButton label={muted ? '소리 켜기' : '소리 끄기'} onClick={onToggleMute}>
            {muted ? <VolumeX className="h-[18px] w-[18px]" strokeWidth={2.5} /> : <Volume2 className="h-[18px] w-[18px]" strokeWidth={2.5} />}
          </IconButton>
        </div>
      </div>

      {/* ================= 토스트 ================= */}
      {toast && (
        <div className="absolute inset-x-0 top-[calc(max(12px,env(safe-area-inset-top))+178px)] flex justify-center px-6">
          <div
            key={toast}
            className="animate-fade-up rounded-full border border-white/20 bg-pet-ink/75 px-4 py-2 text-center text-[13px] font-semibold text-white shadow-soft backdrop-blur-xl"
          >
            {toast}
          </div>
        </div>
      )}

      {/* ================= 하단 ================= */}
      <div className="absolute inset-x-0 bottom-0 flex flex-col items-center gap-2.5 px-4 pb-[max(16px,env(safe-area-inset-bottom))]">
        {/* ---------- 실제 공간 AR ---------- */}
        {xrActive && !xrPlaced && (
          <div className={`pointer-events-auto flex animate-fade-up flex-col items-center gap-1 rounded-[22px] px-5 py-3 text-center ${GLASS}`}>
            <span className="flex items-center gap-1.5 text-[13px] font-extrabold text-pet-ink">
              <Scan className={`h-4 w-4 ${xrSurfaceFound ? 'text-pet-coral' : 'animate-pulse text-pet-ink/60'}`} strokeWidth={2.6} />
              {arTracking !== 'normal'
                ? '주변 공간을 인식하는 중…'
                : xrSurfaceFound
                  ? '동그라미가 보이면 화면을 톡!'
                  : '바닥이나 책상을 천천히 비춰 주세요'}
            </span>
            <span className="text-[11px] font-medium text-pet-ink/55">
              {arTracking !== 'normal'
                ? '폰을 들고 천천히 좌우로 한 뼘쯤 움직여 주세요'
                : xrSurfaceFound
                  ? `${josa(profile.name, '이/가')} 그 자리에 나타나요`
                  : '무늬가 있는 바닥·책상일수록 더 잘 찾아요'}
            </span>
          </div>
        )}
        {xrActive && xrPlaced && showSpaceTip && (
          <div className={`pointer-events-none animate-fade-up rounded-[18px] px-4 py-2 text-center ${GLASS}`}>
            <p className="text-[12px] font-extrabold text-pet-ink">폰을 천천히 둘러보면 공간을 더 넓게 익혀요</p>
            <p className="mt-0.5 text-[10.5px] font-medium text-pet-ink/55">
              흰 점 = 다닐 수 있는 곳 · 빨간 점 = 가구·벽·가장자리 (넘어가지 않아요)
            </p>
          </div>
        )}
        {xrActive && xrPlaced && (
          <button
            type="button"
            onClick={onXRReplace}
            className={`pointer-events-auto flex items-center gap-1.5 rounded-full px-4 py-2 text-[12px] font-bold text-pet-ink/80 transition active:scale-95 ${GLASS}`}
          >
            <LocateFixed className="h-4 w-4 text-pet-coral" strokeWidth={2.5} />
            다른 곳에 다시 놓기
          </button>
        )}
        {!xrActive && realAR !== 'none' && (
          <button
            type="button"
            onClick={onRealAR}
            disabled={realARPreparing}
            className="pointer-events-auto flex items-center gap-2 rounded-full border border-white/60 bg-gradient-to-r from-[#7C6CF2]/90 to-[#B48CF5]/90 py-2 pl-2 pr-4 text-[12.5px] font-extrabold text-white shadow-[0_8px_24px_-6px_rgba(124,108,242,0.6)] backdrop-blur-xl transition active:scale-95 disabled:opacity-70"
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-white/25">
              {realARPreparing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Scan className="h-4 w-4" strokeWidth={2.6} />}
            </span>
            {realARPreparing
              ? 'AR 엔진 준비 중…'
              : realAR === 'quicklook'
                ? '실제 공간에 꺼내 놓기 (아이폰 AR)'
                : '실제 바닥·책상에 놓기 (AR)'}
          </button>
        )}
        {usingXR8 && (
          <span className="pointer-events-none text-[9.5px] font-medium text-white/70 drop-shadow">
            AR 엔진: 8th Wall Engine © Niantic Spatial, Inc.
          </span>
        )}

        {/* 수면 중: 깨우기 */}
        {sleeping && (
          <div className={`pointer-events-auto flex animate-fade-up items-center gap-3 rounded-full py-1.5 pl-4 pr-1.5 ${GLASS}`}>
            <Moon className="h-4 w-4 text-[#8F7BFF]" fill="currentColor" />
            <span className="text-[12.5px] font-bold text-pet-ink/80">
              {sleepReason === 'night' ? '밤이라 쿨쿨 자는 중' : '지쳐서 쿨쿨 자는 중'}
            </span>
            <button
              type="button"
              onClick={onWake}
              className="flex items-center gap-1 rounded-full bg-gradient-to-r from-[#FFC94D] to-[#FF9F5A] px-3.5 py-2 text-[12.5px] font-extrabold text-white shadow-md transition active:scale-95"
            >
              <Sun className="h-4 w-4" strokeWidth={2.6} />
              깨우기
            </button>
          </div>
        )}

        {/* 제스처 안내 */}
        {!sleeping && (
          <div
            className={`flex items-center gap-3 rounded-full px-4 py-2 text-[11px] font-bold text-pet-ink/70 transition-all duration-500 ${GLASS} ${
              showHint ? 'translate-y-0 opacity-100' : 'translate-y-3 opacity-0'
            }`}
          >
            <span className="flex items-center gap-1">
              <Hand className="h-3.5 w-3.5 text-pet-coral" /> 문지르면 쓰다듬기
            </span>
            <span className="flex items-center gap-1">
              <Move className="h-3.5 w-3.5 text-pet-coral" /> 꾹 눌러 옮기기
            </span>
            <span className="flex items-center gap-1">
              <ZoomIn className="h-3.5 w-3.5 text-pet-coral" /> 두 손가락
            </span>
          </div>
        )}

        {/* 플로팅 액션 버튼 4개 */}
        <div className="pointer-events-auto flex items-end justify-center gap-2.5">
          <ActionButton label="간식" onClick={onFeed} gradient="from-[#FFC27A] to-[#FF8E5A]" dimmed={sleeping || busy}>
            <TreatIcon className="h-5 w-5" strokeWidth={2.5} />
          </ActionButton>
          <ActionButton label="놀기" onClick={onPlay} gradient="from-[#FFA3C4] to-[#FF6F9C]" dimmed={sleeping || busy}>
            <Volleyball className="h-5 w-5" strokeWidth={2.5} />
          </ActionButton>
          <ActionButton label="포토카드" onClick={onPhotoCard} gradient="from-[#C9B8F5] to-[#9C86F0]">
            <Aperture className="h-5 w-5" strokeWidth={2.5} />
          </ActionButton>
          <ActionButton label="공유" onClick={onShare} gradient="from-[#9BE7CF] to-[#4FC3A1]">
            <Share2 className="h-5 w-5" strokeWidth={2.5} />
          </ActionButton>
        </div>
      </div>
    </div>
  );
}
