import { buildSculpt, hasSculpt, storeSculpt, type SculptArrays } from './sculpt';
import { SCULPT_RECIPES } from './recipes';

/**
 * 조각 모델을 백그라운드(워커)에서 미리 만들어 둠.
 * 워커를 못 쓰는 환경이면 화면이 한가할 때 메인 스레드에서 만듦.
 */
const pending = new Map<string, Promise<void>>();
let worker: Worker | null = null;
const resolvers = new Map<string, () => void>();

function getWorker(): Worker | null {
  if (worker) return worker;
  try {
    worker = new Worker(new URL('./sculptWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<{ key: string; arrays?: SculptArrays; error?: string }>) => {
      const { key, arrays } = e.data;
      const recipe = SCULPT_RECIPES[key];
      if (arrays && recipe) storeSculpt(key, arrays, recipe);
      else if (recipe) buildSculpt(key, recipe); // 워커 실패 → 직접
      resolvers.get(key)?.();
      resolvers.delete(key);
    };
    worker.onerror = () => {
      // 워커 자체가 안 뜨면 남은 요청을 메인 스레드에서 처리
      resolvers.forEach((resolve, key) => {
        const recipe = SCULPT_RECIPES[key];
        if (recipe) buildSculpt(key, recipe);
        resolve();
      });
      resolvers.clear();
      worker = null;
    };
    return worker;
  } catch {
    return null;
  }
}

export function prewarmSculpt(key: string): Promise<void> {
  if (hasSculpt(key)) return Promise.resolve();
  const existing = pending.get(key);
  if (existing) return existing;
  const p = new Promise<void>((resolve) => {
    const recipe = SCULPT_RECIPES[key];
    if (!recipe) {
      resolve();
      return;
    }
    const w = getWorker();
    if (w) {
      resolvers.set(key, resolve);
      w.postMessage({ key });
    } else {
      const run = () => {
        buildSculpt(key, recipe);
        resolve();
      };
      const ric = (window as Window & { requestIdleCallback?: (cb: () => void) => void }).requestIdleCallback;
      if (ric) ric(run);
      else window.setTimeout(run, 50);
    }
  });
  pending.set(key, p);
  return p;
}
