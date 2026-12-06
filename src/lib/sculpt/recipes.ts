import type { SculptRecipe } from './sculpt';
import { DOG_RECIPE } from './dogRecipe';
import { CAT_RECIPE } from './catRecipe';

/** 조각 모델 키 → 레시피 (메인 스레드·워커 공용) */
export const SCULPT_RECIPES: Record<string, SculptRecipe> = {
  'shiba-v1': DOG_RECIPE,
  'cheese-cat-v1': CAT_RECIPE,
};
