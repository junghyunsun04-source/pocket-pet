import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Bone,
  Camera,
  CameraOff,
  Fish,
  Hand,
  Loader2,
  Moon,
  Armchair,
  RotateCcw,
  Scan,
  Smartphone,
  Trash2,
  UtensilsCrossed,
  Volleyball,
  Volume2,
  VolumeX,
  X,
  Image as ImageIcon,
  Megaphone,
  Bed,
  Crosshair,
} from 'lucide-react';
import type { CameraStatus, PetProfile, PetStats, SceneMode, SleepReason, StatKey } from '../types/pet';
import type { RealARSupport } from '../lib/realAR';
import type { XR8Tracking } from '../lib/xr8';
import { josa } from '../lib/josa';
import { STAT_LABEL } from '../types/pet';
import { arProps } from '../lib/arProps';

/**
 * 화면 UI (게임 화면 위 오버레이)
 *
 * 디자인 원칙 — "AI 느낌" 대신 실제 서비스 앱처럼
 *  - 한 가지 강조색(살구 #F2703B)만, 나머지는 무채색 계열
 *  - 그라데이션·글로우·이모지 없이 흰 표면 + 얇은 경계선 + 낮은 그림자
 *  - 글자 크기 위계: 17(이름) / 15(본문) / 13(보조) / 11(라벨)
 *  - 하단은 iOS 탭바처럼 하나의 도크에 주요 동작을 모음
 */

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
  onCall: () => void;
  onPhotoCard: () => void;
  onShare: () => void;
  onWake: () => void;
  realAR: RealARSupport;
  realARPreparing: boolean;
  xrActive: boolean;
  arTracking: XR8Tracking;
  usingXR8: boolean;
  xrPlaced: boolean;
  xrSurfaceFound: boolean;
  onRealAR: () => void;
  onXRReplace: () => void;
  onXRExit: () => void;
  /* 손 인식 */
  handsAvailable: boolean;
  handsEnabled: boolean;
  handStatus: 'off' | 'loading' | 'ready' | 'error';
  onToggleHands: () => void;
  /* 실제 공간 살림살이 */
  placingProp: 'bed' | 'bowl' | null;
  hasBed: boolean;
  hasBowl: boolean;
  onPlaceProp: (kind: 'bed' | 'bowl') => void;
  onCommitProp: () => void;
  onCancelProp: () => void;
  onClearProps: () => void;
}

const ACCENT = '#F2703B';
const SURFACE = 'bg-white/[0.94] backdrop-blur-xl border border-black/[0.06] shadow-[0_2px_16px_rgba(0,0,0,0.08)]';
const INK = 'text-[#191F28]';
const SUB = 'text-[#6B7684]';

const STAT_COLOR: Record<StatKey, string> = {
  hunger: '#F59E0B',
  happiness: '#F2557A',
  energy: '#22B07D',
};

function StatRow({ stat, value }: { stat: StatKey; value: number }) {
  const v = Math.round(value);
  const low = v < 25;
  return (
    <div className="flex items-center gap-2" aria-label={`${STAT_LABEL[stat]} ${v}`}>
      <span className={`w-[38px] shrink-0 text-[11px] font-medium ${SUB}`}>{STAT_LABEL[stat]}</span>
      <div className="h-[4px] flex-1 overflow-hidden rounded-full bg-black/[0.06]">
        <div
          className="h-full rounded-full transition-[width] duration-700 ease-out"
          style={{ width: `${Math.max(2, v)}%`, background: low ? '#F04452' : STAT_COLOR[stat] }}
        />
      </div>
      <span className={`w-6 shrink-0 text-right text-[11px] font-semibold tabular-nums ${low ? 'text-[#F04452]' : INK}`}>{v}</span>
    </div>
  );
}

function RoundButton({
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
      className={`flex h-10 w-10 items-center justify-center rounded-full transition active:scale-95 disabled:opacity-40 ${
        active ? 'bg-[#191F28] text-white shadow-[0_2px_12px_rgba(0,0,0,0.18)]' : `${SURFACE} ${INK}`
      }`}
    >
      {children}
    </button>
  );
}

