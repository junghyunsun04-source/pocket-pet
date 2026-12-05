import { Camera, Loader2, PawPrint, Smartphone, Sparkles, Sofa } from 'lucide-react';
import { josa } from '../lib/josa';

interface StartScreenProps {
  /**
   * ⚠️ 이 콜백은 반드시 버튼 onClick 에서 "동기적으로" 호출되어야 합니다.
   * iOS 13+ 의 DeviceOrientationEvent.requestPermission() 은
   * 사용자 제스처 핸들러 안에서만 권한 팝업을 띄울 수 있기 때문입니다.
   */
  onStart: () => void;
  loading: boolean;
  /** 이미 펫이 있으면 이름을 보여 줌 */
  petName?: string;
}

const FEATURES = [
  { icon: Camera, text: '카메라로 우리 집 바닥에 펫 소환' },
  { icon: Smartphone, text: '폰을 기울이면 입체적으로 반응' },
  { icon: Sofa, text: '카메라가 없어도 파스텔 스튜디오에서 OK' },
];

export function StartScreen({ onStart, loading, petName }: StartScreenProps) {
  return (
    <div className="absolute inset-0 z-30 flex flex-col overflow-hidden bg-gradient-to-b from-[#FFF3F6] via-[#FFEFE6] to-[#F3ECFF]">
      {/* 배경 장식 블롭 */}
      <div className="pointer-events-none absolute -left-24 -top-24 h-72 w-72 rounded-full bg-pet-pink/40 blur-3xl" />
      <div className="pointer-events-none absolute -right-20 top-1/3 h-64 w-64 rounded-full bg-pet-lavender/50 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-24 left-1/4 h-72 w-72 rounded-full bg-pet-mint/50 blur-3xl" />

      <div className="relative mx-auto flex h-full w-full max-w-md flex-col px-7 pb-[max(28px,env(safe-area-inset-bottom))] pt-[max(48px,env(safe-area-inset-top))]">
        <div className="flex flex-1 flex-col items-center justify-center text-center">
          <div className="animate-floaty">
            <div className="relative flex h-28 w-28 items-center justify-center rounded-[36px] bg-gradient-to-br from-pet-peach to-pet-coral shadow-glow">
              <PawPrint className="h-14 w-14 text-white" strokeWidth={2.4} />
              <Sparkles className="absolute -right-3 -top-3 h-8 w-8 text-[#FFC94D]" strokeWidth={2.2} />
            </div>
          </div>

          <h1 className="mt-8 text-[40px] font-extrabold leading-none tracking-tight text-pet-ink">포켓 펫</h1>
          <p className="mt-2 text-sm font-semibold uppercase tracking-[0.3em] text-pet-coral">Pocket Pet</p>
          <p className="mt-5 text-[15px] leading-relaxed text-pet-ink/70">
            {petName ? (
              <>
                <span className="font-bold text-pet-ink">{petName}</span>
                {josa(petName, '이/가').slice(petName.length)} 기다리고 있어요!
                <br />
                카메라를 켜고 다시 만나 볼까요?
              </>
            ) : (
              <>
                설치 없이 바로 만나는
                <br />
                나만의 3D AR 강아지 · 고양이
              </>
            )}
          </p>

          <ul className="mt-8 w-full space-y-2.5">
            {FEATURES.map(({ icon: Icon, text }, i) => (
              <li
                key={text}
                className="flex animate-fade-up items-center gap-3 rounded-2xl bg-white/70 px-4 py-3 text-left text-sm font-medium text-pet-ink/80 shadow-sm backdrop-blur"
                style={{ animationDelay: `${0.1 + i * 0.08}s` }}
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-pet-peach/60">
                  <Icon className="h-4 w-4 text-pet-coral" strokeWidth={2.4} />
                </span>
                {text}
              </li>
            ))}
          </ul>
        </div>

        <button
          type="button"
          onClick={onStart}
          disabled={loading}
          className="mt-6 flex h-16 w-full items-center justify-center gap-2 rounded-[22px] bg-gradient-to-r from-pet-coral to-[#FF7AA2] text-[17px] font-bold text-white shadow-glow transition active:scale-[0.97] disabled:opacity-80"
        >
          {loading ? (
            <>
              <Loader2 className="h-5 w-5 animate-spin" />
              카메라 준비 중…
            </>
          ) : (
            <>
              <Camera className="h-5 w-5" strokeWidth={2.4} />
              AR 카메라 시작하기
            </>
          )}
        </button>
        <p className="mt-3 text-center text-[11.5px] leading-relaxed text-pet-ink/45">
          카메라 · 동작(자이로) 권한을 요청해요. 거부해도 스튜디오 모드로 즐길 수 있어요.
        </p>
      </div>
    </div>
  );
}
