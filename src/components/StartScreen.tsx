import { Hand, Loader2, Scan, Sprout } from 'lucide-react';
import { josa } from '../lib/josa';

interface StartScreenProps {
  /**
   * ⚠️ 이 콜백은 반드시 버튼 onClick 에서 "동기적으로" 호출되어야 합니다.
   * iOS 13+ 의 DeviceOrientationEvent.requestPermission() 은
   * 사용자 제스처(클릭) 컨텍스트 안에서만 허용되기 때문입니다.
   */
  onStart: () => void;
  loading: boolean;
  petName?: string;
}

const ACCENT = '#F2703B';

const FEATURES = [
  { icon: Scan, title: '내 방 바닥 위에', desc: '실제 공간을 인식해 바닥과 책상 위를 걸어 다녀요' },
  { icon: Hand, title: '손으로 교감', desc: '손을 내밀면 다가오고, 쓰다듬으면 좋아해요' },
  { icon: Sprout, title: '매일 함께 자라요', desc: '밥·놀이·잠, 시간이 흐르는 진짜 일상' },
];

export function StartScreen({ onStart, loading, petName }: StartScreenProps) {
  return (
    <div className="absolute inset-0 z-30 flex flex-col overflow-hidden bg-white">
      <div className="relative mx-auto flex h-full w-full max-w-md flex-col px-6 pb-[max(24px,env(safe-area-inset-bottom))] pt-[max(40px,env(safe-area-inset-top))]">
        {/* 히어로 */}
        <div className="relative overflow-hidden rounded-[28px] bg-[#F7F1EC]">
          <img
            src={`${import.meta.env.BASE_URL}hero.jpg`}
            alt=""
            className="aspect-[4/3.4] w-full object-cover"
            onError={(e) => {
              (e.target as HTMLImageElement).style.visibility = 'hidden';
            }}
          />
          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/35 to-transparent px-5 pb-4 pt-10">
            <p className="text-[13px] font-medium text-white/85">Pocket Pet</p>
          </div>
        </div>

        <div className="mt-7">
          <h1 className="text-[28px] font-bold leading-tight tracking-[-0.02em] text-[#191F28]">
            {petName ? (
              <>
                {josa(petName, '이/가')}
                <br />
                기다리고 있어요
              </>
            ) : (
              <>
                내 방에 사는
                <br />
                작은 강아지 한 마리
              </>
            )}
          </h1>
          <p className="mt-2 text-[15px] leading-relaxed text-[#6B7684]">설치 없이, 카메라만 켜면 바로 만날 수 있어요.</p>
        </div>

        <ul className="mt-6 flex-1 space-y-4">
          {FEATURES.map(({ icon: Icon, title, desc }) => (
            <li key={title} className="flex items-start gap-3.5">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#F2F4F6]">
                <Icon className="h-5 w-5 text-[#191F28]" strokeWidth={2} />
              </span>
              <span className="min-w-0 pt-0.5">
                <span className="block text-[15px] font-semibold text-[#191F28]">{title}</span>
                <span className="block text-[13px] leading-snug text-[#8B95A1]">{desc}</span>
              </span>
            </li>
          ))}
        </ul>

        <button
          type="button"
          onClick={onStart}
          disabled={loading}
          aria-label="AR 카메라 시작하기"
          className="mt-6 flex h-14 w-full items-center justify-center gap-2 rounded-2xl text-[17px] font-semibold text-white transition active:scale-[0.98] disabled:opacity-80"
          style={{ background: ACCENT }}
        >
          {loading ? (
            <>
              <Loader2 className="h-5 w-5 animate-spin" />
              카메라 준비 중
            </>
          ) : (
            '시작하기'
          )}
        </button>
        <p className="mt-3 text-center text-[12px] leading-relaxed text-[#8B95A1]">
          카메라와 동작 센서 권한을 요청해요. 허용하지 않아도 3D 방에서 즐길 수 있어요.
        </p>
      </div>
    </div>
  );
}
