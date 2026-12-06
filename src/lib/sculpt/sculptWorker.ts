/// <reference lib="webworker" />
import { computeSculptArrays } from './sculpt';
import { SCULPT_RECIPES } from './recipes';

/**
 * 조각 메시 생성 워커 — 1초 가까이 걸리는 계산을 화면과 분리해서
 * 앱이 멈칫하지 않게 함
 */
self.onmessage = (e: MessageEvent<{ key: string }>) => {
  const { key } = e.data;
  const recipe = SCULPT_RECIPES[key];
  if (!recipe) {
    (self as unknown as Worker).postMessage({ key, error: 'unknown' });
    return;
  }
  try {
    const a = computeSculptArrays(recipe);
    (self as unknown as Worker).postMessage({ key, arrays: a }, [
      a.positions.buffer,
      a.normals.buffer,
      a.colors.buffer,
      a.furMask.buffer,
      a.skinIndex.buffer,
      a.skinWeight.buffer,
      a.indices.buffer,
    ]);
  } catch (err) {
    (self as unknown as Worker).postMessage({ key, error: String(err) });
  }
};
