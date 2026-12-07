// 8th Wall 엔진 바이너리(SLAM 포함)를 public/external/xr 로 복사합니다.
// 엔진은 자기 script 경로 기준으로 xr-slam.js / resources/* 를 불러오므로 폴더 구조를 그대로 유지해야 합니다.
// 라이선스: node_modules/@8thwall/engine-binary/LICENSE (Niantic Spatial XR Engine License, 원본 그대로 배포만 허용)
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'node_modules', '@8thwall', 'engine-binary', 'dist');
const dest = join(root, 'public', 'external', 'xr');

if (!existsSync(src)) {
  console.warn('[copy-xr8] @8thwall/engine-binary 가 설치되어 있지 않아 건너뜁니다. (npm install 후 다시 실행)');
  process.exit(0);
}

const files = [
  'xr.js',
  'xr-slam.js',
  'LICENSE',
  'resources/media-worker.js',
  'resources/powered-by.svg',
  'resources/dom-tablet-frame.glb',
  'resources/dom-tablet-button.glb',
];

mkdirSync(join(dest, 'resources'), { recursive: true });
for (const f of files) {
  cpSync(join(src, f), join(dest, f));
}
console.log(`[copy-xr8] 8th Wall 엔진 ${files.length}개 파일 복사 완료 → public/external/xr`);

// MediaPipe 손 인식 WASM (손 가림·손 내밀기·손으로 쓰다듬기) → public/external/mediapipe
const mpSrc = join(root, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm');
const mpDest = join(root, 'public', 'external', 'mediapipe');
if (existsSync(mpSrc)) {
  mkdirSync(mpDest, { recursive: true });
  for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm', 'vision_wasm_nosimd_internal.js', 'vision_wasm_nosimd_internal.wasm']) {
    cpSync(join(mpSrc, f), join(mpDest, f));
  }
  console.log('[copy-xr8] MediaPipe 손 인식 WASM 복사 완료 → public/external/mediapipe');
}
