import { useEffect, useRef } from 'react';
import { realLight } from '../lib/realLight';

interface CameraBackgroundProps {
  stream: MediaStream | null;
  /** false면 영상을 숨김 (스튜디오 모드) */
  visible: boolean;
  /** 전면 카메라일 때 거울처럼 좌우 반전 */
  mirrored?: boolean;
}

/**
 * 후면 카메라 영상을 화면 전체에 깔아 주는 배경 레이어.
 *
 * iOS Safari 필수 처리
 *  - playsInline : 이게 없으면 영상이 강제로 전체화면 플레이어로 열림
 *  - muted       : 음소거여야 사용자 제스처 없이 autoplay 허용
 *  - autoPlay    : 스트림 연결 즉시 재생
 *  - React는 muted 속성을 DOM attribute로 반영하지 않는 버그가 있어 ref로 직접 지정
 */
export function CameraBackground({ stream, visible, mirrored = false }: CameraBackgroundProps) {
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
    video.setAttribute('muted', '');

    if (video.srcObject !== stream) {
      video.srcObject = stream;
    }

    if (stream) {
      const tryPlay = () => {
        const p = video.play();
        if (p && typeof p.catch === 'function') {
          p.catch(() => {
            /* 저전력 모드 등에서 거부되면 다음 사용자 터치 때 재시도 */
          });
        }
      };
      tryPlay();

      // iOS: 앱 전환 후 돌아오면 영상이 멈춰 있는 경우가 있어 재생 재시도
      const onVisible = () => {
        if (document.visibilityState === 'visible') tryPlay();
      };
      const onTouch = () => {
        if (video.paused) tryPlay();
      };
      document.addEventListener('visibilitychange', onVisible);
      window.addEventListener('pointerdown', onTouch, { passive: true });
      return () => {
        document.removeEventListener('visibilitychange', onVisible);
        window.removeEventListener('pointerdown', onTouch);
      };
    }

    return undefined;
  }, [stream]);

  // 현실 조명 분석용으로 영상 등록 (보이는 동안만)
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !visible || !stream) return undefined;
    realLight.video = video;
    return () => {
      if (realLight.video === video) realLight.video = null;
    };
  }, [visible, stream]);

  return (
    <div
      aria-hidden
      className={`pointer-events-none absolute inset-0 bg-black transition-opacity duration-500 ${
        visible && stream ? 'opacity-100' : 'opacity-0'
      }`}
    >
      <video
        ref={videoRef}
        playsInline
        muted
        autoPlay
        disablePictureInPicture
        controls={false}
        className={`h-full w-full object-cover ${mirrored ? '-scale-x-100' : ''}`}
      />
      {/* 상·하단에 은은한 비네팅을 깔아 UI 가독성 확보 */}
      <div className="absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-black/35 to-transparent" />
      <div className="absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-black/35 to-transparent" />
    </div>
  );
}
