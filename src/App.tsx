import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppPhase, CameraStatus, PetActionType, PetCommand, PetProfile, SceneMode } from './types/pet';
import { ACTION_EFFECTS } from './types/pet';
import { clearPetProfile, loadPetProfile, savePetProfile } from './lib/storage';
import { requestOrientationPermission, startOrientationTracking } from './lib/orientation';
import { josa } from './lib/josa';
import { petRegistry } from './lib/petRegistry';
import { canQuickLook, detectRealAR, exportPetUsdz, openQuickLook, requestXRSession, type RealARSupport } from './lib/realAR';
import { isXR8Compatible, loadXR8, startXR8, type XR8Runtime, type XR8Tracking } from './lib/xr8';
import { useCameraStream } from './hooks/useCameraStream';
import { usePetState } from './hooks/usePetState';
import { sound, useSoundMuted } from './utils/sound';
import { CameraBackground } from './components/CameraBackground';
import { ARScene } from './components/ARScene';
import { StartScreen } from './components/StartScreen';
import { Onboarding } from './components/Onboarding';
import { HUD } from './components/HUD';
import { prewarmSculpt } from './lib/sculpt/prewarm';
import { handState } from './lib/handState';
import { arProps } from './lib/arProps';
import { PhotoCardSheet } from './components/PhotoCardSheet';
import { capturePhoto, type CapturedPhoto } from './lib/photoCapture';
import type { CardInfo } from './lib/photoCard';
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
  // 강아지·고양이 3D 몸을 백그라운드에서 미리 만들어 두기 (첫 화면에서 멈칫하지 않게)
  useEffect(() => {
    const first = profileRef.current?.species === 'cat' ? 'cheese-cat-v1' : 'shiba-v1';
    const second = first === 'shiba-v1' ? 'cheese-cat-v1' : 'shiba-v1';
    void prewarmSculpt(first).then(() => prewarmSculpt(second));
  }, []);

  const [phase, setPhase] = useState<AppPhase>('start');
  const [resetSignal, setResetSignal] = useState(0);
  const [showHint, setShowHint] = useState(true);
  const [toast, setToast] = useState<string | null>(null);
  const [command, setCommand] = useState<PetCommand | null>(null);
  const [busy, setBusy] = useState(false);
  const [flashKey, setFlashKey] = useState(0);
  const [confirmChangePet, setConfirmChangePet] = useState(false);

  /* ---------- 실제 공간 인식 AR ---------- */
  const rootRef = useRef<HTMLDivElement>(null);
  const [realAR, setRealAR] = useState<RealARSupport>('none');
  const [xrSession, setXrSession] = useState<XRSession | null>(null);
  const [xrPlaced, setXrPlaced] = useState(false);
  const [xrSurfaceFound, setXrSurfaceFound] = useState(false);
  const [xrReplaceSignal, setXrReplaceSignal] = useState(0);
  const [realARPreparing, setRealARPreparing] = useState(false);
  const usdzCache = useRef<{ key: string; url: string } | null>(null);
  const resumeCameraAfterAR = useRef(false);
  /* 8th Wall SLAM (아이폰 브라우저 공간 인식) */
  const xr8CanvasRef = useRef<HTMLCanvasElement>(null);
  const [xr8Runtime, setXr8Runtime] = useState<XR8Runtime | null>(null);
  const [arTracking, setArTracking] = useState<XR8Tracking>('normal');
  const xr8Engine = useRef<{ status: 'idle' | 'loading' | 'ready' | 'failed'; promise: Promise<unknown> | null }>({
    status: 'idle',
    promise: null,
  });

  const camera = useCameraStream();
  const pet = usePetState(profile);
  const muted = useSoundMuted();
  const mode: SceneMode = camera.status === 'active' && camera.stream ? 'camera' : 'studio';
  const inXR = xrSession !== null || xr8Runtime !== null;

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

  /* ---------- 이 기기가 지원하는 "실제 공간 인식" 방식 확인 ---------- */
  useEffect(() => {
    let alive = true;
    void detectRealAR().then((support) => {
      if (alive) setRealAR(support);
    });
    return () => {
      alive = false;
    };
  }, []);

  /* ---------- 모바일: 8th Wall 엔진(약 6MB)을 미리 받아 둠 → 버튼을 누르면 바로 시작 ---------- */
  const preloadXR8 = useCallback(() => {
    const eng = xr8Engine.current;
    if (eng.status === 'loading' || eng.status === 'ready') return eng.promise;
    eng.status = 'loading';
    eng.promise = loadXR8()
      .then((api) => {
        eng.status = isXR8Compatible(api) ? 'ready' : 'failed';
        return api;
      })
      .catch(() => {
        eng.status = 'failed';
        return null;
      });
    return eng.promise;
  }, []);

  useEffect(() => {
    if (phase === 'main' && realAR === 'xr8') void preloadXR8();
  }, [phase, realAR, preloadXR8]);

  /* ---------- 아이폰: AR Quick Look 용 USDZ 를 미리 만들어 둠 (버튼 누르면 즉시 열리도록) ---------- */
  const usdzKey = profile ? `${profile.id}:${profile.species}` : '';
  useEffect(() => {
    if ((realAR !== 'quicklook' && !(realAR === 'xr8' && canQuickLook())) || phase !== 'main' || !usdzKey) return undefined;
    if (usdzCache.current?.key === usdzKey) return undefined;
    const id = window.setTimeout(() => {
      const obj = petRegistry.object;
      if (!obj) return;
      void exportPetUsdz(obj)
        .then((url) => {
          if (usdzCache.current) URL.revokeObjectURL(usdzCache.current.url);
          usdzCache.current = { key: usdzKey, url };
        })
        .catch(() => undefined);
    }, 1800);
    return () => window.clearTimeout(id);
  }, [realAR, phase, usdzKey]);

  /* ---------- AR Quick Look / WebXR 에서 돌아오면 카메라 다시 켜기 ---------- */
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || !resumeCameraAfterAR.current || xrSession) return;
      resumeCameraAfterAR.current = false;
      void camera.start();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [camera, xrSession]);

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
      showToast(saved ? `${josa(next.name, '이/가')} 새 집에 도착했어요!` : '저장 공간에 접근할 수 없어 이번 방문에만 기억해요');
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

  /** 이름 부르기: 다가와서 애교 */
  const handleCall = useCallback(() => {
    if (!guardAction()) return;
    setShowHint(false);
    sound.voice(profile?.species ?? 'dog', 'call');
    issue('call');
  }, [guardAction, issue, profile?.species]);

  /* ---------- 손 인식 ---------- */
  const [handsEnabled, setHandsEnabled] = useState(() => {
    try {
      return localStorage.getItem('pocket-pet:hands') !== 'off';
    } catch {
      return true;
    }
  });
  const [handStatus, setHandStatus] = useState(handState.status);
  useEffect(() => {
    const id = window.setInterval(() => setHandStatus(handState.status), 500);
    return () => window.clearInterval(id);
  }, []);
  const handleToggleHands = useCallback(() => {
    sound.tap();
    setHandsEnabled((v) => {
      const next = !v;
      try {
        localStorage.setItem('pocket-pet:hands', next ? 'on' : 'off');
      } catch {
        /* 무시 */
      }
      showToast(next ? '손 인식을 켰어요. 손을 내밀어 보세요' : '손 인식을 껐어요');
      return next;
    });
  }, [showToast]);

  /* ---------- 실제 공간 살림살이 (방석 · 밥그릇) ---------- */
  const [placingProp, setPlacingProp] = useState<'bed' | 'bowl' | null>(null);
  const [propsTick, setPropsTick] = useState(0);
  const handlePlaceProp = useCallback((kind: 'bed' | 'bowl') => {
    sound.tap();
    arProps.placing = kind;
    setPlacingProp(kind);
  }, []);
  const handleCancelProp = useCallback(() => {
    sound.tap();
    arProps.placing = null;
    setPlacingProp(null);
  }, []);
  const handleCommitProp = useCallback(() => {
    const pv = arProps.preview;
    const kind = arProps.placing;
    if (!pv || !pv.ok || !kind) return;
    if (kind === 'bed') arProps.bed = { x: pv.x, z: pv.z, rotY: pv.rotY };
    else arProps.bowl = { x: pv.x, z: pv.z, rotY: pv.rotY, food: arProps.bowl?.food ?? 0 };
    arProps.placing = null;
    arProps.version++;
    setPlacingProp(null);
    setPropsTick((v) => v + 1);
    sound.boop();
    showToast(kind === 'bed' ? '방석을 놓았어요. 졸리면 여기서 쉬어요' : '밥그릇을 놓았어요. 밥을 주면 여기에 담겨요');
  }, [showToast]);
  const handleClearProps = useCallback(() => {
    sound.tap();
    arProps.bed = null;
    arProps.bowl = null;
    arProps.version++;
    setPropsTick((v) => v + 1);
  }, []);
  void propsTick;

  const handleWake = useCallback(() => {
    sound.unlock();
    sound.tap();
    pet.wake();
    showToast(`${josa(petName, '이/가')} 기지개를 켜며 일어났어요!`);
  }, [pet, petName, showToast]);

  /* ---------- 포토카드 · 공유 ---------- */
  const [cardPhoto, setCardPhoto] = useState<CapturedPhoto | null>(null);
  const [cardInfo, setCardInfo] = useState<CardInfo | null>(null);
  const [cardIntent, setCardIntent] = useState<'save' | 'share'>('save');

  const openPhotoCard = useCallback(
    (intent: 'save' | 'share') => {
      if (!profile) return;
      sound.unlock();
      sound.shutter();
      // 화면(카메라 + 3D)을 먼저 찍고 나서 플래시 (플래시가 사진에 찍히지 않게)
      void capturePhoto().then((photo) => {
        setFlashKey((k) => k + 1);
        if (!photo) {
          showToast('사진을 찍지 못했어요. 잠시 후 다시 시도해 주세요');
          return;
        }
        const now = new Date();
        const start = new Date(profile.createdAt > 1e12 ? profile.createdAt : Date.now());
        start.setHours(0, 0, 0, 0);
        setCardInfo({
          name: profile.name,
          species: profile.species,
          titles: [...pet.titles],
          mood: pet.mood,
          stats: { ...pet.stats },
          days: Math.max(1, Math.floor((now.getTime() - start.getTime()) / 86400000) + 1),
          date: now,
        });
        setCardIntent(intent);
        setCardPhoto(photo);
      });
    },
    [profile, pet.titles, pet.mood, pet.stats, showToast],
  );
  const handlePhotoCard = useCallback(() => openPhotoCard('save'), [openPhotoCard]);
  const handleShare = useCallback(() => openPhotoCard('share'), [openPhotoCard]);
  const closePhotoCard = useCallback(() => {
    sound.tap();
    setCardPhoto(null);
  }, []);

  /* ---------- 실제 공간에 놓기 ---------- */
  /** 아이폰 예비 수단: 애플 AR Quick Look (정지 모델) */
  const openQuickLookFallback = useCallback(() => {
    const open = (url: string) => {
      // AR Quick Look 이 카메라를 쓰는 동안 웹 카메라는 잠시 끄고, 돌아오면 다시 켬
      if (mode === 'camera') {
        camera.stop();
        resumeCameraAfterAR.current = true;
      }
      openQuickLook(url, `${profile?.name ?? 'pocket-pet'}.usdz`);
    };
    if (usdzCache.current && usdzCache.current.key === usdzKey) {
      open(usdzCache.current.url);
      return;
    }
    const obj = petRegistry.object;
    if (!obj) {
      showToast('펫을 불러오는 중이에요. 잠시 후 다시 눌러 주세요');
      return;
    }
    setRealARPreparing(true);
    void exportPetUsdz(obj)
      .then((url) => {
        if (usdzCache.current) URL.revokeObjectURL(usdzCache.current.url);
        usdzCache.current = { key: usdzKey, url };
        open(url);
      })
      .catch(() => showToast('AR 모델을 만들지 못했어요. 다시 시도해 주세요'))
      .finally(() => setRealARPreparing(false));
  }, [mode, camera, showToast, profile, usdzKey]);

  const handleRealAR = useCallback(() => {
    sound.unlock();
    sound.tap();

    if (realAR === 'webxr') {
      // 안드로이드: ARCore 가 카메라를 써야 하므로 웹 카메라를 먼저 반납
      const wasCameraOn = mode === 'camera';
      if (wasCameraOn) camera.stop();
      // ⚠️ requestSession 은 클릭 핸들러 안에서 await 없이 바로 호출해야 함
      requestXRSession(rootRef.current)
        .then((session) => {
          setXrPlaced(false);
          setXrSurfaceFound(false);
          setShowHint(false);
          setXrSession(session);
          session.addEventListener('end', () => {
            setXrSession(null);
            setXrPlaced(false);
            setXrSurfaceFound(false);
            setResetSignal((v) => v + 1);
            if (wasCameraOn) void camera.start();
          });
        })
        .catch(() => {
          if (wasCameraOn) void camera.start();
          showToast('이 기기에서는 실제 공간 AR을 시작할 수 없어요 (ARCore 필요)');
        });
      return;
    }

    if (realAR === 'xr8') {
      // 아이폰: 동작·방향 권한을 이 클릭(사용자 제스처) 안에서 한 번 더 확인 (이미 허용했다면 팝업 없음)
      void requestOrientationPermission().then((result) => {
        if (result === 'granted') startOrientationTracking();
      });
      const begin = (api: unknown) => {
        const canvas = xr8CanvasRef.current;
        if (!api || !canvas || xr8Engine.current.status !== 'ready') {
          showToast(
            canQuickLook()
              ? '이 기기에서는 실시간 AR 엔진을 쓸 수 없어요. 애플 AR로 열어 볼게요'
              : '이 기기에서는 실제 공간 AR을 시작할 수 없어요',
          );
          if (canQuickLook()) openQuickLookFallback();
          return;
        }
        const wasCameraOn = mode === 'camera';
        if (wasCameraOn) camera.stop(); // 엔진이 카메라를 직접 열어야 하므로 반납
        resumeCameraAfterAR.current = wasCameraOn;
        setXrPlaced(false);
        setXrSurfaceFound(false);
        setArTracking('initializing');
        setShowHint(false);
        let failed = false;
        const runtime = startXR8(api, canvas, {
          onTracking: setArTracking,
          onCameraStatus: (status) => {
            if (status === 'failed' && !failed) {
              failed = true;
              runtime.stop();
              setXr8Runtime(null);
              showToast('카메라를 열 수 없어 AR을 시작하지 못했어요');
            }
          },
          onError: (error) => {
            console.warn('[pocket-pet] 8th Wall 엔진 오류', error);
            if (failed) return;
            failed = true;
            runtime.stop();
            setXr8Runtime(null);
            const permission = (error as { type?: string; permission?: string } | null)?.type === 'permission';
            showToast(
              permission
                ? '카메라와 동작(모션) 권한이 필요해요. 설정 → Safari → 동작 및 방향 접근을 켜 주세요'
                : 'AR을 시작하지 못했어요. 잠시 후 다시 시도해 주세요',
            );
            if (wasCameraOn) void camera.start();
          },
        });
        setXr8Runtime(runtime);
      };

      const eng = xr8Engine.current;
      if (eng.status === 'ready' && window.XR8) {
        begin(window.XR8);
        return;
      }
      setRealARPreparing(true);
      void Promise.resolve(preloadXR8())
        .then((api) => begin(api))
        .finally(() => setRealARPreparing(false));
      return;
    }

    if (realAR === 'quicklook') {
      openQuickLookFallback();
    }
  }, [realAR, mode, camera, showToast, preloadXR8, openQuickLookFallback]);

  const handleXRReplace = useCallback(() => {
    arProps.placing = null;
    setPlacingProp(null);
    sound.tap();
    setXrReplaceSignal((v) => v + 1);
  }, []);

  const handleXRExit = useCallback(() => {
    arProps.placing = null;
    setPlacingProp(null);
    sound.tap();
    if (xr8Runtime) {
      xr8Runtime.stop();
      setXr8Runtime(null);
      setXrPlaced(false);
      setXrSurfaceFound(false);
      setArTracking('normal');
      setResetSignal((v) => v + 1);
      if (resumeCameraAfterAR.current) {
        resumeCameraAfterAR.current = false;
        void camera.start();
      }
      return;
    }
    void xrSession?.end().catch(() => undefined);
  }, [xrSession, xr8Runtime, camera]);

  // 화면이 사라질 때 엔진 정리
  useEffect(
    () => () => {
      xr8Runtime?.stop();
    },
    [xr8Runtime],
  );

  const handleXRPlacedChange = useCallback(
    (placed: boolean, onTable?: boolean) => {
      setXrPlaced(placed);
      if (placed && profile) {
        sound.voice(profile.species, 'call');
        showToast(
          onTable
            ? `${josa(profile.name, '이/가')} 책상 위에 쏙 나타났어요!`
            : `${josa(profile.name, '이/가')} 진짜 바닥 위에 나타났어요!`,
        );
      }
    },
    [profile, showToast],
  );

  /* ---------- 3D 씬 → 상태 반영 ---------- */
  const handleActionComplete = useCallback(
    (type: PetActionType) => {
      if (type === 'call') return;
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

  // 실제 공간 AR 중에는 HUD 뒤로 실제 카메라 화면이 보여야 하므로 배경을 비움
  const studioBackdrop = inXR ? 'bg-transparent' : mode === 'studio' ? 'bg-[#FCEFF3]' : 'bg-black';

  return (
    <div ref={rootRef} className={`relative h-[100dvh] w-screen select-none overflow-hidden ${studioBackdrop}`}>
      {/* 1) 카메라 영상 레이어 */}
      <CameraBackground stream={camera.stream} visible={mode === 'camera' && !inXR} mirrored={camera.isFrontFacing} />

      {/* 1-b) 8th Wall 엔진이 카메라 영상을 그리는 캔버스 (실제 공간 AR 중에만 표시) */}
      <canvas
        ref={xr8CanvasRef}
        aria-hidden
        className={`pointer-events-none absolute inset-0 h-full w-full ${xr8Runtime ? 'block' : 'hidden'}`}
      />

      {/* 2) 3D AR 씬 */}
      {phase === 'main' && profile && (
        <ARScene
          key={profile.id}
          profile={profile}
          mode={mode}
          resetSignal={resetSignal}
          command={command}
          isSleeping={pet.isSleeping}
          xrSession={xrSession}
          xr8Runtime={xr8Runtime}
          stats={pet.stats}
          xrReplaceSignal={xrReplaceSignal}
          onXRPlacedChange={handleXRPlacedChange}
          onXRSurfaceFound={setXrSurfaceFound}
          handsEnabled={handsEnabled}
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
          onCall={handleCall}
          handsAvailable={mode === 'camera' || Boolean(xr8Runtime)}
          handsEnabled={handsEnabled}
          handStatus={handStatus}
          onToggleHands={handleToggleHands}
          placingProp={placingProp}
          hasBed={Boolean(arProps.bed)}
          hasBowl={Boolean(arProps.bowl)}
          onPlaceProp={handlePlaceProp}
          onCommitProp={handleCommitProp}
          onCancelProp={handleCancelProp}
          onClearProps={handleClearProps}
          onWake={handleWake}
          realAR={realAR}
          realARPreparing={realARPreparing}
          xrActive={inXR}
          arTracking={xr8Runtime ? arTracking : 'normal'}
          usingXR8={xr8Runtime !== null}
          xrPlaced={xrPlaced}
          xrSurfaceFound={xrSurfaceFound}
          onRealAR={handleRealAR}
          onXRReplace={handleXRReplace}
          onXRExit={handleXRExit}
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

      {/* 포토카드 미리보기 · 저장 · 공유 */}
      {cardPhoto && (
        <PhotoCardSheet photo={cardPhoto} info={cardInfo} intent={cardIntent} onClose={closePhotoCard} onToast={showToast} />
      )}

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
