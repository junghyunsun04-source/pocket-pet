import { useCallback, useEffect, useRef, useState } from 'react';
import type { CameraStatus } from '../types/pet';

/** 요구사항에 명시된 후면 카메라 제약 조건 */
const REAR_CAMERA_CONSTRAINTS: MediaStreamConstraints = {
  video: {
    facingMode: { ideal: 'environment' },
    width: { ideal: 1920 },
    height: { ideal: 1080 },
  },
  audio: false,
};

export interface CameraStreamApi {
  stream: MediaStream | null;
  status: CameraStatus;
  /** 전면(셀피) 카메라가 잡힌 경우 좌우 반전 표시용 */
  isFrontFacing: boolean;
  /** 카메라 시작. 최종 상태 반환 ('active'가 아니면 스튜디오 모드로 폴백) */
  start: () => Promise<CameraStatus>;
  /** 카메라 끄기 (트랙 완전 해제 → 아이폰 상단 초록 점 꺼짐) */
  stop: () => void;
}

function stopTracks(stream: MediaStream | null): void {
  stream?.getTracks().forEach((track) => {
    try {
      track.stop();
    } catch {
      /* noop */
    }
  });
}

function classifyError(error: unknown): CameraStatus {
  const name = error instanceof DOMException || error instanceof Error ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
    return 'denied';
  }
  return 'unavailable';
}

export function useCameraStream(): CameraStreamApi {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [status, setStatus] = useState<CameraStatus>('idle');
  const [isFrontFacing, setIsFrontFacing] = useState(false);
  const streamRef = useRef<MediaStream | null>(null);
  const requestIdRef = useRef(0);

  const stop = useCallback(() => {
    requestIdRef.current += 1; // 진행 중인 요청 무효화
    stopTracks(streamRef.current);
    streamRef.current = null;
    setStream(null);
    setStatus('off');
  }, []);

  const start = useCallback(async (): Promise<CameraStatus> => {
    const requestId = ++requestIdRef.current;

    // 카메라 API 자체가 없는 경우 (http 접속, 구형 브라우저, 인앱 브라우저 일부)
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function' ||
      (typeof window !== 'undefined' && window.isSecureContext === false)
    ) {
      setStatus('unavailable');
      return 'unavailable';
    }

    setStatus('requesting');

    let nextStream: MediaStream | null = null;
    try {
      nextStream = await navigator.mediaDevices.getUserMedia(REAR_CAMERA_CONSTRAINTS);
    } catch (error) {
      const kind = classifyError(error);
      // 해상도 제약이 맞지 않는 PC 웹캠 등은 기본값으로 한 번 더 시도
      if (kind === 'unavailable') {
        try {
          nextStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        } catch (retryError) {
          const retryKind = classifyError(retryError);
          if (requestId === requestIdRef.current) setStatus(retryKind);
          return retryKind;
        }
      } else {
        if (requestId === requestIdRef.current) setStatus(kind);
        return kind;
      }
    }

    // 요청 도중 사용자가 카메라를 꺼 버렸다면 방금 얻은 스트림은 즉시 해제
    if (requestId !== requestIdRef.current) {
      stopTracks(nextStream);
      return 'off';
    }

    stopTracks(streamRef.current);
    streamRef.current = nextStream;

    const track = nextStream.getVideoTracks()[0];
    const facing = track?.getSettings?.().facingMode;
    setIsFrontFacing(facing === 'user');

    // 다른 앱이 카메라를 가져가는 등 트랙이 끝나면 스튜디오로 폴백
    track?.addEventListener('ended', () => {
      if (streamRef.current === nextStream) {
        streamRef.current = null;
        setStream(null);
        setStatus('unavailable');
      }
    });

    setStream(nextStream);
    setStatus('active');
    return 'active';
  }, []);

  // 언마운트 시 카메라 해제
  useEffect(() => {
    return () => {
      stopTracks(streamRef.current);
      streamRef.current = null;
    };
  }, []);

  return { stream, status, isFrontFacing, start, stop };
}