function DockItem({
  label,
  onClick,
  disabled,
  highlight,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  highlight?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-disabled={disabled}
      className={`flex min-w-0 flex-1 flex-col items-center gap-1 rounded-2xl py-2 transition active:scale-95 active:bg-black/[0.04] ${
        disabled ? 'opacity-35' : ''
      }`}
    >
      <span className="flex h-7 items-center justify-center" style={{ color: highlight ? ACCENT : '#191F28' }}>
        {children}
      </span>
      <span className={`text-[11px] font-medium ${highlight ? '' : SUB}`} style={highlight ? { color: ACCENT } : undefined}>
        {label}
      </span>
    </button>
  );
}

/** 아래에서 올라오는 안내 카드 */
function Sheet({ children }: { children: ReactNode }) {
  return <div className={`pointer-events-auto w-full max-w-sm animate-fade-up rounded-[20px] p-4 ${SURFACE}`}>{children}</div>;
}

function PrimaryButton({ children, onClick, disabled }: { children: ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl text-[15px] font-semibold text-white transition active:scale-[0.98] disabled:bg-[#D1D6DB]"
      style={{ background: disabled ? undefined : ACCENT }}
    >
      {children}
    </button>
  );
}

function SecondaryButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#F2F4F6] text-[15px] font-semibold text-[#4E5968] transition active:scale-[0.98]"
    >
      {children}
    </button>
  );
}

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
  onCall,
  onPhotoCard,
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
  handsAvailable,
  handsEnabled,
  handStatus,
  onToggleHands,
  placingProp,
  hasBed,
  hasBowl,
  onPlaceProp,
  onCommitProp,
  onCancelProp,
  onClearProps,
}: HUDProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [homeSheet, setHomeSheet] = useState(false);
  const [previewOk, setPreviewOk] = useState(false);
  const [spaceTip, setSpaceTip] = useState(false);

  // WebXR dom-overlay 에서 버튼 탭이 AR 화면 탭(펫 놓기)으로 새지 않게
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return undefined;
    const block = (e: Event) => {
      if ((e.target as HTMLElement).closest('button')) e.preventDefault();
    };
    el.addEventListener('beforexrselect', block);
    return () => el.removeEventListener('beforexrselect', block);
  }, []);

  // 살림살이 놓는 중: 미리보기 자리가 괜찮은지 확인
  useEffect(() => {
    if (!placingProp) return undefined;
    const id = window.setInterval(() => setPreviewOk(Boolean(arProps.preview?.ok)), 150);
    return () => window.clearInterval(id);
  }, [placingProp]);

  // 놓은 직후 안내
  useEffect(() => {
    if (!(xrActive && xrPlaced)) {
      setSpaceTip(false);
      return undefined;
    }
    setSpaceTip(true);
    const id = window.setTimeout(() => setSpaceTip(false), 9000);
    return () => window.clearTimeout(id);
  }, [xrActive, xrPlaced]);

  const TreatIcon = profile.species === 'dog' ? Bone : Fish;
  const cameraOn = mode === 'camera';
  const requesting = cameraStatus === 'requesting';
  const sleeping = sleepReason !== null;
  const actionBlocked = sleeping || busy;
  const days = profile.createdAt > 1e12
    ? Math.max(1, Math.floor((Date.now() - new Date(profile.createdAt).setHours(0, 0, 0, 0)) / 86400000) + 1)
    : null;

  return (
    <div ref={rootRef} className="pointer-events-none absolute inset-0 z-20 select-none">
      <style>{`
        @keyframes pp-sway { 0%,100% { transform: translateX(-10px) rotate(-6deg); } 50% { transform: translateX(10px) rotate(6deg); } }
      `}</style>

      {/* ================= 상단 ================= */}
      <div className="flex items-start justify-between gap-3 px-4 pt-[max(12px,env(safe-area-inset-top))]">
        {/* 펫 카드 */}
        <div className={`pointer-events-auto w-[min(232px,62vw)] rounded-[20px] px-3.5 pb-3 pt-3 ${SURFACE}`}>
          <button type="button" onClick={onChangePet} className="flex w-full min-w-0 items-center gap-2.5 text-left">
            <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#FFF1EA] text-[15px] font-bold" style={{ color: ACCENT }}>
              {profile.name.slice(0, 1)}
              {sleeping && (
                <span className="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-[#191F28] ring-2 ring-white">
                  <Moon className="h-2.5 w-2.5 text-white" fill="currentColor" />
                </span>
              )}
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline gap-1.5">
                <span className={`truncate text-[17px] font-bold leading-tight ${INK}`}>{profile.name}</span>
                {days && <span className={`shrink-0 text-[11px] font-medium ${SUB}`}>D+{days}</span>}
              </span>
              <span className={`mt-0.5 block truncate text-[13px] ${SUB}`}>{mood}</span>
            </span>
          </button>
          <p className="mt-2 truncate text-[11px] font-medium" style={{ color: ACCENT }}>
            {titles.map((t) => (t.startsWith('#') ? t.slice(1) : t)).join(' · ')}
          </p>
          <div className="mt-2 space-y-1.5">
            <StatRow stat="hunger" value={stats.hunger} />
            <StatRow stat="happiness" value={stats.happiness} />
            <StatRow stat="energy" value={stats.energy} />
          </div>
        </div>

        {/* 우측 컨트롤 */}
        <div className="pointer-events-auto flex flex-col items-end gap-2">
          {xrActive ? (
            <RoundButton label="실제 공간 끝내기" onClick={onXRExit} active>
              <X className="h-[18px] w-[18px]" strokeWidth={2.4} />
            </RoundButton>
          ) : (
            <RoundButton label={cameraOn ? '카메라 끄기' : '카메라 켜기'} onClick={onToggleCamera} disabled={requesting}>
              {requesting ? (
                <Loader2 className="h-[18px] w-[18px] animate-spin" />
              ) : cameraOn ? (
                <Camera className="h-[18px] w-[18px]" strokeWidth={2} />
              ) : (
                <CameraOff className="h-[18px] w-[18px]" strokeWidth={2} />
              )}
            </RoundButton>
          )}
          <RoundButton label={muted ? '소리 켜기' : '소리 끄기'} onClick={onToggleMute}>
            {muted ? <VolumeX className="h-[18px] w-[18px]" strokeWidth={2} /> : <Volume2 className="h-[18px] w-[18px]" strokeWidth={2} />}
          </RoundButton>
          {xrActive && xrPlaced ? (
            <RoundButton label="다시 놓기" onClick={onXRReplace}>
              <Crosshair className="h-[18px] w-[18px]" strokeWidth={2} />
            </RoundButton>
          ) : (
            <RoundButton label="위치 초기화" onClick={onResetPosition}>
              <RotateCcw className="h-[18px] w-[18px]" strokeWidth={2} />
            </RoundButton>
          )}
          {handsAvailable && (
            <RoundButton label={handsEnabled ? '손 인식 끄기' : '손 인식 켜기'} onClick={onToggleHands} active={handsEnabled && handStatus === 'ready'}>
              {handsEnabled && handStatus === 'loading' ? (
                <Loader2 className="h-[18px] w-[18px] animate-spin" />
              ) : (
                <Hand className="h-[18px] w-[18px]" strokeWidth={2} />
              )}
            </RoundButton>
          )}
        </div>
      </div>

      {/* ================= 토스트 ================= */}
      {toast && (
        <div className="absolute inset-x-0 top-[calc(max(12px,env(safe-area-inset-top))+168px)] flex justify-center px-6">
          <div key={toast} className="animate-fade-up rounded-full bg-[#191F28]/[0.92] px-4 py-2.5 text-center text-[14px] font-medium text-white shadow-lg">
            {toast}
          </div>
        </div>
      )}

      {/* ================= 하단 ================= */}
      <div className="absolute inset-x-0 bottom-0 flex flex-col items-center gap-2.5 px-4 pb-[max(14px,env(safe-area-inset-bottom))]">
        {/* ---------- 실제 공간: 바닥 찾기 ---------- */}
        {xrActive && !xrPlaced && (
          <Sheet>
            <div className="flex items-center gap-3.5">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#F2F4F6]">
                {arTracking === 'initializing' ? (
                  <Smartphone className={`h-5 w-5 ${INK}`} strokeWidth={2} style={{ animation: 'pp-sway 1.6s ease-in-out infinite' }} />
                ) : (
                  <Scan className="h-5 w-5" strokeWidth={2} style={{ color: xrSurfaceFound ? ACCENT : '#191F28' }} />
                )}
              </span>
              <div className="min-w-0">
                <p className={`text-[15px] font-semibold ${INK}`}>
                  {arTracking === 'initializing'
                    ? '공간을 인식하고 있어요'
                    : xrSurfaceFound
                      ? '화면을 탭하면 여기에 나타나요'
                      : '바닥이나 책상을 비춰 주세요'}
                </p>
                <p className={`mt-0.5 text-[13px] ${SUB}`}>
                  {arTracking === 'initializing'
                    ? '폰을 천천히 좌우로 움직이면 더 빨라요'
                    : xrSurfaceFound
                      ? `${josa(profile.name, '이/가')} 걸어서 들어와요`
                      : '무늬가 있는 바닥일수록 빨리 찾아요'}
                </p>
              </div>
            </div>
          </Sheet>
        )}

        {/* ---------- 실제 공간: 방석·밥그릇 놓기 ---------- */}
        {xrActive && xrPlaced && placingProp && (
          <Sheet>
            <p className={`text-[15px] font-semibold ${INK}`}>{placingProp === 'bed' ? '방석을 놓을 곳을 비춰 주세요' : '밥그릇을 놓을 곳을 비춰 주세요'}</p>
            <p className={`mt-0.5 text-[13px] ${SUB}`}>
              {previewOk
                ? placingProp === 'bed'
                  ? '졸리면 여기서 쉬고 잠을 자요'
                  : '밥을 주면 여기에 담기고 와서 먹어요'
                : `${josa(profile.name, '이/가')} 갈 수 있는 바닥을 비춰 주세요`}
            </p>
            <div className="mt-3 flex gap-2">
              <SecondaryButton onClick={onCancelProp}>취소</SecondaryButton>
              <PrimaryButton onClick={onCommitProp} disabled={!previewOk}>
                여기에 놓기
              </PrimaryButton>
            </div>
          </Sheet>
        )}

        {/* ---------- 실제 공간: 살림살이 메뉴 ---------- */}
        {xrActive && xrPlaced && homeSheet && !placingProp && (
          <Sheet>
            <div className="flex items-center justify-between">
              <p className={`text-[15px] font-semibold ${INK}`}>{josa(profile.name, '이/가')} 지낼 자리</p>
              <button type="button" onClick={() => setHomeSheet(false)} className={`p-1 ${SUB}`} aria-label="닫기">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setHomeSheet(false);
                  onPlaceProp('bed');
                }}
                className="flex flex-col items-start gap-2 rounded-xl bg-[#F9FAFB] p-3 text-left active:bg-[#F2F4F6]"
              >
                <Bed className={`h-5 w-5 ${INK}`} strokeWidth={2} />
                <span className={`text-[14px] font-semibold ${INK}`}>{hasBed ? '방석 옮기기' : '방석 놓기'}</span>
                <span className={`text-[12px] ${SUB}`}>쉬고 잠자는 곳</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setHomeSheet(false);
                  onPlaceProp('bowl');
                }}
                className="flex flex-col items-start gap-2 rounded-xl bg-[#F9FAFB] p-3 text-left active:bg-[#F2F4F6]"
              >
                <UtensilsCrossed className={`h-5 w-5 ${INK}`} strokeWidth={2} />
                <span className={`text-[14px] font-semibold ${INK}`}>{hasBowl ? '밥그릇 옮기기' : '밥그릇 놓기'}</span>
                <span className={`text-[12px] ${SUB}`}>밥을 담아 주는 곳</span>
              </button>
            </div>
            {(hasBed || hasBowl) && (
              <button
                type="button"
                onClick={() => {
                  setHomeSheet(false);
                  onClearProps();
                }}
                className={`mt-2 flex w-full items-center justify-center gap-1.5 py-2 text-[13px] font-medium ${SUB}`}
              >
                <Trash2 className="h-3.5 w-3.5" /> 모두 치우기
              </button>
            )}
          </Sheet>
        )}

        {/* ---------- 놓은 직후 안내 ---------- */}
        {xrActive && xrPlaced && spaceTip && !placingProp && !homeSheet && (
          <div className="pointer-events-none max-w-sm animate-fade-up rounded-2xl bg-[#191F28]/[0.88] px-4 py-2.5 text-center">
            <p className="text-[13px] font-medium text-white">폰을 천천히 둘러보면 다닐 수 있는 곳이 넓어져요</p>
            {handsAvailable && handsEnabled && (
              <p className="mt-0.5 text-[12px] text-white/70">손바닥을 내밀면 다가오고, 손으로 쓰다듬을 수 있어요</p>
            )}
          </div>
        )}

        {/* ---------- 수면 ---------- */}
        {sleeping && !placingProp && (
          <div className={`pointer-events-auto flex w-full max-w-sm animate-fade-up items-center gap-3 rounded-[20px] py-2.5 pl-4 pr-2.5 ${SURFACE}`}>
            <Moon className={`h-4 w-4 ${INK}`} />
            <span className={`flex-1 text-[14px] font-medium ${INK}`}>
              {sleepReason === 'night' ? '밤이라 자고 있어요' : '지쳐서 자고 있어요'}
            </span>
            <button type="button" onClick={onWake} className="rounded-lg bg-[#191F28] px-3.5 py-2 text-[13px] font-semibold text-white active:scale-95">
              깨우기
            </button>
          </div>
        )}

        {/* ---------- 내 공간에 데려오기 ---------- */}
        {!xrActive && realAR !== 'none' && (
          <button
            type="button"
            onClick={onRealAR}
            disabled={realARPreparing}
            className={`pointer-events-auto flex items-center gap-2 rounded-full py-2.5 pl-3.5 pr-4 text-[14px] font-semibold transition active:scale-[0.97] disabled:opacity-70 ${SURFACE} ${INK}`}
          >
            {realARPreparing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Scan className="h-4 w-4" strokeWidth={2.2} style={{ color: ACCENT }} />}
            {realARPreparing ? 'AR 준비 중…' : realAR === 'quicklook' ? '내 공간에서 보기' : '내 공간에 데려오기'}
          </button>
        )}

        {/* ---------- 제스처 안내 ---------- */}
        {!sleeping && !xrActive && (
          <p
            className={`text-[12px] font-medium text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)] transition-opacity duration-500 ${
              showHint ? 'opacity-100' : 'opacity-0'
            }`}
          >
            문질러 쓰다듬기 · 길게 눌러 옮기기 · 두 손가락으로 크기
          </p>
        )}

        {/* ---------- 도크 ---------- */}
        {!placingProp && (
          <nav className={`pointer-events-auto flex w-full max-w-sm items-stretch rounded-[22px] px-1.5 py-1 ${SURFACE}`} aria-label="교감">
            <DockItem label={hasBowl && xrActive ? '밥 주기' : '간식'} onClick={onFeed} disabled={actionBlocked}>
              <TreatIcon className="h-[22px] w-[22px]" strokeWidth={1.9} />
            </DockItem>
            <DockItem label="놀기" onClick={onPlay} disabled={actionBlocked}>
              <Volleyball className="h-[22px] w-[22px]" strokeWidth={1.9} />
            </DockItem>
            <DockItem label="부르기" onClick={onCall} disabled={actionBlocked} highlight>
              <Megaphone className="h-[22px] w-[22px]" strokeWidth={1.9} />
            </DockItem>
            <DockItem label="사진" onClick={onPhotoCard}>
              <ImageIcon className="h-[22px] w-[22px]" strokeWidth={1.9} />
            </DockItem>
            {xrActive && xrPlaced && (
              <DockItem label="지낼 자리" onClick={() => setHomeSheet((v) => !v)}>
                <Armchair className="h-[22px] w-[22px]" strokeWidth={1.9} />
              </DockItem>
            )}
          </nav>
        )}

        {usingXR8 && <span className="text-[9px] text-white/60 drop-shadow">AR 엔진: 8th Wall Engine © Niantic Spatial, Inc.</span>}
      </div>
    </div>
  );
}
