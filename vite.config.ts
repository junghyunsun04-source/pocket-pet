import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';

/**
 * 모바일(특히 iOS Safari)에서 카메라(getUserMedia)와 자이로센서는
 * HTTPS(보안 컨텍스트)에서만 동작합니다.
 * 같은 Wi-Fi의 아이폰에서 테스트하려면 `npm run dev:host` 실행 후
 * https://<PC의 IP>:5173 으로 접속하세요. (자체 서명 인증서 경고 → "웹사이트 방문" 선택)
 */
export default defineConfig({
  // 상대 경로로 빌드 → 도메인 루트든 하위 폴더든 어디에 올려도 동작
  base: './',
  plugins: [react(), basicSsl()],
  server: {
    host: true,
    port: 5173,
  },
  preview: {
    host: true,
    port: 4173,
  },
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 2000,
  },
});
