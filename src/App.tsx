import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppPhase, CameraStatus, PetActionType, PetCommand, PetProfile, SceneMode } from './types/pet';
import { ACTION_EFFECTS } from './types/pet';
import { clearPetProfile, loadPetProfile, savePetProfile } from './lib/storage';
import { requestOrientationPermission, startOrientationTracking } from './lib/orientation';
import { josa } from './lib/josa';
import { useCameraStream } from './hooks/useCameraStream';
import { usePetState } from './hooks/usePetState';
import { sound, useSoundMuted } from './utils/sound';
import { CameraBackground } from './components/CameraBackground';
import { ARScene } from './components/ARScene';
import { StartScreen } from './components/StartScreen';
import { Onboarding } from './components/Onboarding';
import { HUD } from './components/HUD';
import { ConfirmDialog } from './components/ConfirmDialog';

const HINT_DURATION_MS = 7000;
const TOAST_DURATION_MS = 2600;

function fallbackMessage(status: CameraStatus): string | null {
  switch (status) {
    case 'denied':
      return '카메라 권한이 거부되어 스튜디오 모드로 전환했어요';
    case 'unavailable':
      return '카메라를 사용할 수 없어 스튜디오 모드로 전환했어요';
    default:
      return null;
  }
}

export default function App() {
  const [profile, setProfile] = useState<PetProfile | null>(() => loadPetProfile());
  const [phase, setPhase] = useState<AppPhase>('start');
  const [resetSignal, setResetSignal] = useState(0);
  const [showHint, setShowHint] = useState(true);
  const [toast, setToast] = useState<string | null>(null);
  const [command, setCommand] = useState<PetCommand | null>(null);
  const [busy, setBusy] = useState(false);
  const [flashKey, setFlashKey] = useState(0);
  const [confirmChangePet, setConfirmChangePet] = useState(false);

  const camera = useCameraStream();
  const pet = usePetState(profile);
  const muted = useSoundMuted();
  const mode: SceneMode = camera.status === 'active' && camera.stream ? 'camera' : 'studio';

  const profileRef = useRef(profile);
  profileRef.current = profile;
  const petName = profile?.name ?? '';

  /* ---------- 토스트 ---------- */
  const toastTimer = useRef<number | undefined>(undefined);
  const showToast = useCallback((message: string) => {
    window.clearTimeout(toastTimer.current);
    setToast(message);
    toastTimer.current = window.setTimeout(() => setToast(null), TOAST_DURATION_MS);
  }, []);
  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  /* ---------- 제스처 안내: 메인 진입 후 몇 초 뒤 자동 숨김 ---------- */
  useEffect(() => {
    if (phase !== 'main' || !showHint) return undefined;
    const id = window.setTimeout(() => setShowHint(false), HINT_DURATION_MS);
    return () => window.clearTimeout(id);
  }, [phase, showHint]);

  /* ---------- iOS: 백그라운드 복귀 후 오디오가 멈춰 있으면 다음 터치에서 재개 ---------- */
  useEffect(() => {
    const resume = () => sound.unlock();
    window.addEventListener('pointerdown', resume, { passive: true });
    return () => window.removeEventListener('pointerdown', resume);
  }, []);

  /* ---------- 접속 기록 (집사바라기 / 올빼미 칭호용) ---------- */
  const visitedFor = useRef<string | null>(null);
  const { recordVisit, isSleeping, sleepReason } = pet;
  useEffect(() => {
    if (phase !== 'main' || !profile || visitedFor.current === profile.id) return;
    visitedFor.current = profile.id;
    recordVisit();
    if (isSleeping) {
      showToast(
        sleepReason === 'night'
          ? `${josa(profile.name, '이/가')} 쿨쿨 자고 있어요. 쓰다듬거나 깨워 보세요`
          : `${josa(profile.name, '이/가')} 지쳐서 잠들었어요`,
      );
    }
  }, [phase, profile, recordVisit, isSleeping, sleepReason, showToast]);

  /**
   * "AR 카메라 시작하기" 클릭 핸들러
   * ⚠️ iOS 13+: requestOrientationPermission() 을 어떤 await 보다도 먼저,
   *    클릭 이벤트와 같은 동기 실행 흐름 안에서 호출해야 권한 팝업이 뜹니다.
   */
  const handleStart = useCallback(() => {
    const orientationPromise = requestOrientationPermission(); // ← 반드시 첫 줄
    sound.unlock(); // 오디오도 사용자 제스처 안에서 잠금 해제
    const cameraPromise = camera.start(); // getUserMedia 도 사용자 제스처 안에서 호출
    setPhase('booting');

    void (async () => {
      const [orientation, cameraStatus] = await Promise.all([orientationPromise, cameraPromise]);
      if (orientation === 'granted') startOrientationTracking();

      const message = fallbackMessage(cameraStatus);
      if (message) showToast(message);

      setPhase(profileRef.current ? 'main' : 'onboarding');
    })();
  }, [camera, showToast]);

  /* ---------- 온보딩 완료 ---------- */
  const handleOnboardingComplete = useCallback(
    (next: PetProfile) => {
      const saved = savePetProfile(next);
      setProfile(next);
      setShowHint(true);
      setBusy(false);
      setCommand(null);
      setPhase('main');
      sound.unlock();
      window.setTimeout(() => sound.voice(next.species, 'call'), 600);
      showToast(saved ? `${josa(next.name, '이/가')} 찾아왔어요!` : '저장 공간에 접근할 수 없어 이번 방문에만 기억해요');
    },
    [showToast],
  );

  /* ---------- 상단 컨트롤 ---------- */
  const handleResetPosition = useCallback(() => {
    sound.tap();
    setResetSignal((v) => v + 1);
    showToast('제자리로 돌아왔어요');
  }, [showToast]);

  const handleToggleCamera = useCallback(() => {
    sound.tap();
    if (mode === 'camera') {
      camera.stop();
      showToast('스튜디오 모드로 전환했어요');
      return;
    }
    // 클릭 핸들러 안에서 바로 getUserMedia 호출 (iOS 제스처 요건)
    void camera.start().then((status) => {
      if (status === 'active') {
        showToast('AR 카메라를 켰어요');
      } else {
        const message = fallbackMessage(status);
        if (message) showToast(message);
      }
    });
  }, [camera, mode, showToast]);

  const handleToggleMute = useCallback(() => {
    sound.unlock();
    const nowMuted = sound.toggleMute();
    if (!nowMuted) sound.tap();
    showToast(nowMuted ? '소리를 껐어요' : '소리를 켰어요');
  }, [showToast]);

  const handleChangePet = useCallback(() => {
    sound.tap();
    setConfirmChangePet(true);
  }, []);

  const handleCancelChangePet = useCallback(() => setConfirmChangePet(false), []);

  const handleConfirmChangePet = useCallback(() => {
    setConfirmChangePet(false);
    sound.stopPurr(0.1);
    clearPetProfile();
    setProfile(null);
    setBusy(false);
    setCommand(null);
    visitedFor.current = null;
    setPhase('onboarding');
  }, []);

  /* ---------- 교감 액션 ---------- */
  const issue = useCallback((type: PetActionType) => {
    setCommand({ type, id: Date.now() + Math.random() });
  }, []);

  const guardAction = useCallback((): boolean => {
    sound.unlock();
    sound.tap();
    if (pet.isSleeping) {
      showToast(`쿨쿨 자는 중이에요. 먼저 깨워 주세요`);
      return false;
    }
    if (busy) {
      showToast(`${josa(petName, '이/가')} 열심히 하는 중이에요!`);
      return false;
    }
    return true;
  }, [busy, pet.isSleeping, petName, showToast]);

  const handleFeed = useCallback(() => {
    if (!guardAction()) return;
    if (pet.stats.hunger >= 97) {
      showToast('배가 빵빵해요! 조금 이따 주세요');
      return;
    }
    setShowHint(false);
    issue('feed');
  }, [guardAction, issue, pet.stats.hunger, showToast]);

  const handlePlay = useCallback(() => {
    if (!guardAction()) return;
    if (pet.stats.energy < 8) {
      showToast('너무 지쳐서 놀 힘이 없어요… 조금 쉬게 해 주세요');
      return;
    }
    setShowHint(false);
    issue('play');
  }, [guardAction, issue, pet.stats.energy, showToast]);

  const handleWake = useCallback(() => {
    sound.unlock();
    sound.tap();
    pet.wake();
    showToast(`${josa(petName, '이/가')} 기지개를 켜며 일어났어요!`);
  }, [pet, petName, showToast]);

  /** 3단계 연결용: 지금은 셔터 사운드 + 플래시 연출만. 다음 단계에서 canvas.toDataURL() 로 포토카드 생성 */
  const handlePhotoCard = useCallback(() => {
    sound.unlock();
    sound.shutter();
    setFlashKey((k) => k + 1);
    showToast('찰칵! 포토카드 꾸미기는 다음 업데이트에서 열려요');
  }, [showToast]);

  /** 3단계 연결용: 다음 단계에서 포토카드 이미지 + Web Share API 연결 */
  const handleShare = useCallback(() => {
    sound.unlock();
    sound.tap();
    showToast('공유하기는 다음 업데이트에서 열려요');
  }, [showToast]);

  /* ---------- 3D 씬 → 상태 반영 ---------- */
  const handleActionComplete = useCallback(
    (type: PetActionType) => {
      if (type === 'feed') {
        pet.feed();
        showToast(`냠냠! 포만감 +${ACTION_EFFECTS.feed.hunger}`);
      } else {
        pet.play();
        showToast(`신나게 놀았어요! 행복도 +${ACTION_EFFECTS.play.happiness}`);
      }
    },
    [pet, showToast],
  );

  const handlePetStroke = useCallback(
    (first: boolean) => {
      pet.petStroke(first);
    },
    [pet],
  );

  const handleWakeByTouch = useCallback(() => {
    pet.wake();
    showToast(`쓰담쓰담… ${josa(petName, '이/가')} 눈을 떴어요!`);
  }, [pet, petName, showToast]);

  const handleInteract = useCallback(() => {
    setShowHint(false);
  }, []);

  const studioBackdrop = mode === 'studio' ? 'bg-[#FCEFF3]' : 'bg-black';

  return (
    <div className={`relative h-[100dvh] w-screen select-none overflow-hidden ${studioBackdrop}`}>
      {/* 1) 카메라 영상 레이어 */}
      <CameraBackground stream={camera.stream} visible={mode === 'camera'} mirrored={camera.isFrontFacing} />

      {/* 2) 3D AR 씬 */}
      {phase === 'main' && profile && (
        <ARScene
          key={profile.id}
          profile={profile}
          mode={mode}
          resetSignal={resetSignal}
          command={command}
          isSleeping={pet.isSleeping}
          onInteract={handleInteract}
          onPetStroke={handlePetStroke}
          onWakeByTouch={handleWakeByTouch}
          onActionComplete={handleActionComplete}
          onBusyChange={setBusy}
        />
      )}

      {/* 3) 글래스 UI 오버레이 */}
      {phase === 'main' && profile && (
        <HUD
          profile={profile}
          mode={mode}
          cameraStatus={camera.status}
          stats={pet.stats}
          titles={pet.titles}
          mood={pet.mood}
          sleepReason={pet.sleepReason}
          busy={busy}
          muted={muted}
          showHint={showHint}
          toast={toast}
          onResetPosition={handleResetPosition}
          onToggleCamera={handleToggleCamera}
          onToggleMute={handleToggleMute}
          onChangePet={handleChangePet}
          onFeed={handleFeed}
          onPlay={handlePlay}
          onPhotoCard={handlePhotoCard}
          onShare={handleShare}
          onWake={handleWake}
        />
      )}

      {phase === 'onboarding' && (
        <Onboarding
          onComplete={handleOnboardingComplete}
          overCamera={mode === 'camera'}
          initialSpecies={profile?.species ?? 'dog'}
        />
      )}

      {(phase === 'start' || phase === 'booting') && (
        <StartScreen onStart={handleStart} loading={phase === 'booting'} petName={profile?.name} />
      )}

      {/* 펫 다시 고르기 확인창 */}
      <ConfirmDialog
        open={confirmChangePet}
        title="펫을 다시 고를까요?"
        message={'지금 펫의 정보와 성장 기록은 사라져요.\n정말 새 친구를 데려올까요?'}
        confirmLabel="다시 고르기"
        cancelLabel="그대로 둘래요"
        onConfirm={handleConfirmChangePet}
        onCancel={handleCancelChangePet}
      />

      {/* 셔터 플래시 */}
      {flashKey > 0 && <div key={flashKey} className="pointer-events-none absolute inset-0 z-50 animate-flash bg-white" />}

      {/* 온보딩 화면용 토스트 (HUD가 없을 때) */}
      {phase !== 'main' && toast && (
        <div className="pointer-events-none absolute inset-x-0 top-[max(16px,env(safe-area-inset-top))] z-40 flex justify-center px-6">
          <div
            key={toast}
            className="animate-fade-up rounded-full bg-pet-ink/80 px-4 py-2 text-center text-[13px] font-medium text-white shadow-soft backdrop-blur"
          >
            {toast}
          </div>
        </div>
      )}
    </div>
  );
}
