import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';

/**
 * iOS Safari 는 viewport 의 user-scalable=no 를 무시하므로
 * 핀치 제스처로 페이지 전체가 확대되는 것을 직접 막습니다.
 * (3D 캔버스의 두 손가락 핀치는 Pointer Events 로 처리하므로 영향 없음)
 */
const preventGesture = (e: Event) => e.preventDefault();
document.addEventListener('gesturestart', preventGesture, { passive: false });
document.addEventListener('gesturechange', preventGesture, { passive: false });
document.addEventListener('gestureend', preventGesture, { passive: false });

// 더블탭 확대는 index.css 의 body { touch-action: manipulation } 으로 차단합니다.
// (touchend 를 preventDefault 하는 방식은 버튼 연타 클릭을 삼켜 버려 사용하지 않음)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
