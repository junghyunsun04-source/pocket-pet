import { useEffect, useRef, useState } from 'react';
import { Download, Loader2, Share2, X } from 'lucide-react';
import type { CapturedPhoto } from '../lib/photoCapture';
import { CARD_THEMES, canvasToBlob, renderPhotoCard, type CardInfo, type CardTheme } from '../lib/photoCard';
import { sound } from '../utils/sound';

/**
 * 포토카드 미리보기 시트
 *  - 테마(크림·체리·라벤더·민트) 바꾸기
 *  - 공유하기: 사진 파일째로 공유 시트 (아이폰은 여기서 "이미지 저장" → 사진첩)
 *  - 저장하기: 파일로 내려받기
 *  ⚠️ 사파리는 공유를 "누른 그 순간"에만 허용하므로, 카드 이미지를 미리 만들어 두고 버튼에서 바로 공유
 */
interface Props {
  photo: CapturedPhoto | null;
  info: CardInfo | null;
  /** 공유 버튼으로 열었는지 (공유 버튼 강조) */
  intent: 'save' | 'share';
  onClose: () => void;
  onToast: (msg: string) => void;
}

const THEME_KEY = 'pocket-pet:card-theme';
const APP_URL = 'https://junghyunsun04-source.github.io/pocket-pet/';

export function PhotoCardSheet({ photo, info, intent, onClose, onToast }: Props) {
  const [theme, setTheme] = useState<CardTheme>(() => {
    try {
      const t = localStorage.getItem(THEME_KEY) as CardTheme | null;
      return t && t in CARD_THEMES ? t : 'cream';
    } catch {
      return 'cream';
    }
  });
  const [url, setUrl] = useState<string | null>(null);
  const fileRef = useRef<File | null>(null);
  const [busy, setBusy] = useState(true);

  useEffect(() => {
    if (!photo || !info) return undefined;
    let cancelled = false;
    let made: string | null = null;
    setBusy(true);
    void (async () => {
      const card = await renderPhotoCard(photo, info, theme);
      const blob = await canvasToBlob(card);
      if (cancelled || !blob) return;
      const d = info.date;
      const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
      fileRef.current = new File([blob], `pocketpet-${info.name}-${stamp}.jpg`, { type: 'image/jpeg' });
      made = URL.createObjectURL(blob);
      setUrl(made);
      setBusy(false);
    })();
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      /* 무시 */
    }
    return () => {
      cancelled = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [photo, info, theme]);

  if (!photo || !info) return null;

  const save = () => {
    const f = fileRef.current;
    if (!f || !url) return;
    sound.tap();
    const a = document.createElement('a');
    a.href = url;
    a.download = f.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    onToast('포토카드를 저장했어요');
  };

  const share = async () => {
    const f = fileRef.current;
    if (!f) return;
    sound.tap();
    const text = `${info.name}의 오늘 💛 #포켓펫`;
    try {
      if (navigator.canShare?.({ files: [f] })) {
        await navigator.share({ files: [f], text });
        return;
      }
      if (navigator.share) {
        await navigator.share({ title: 'Pocket Pet', text, url: APP_URL });
        return;
      }
      await navigator.clipboard?.writeText(`${text} ${APP_URL}`);
      onToast('링크를 복사했어요. 사진은 저장해서 함께 보내 주세요');
      save();
    } catch (e) {
      if ((e as DOMException)?.name !== 'AbortError') onToast('공유를 열 수 없어 저장했어요');
      if ((e as DOMException)?.name !== 'AbortError') save();
    }
  };

  return (
    <div className="absolute inset-0 z-50 flex flex-col bg-pet-ink/55 backdrop-blur-md" onClick={onClose}>
      <div
        className="mt-auto flex max-h-full flex-col items-center px-5 pb-[max(16px,env(safe-area-inset-bottom))] pt-[max(16px,env(safe-area-inset-top))]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex w-full max-w-sm items-center justify-between">
          <p className="text-[15px] font-extrabold text-white">오늘의 포토카드</p>
          <button type="button" onClick={onClose} className="flex h-9 w-9 items-center justify-center rounded-full bg-white/20 text-white" aria-label="닫기">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div
          className="relative aspect-[3/4] min-h-0 overflow-hidden rounded-[22px] bg-white/30 shadow-2xl"
          style={{ height: 'min(58dvh, calc((min(100vw, 24rem) - 40px) * 4 / 3))' }}
        >
          {url && <img src={url} alt={`${info.name} 포토카드`} className="h-full w-full object-contain" />}
          {busy && (
            <div className="absolute inset-0 flex items-center justify-center">
              <Loader2 className="h-8 w-8 animate-spin text-white" />
            </div>
          )}
        </div>

        <div className="mt-4 flex gap-2">
          {(Object.keys(CARD_THEMES) as CardTheme[]).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => {
                sound.tap();
                setTheme(k);
              }}
              className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-bold transition ${
                theme === k ? 'bg-white text-pet-ink' : 'bg-white/20 text-white'
              }`}
            >
              <span className="h-3.5 w-3.5 rounded-full ring-1 ring-black/10" style={{ background: CARD_THEMES[k].accent }} />
              {CARD_THEMES[k].label}
            </button>
          ))}
        </div>

        <div className="mt-4 grid w-full max-w-sm grid-cols-2 gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={save}
            className={`flex h-13 items-center justify-center gap-2 rounded-[18px] py-3.5 text-[15px] font-bold transition active:scale-[0.97] disabled:opacity-50 ${
              intent === 'save' ? 'bg-gradient-to-r from-pet-coral to-[#FF7AA2] text-white shadow-glow' : 'bg-white text-pet-ink'
            }`}
          >
            <Download className="h-5 w-5" />
            저장하기
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void share()}
            className={`flex h-13 items-center justify-center gap-2 rounded-[18px] py-3.5 text-[15px] font-bold transition active:scale-[0.97] disabled:opacity-50 ${
              intent === 'share' ? 'bg-gradient-to-r from-pet-coral to-[#FF7AA2] text-white shadow-glow' : 'bg-white text-pet-ink'
            }`}
          >
            <Share2 className="h-5 w-5" />
            공유하기
          </button>
        </div>
        <p className="mt-2 text-center text-[11px] text-white/70">아이폰은 공유하기 → ‘이미지 저장’을 누르면 사진첩에 저장돼요</p>
      </div>
    </div>
  );
}
