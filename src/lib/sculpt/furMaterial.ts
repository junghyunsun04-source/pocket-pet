import * as THREE from 'three';

/**
 * 셸(Shell) 털 렌더링
 *  같은 몸 메시를 법선 방향으로 조금씩 부풀린 "껍질"을 여러 장 겹쳐 그리고,
 *  각 껍질에서 털 가닥 단면만 남기고 나머지는 잘라 냄 → 실제로 털이 난 것처럼 보송한 표면.
 *  - 털 패턴은 기본 자세 좌표(restPosition)로 계산 → 걷거나 숨쉬어도 털이 피부에 붙어 다님
 *  - 뿌리는 어둡고 끝은 밝게 → 털 사이 그림자(자기 그림자) 표현
 *  - furMask 로 부위별 털 길이 조절 (눈·코 주변 0, 꼬리·목둘레 풍성)
 *  - 스키닝 후에 부풀리므로 뼈 애니메이션과 그대로 맞물림
 *  - 화면에서 털 가닥이 한 픽셀보다 가늘어지면(멀리 있거나 작게 보일 때) 가닥 무늬 대신
 *    평균 밀도로 부드럽게 바꿔서, TV 노이즈처럼 자글자글해 보이지 않게 함
 */

/** 털 셸만 그리는 레이어 (ContactShadows 깊이 렌더에서 제외해 성능 절약) */
export const FUR_LAYER = 3;

export interface FurOptions {
  /** 이 셸의 높이 (0~1, 1 이 털 끝) */
  shell: number;
  /** 털 최대 길이 (모델 단위) */
  length: number;
  /** 털 가닥 밀도 (1/간격) */
  density: number;
  /** 털이 아래로 처지는 정도 */
  droop?: number;
}

export function createFurShellMaterial({ shell, length, density, droop = 0.35 }: FurOptions): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0,
  });
  // 반투명 블렌딩: 안쪽 셸부터 차례로 겹쳐 그려 부드러운 털 (alphaToCoverage 는 폰에서 점점이 깨져 보여 사용 안 함)
  mat.transparent = true;
  mat.depthWrite = false;
  mat.userData.shell = shell;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uShell = { value: shell };
    shader.uniforms.uFurLen = { value: length };
    shader.uniforms.uDensity = { value: density };
    shader.uniforms.uDroop = { value: droop };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float furMask;
        attribute vec3 restPosition;
        uniform float uShell;
        uniform float uFurLen;
        uniform float uDroop;
        varying vec3 vFurPos;
        varying vec3 vFurN;
        varying float vFurMask;`,
      )
      .replace(
        '#include <skinning_vertex>',
        `#include <skinning_vertex>
        vFurPos = restPosition;
        vFurN = normal;
        vFurMask = furMask;
        float furH = uShell * uFurLen * furMask;
        transformed += normalize(objectNormal) * furH;
        transformed.y -= uShell * uShell * uFurLen * uDroop * furMask;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uShell;
        uniform float uDensity;
        varying vec3 vFurPos;
        varying vec3 vFurN;
        varying float vFurMask;
        float furHash(vec3 p) {
          p = fract(p * 0.3183099 + 0.1);
          p *= 17.0;
          return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          if (vFurMask < 0.03) discard;
          vec3 fn = normalize(vFurN);
          // 털 가닥 = 피부 법선 방향의 가는 원기둥 (접평면 거리 + 반 칸 어긋난 두 격자)
          float a = 0.0;
          for (int g = 0; g < 2; g++) {
            vec3 q = vFurPos * uDensity + float(g) * vec3(0.5, 0.37, 0.71);
            vec3 cell = floor(q);
            float rnd = furHash(cell + float(g) * 31.0);
            vec3 jitter = vec3(rnd, fract(rnd * 7.31), fract(rnd * 13.7)) - 0.5;
            vec3 f = fract(q) - 0.5 - jitter * 0.35;
            f -= dot(f, fn) * fn;
            float strandLen = 0.65 + 0.35 * rnd;
            float h = uShell / strandLen;
            if (h <= 1.0) {
              float radius = 0.5 * (1.0 - h * 0.7);
              a = max(a, 1.0 - smoothstep(radius - 0.26, radius, length(f)));
            }
          }
          // 화면상 털 가닥 간격(픽셀) — 1~2픽셀보다 촘촘하면 가닥 대신 평균 덮임 정도로 (안티에일리어싱)
          float cellsPerPixel = length(fwidth(vFurPos)) * uDensity;
          float lod = smoothstep(0.22, 0.8, cellsPerPixel);
          float avgCover = 0.62 * (1.0 - uShell * 0.8);
          a = mix(a, avgCover, lod);
          // 바깥 셸일수록 옅게 → 실루엣이 부드러운 솜털처럼
          a *= mix(0.92, 0.32, uShell) * smoothstep(0.03, 0.3, vFurMask);
          if (a < 0.008) discard;
          diffuseColor.a = a;
          // 뿌리는 살짝 어둡게, 끝은 살짝 밝게 (털 사이 그림자)
          diffuseColor.rgb *= mix(0.9, 1.02, uShell);
        }`,
      );
  };
  // 모든 셸이 같은 셰이더 프로그램을 공유하도록 (uniform 값만 다름)
  mat.customProgramCacheKey = () => 'pocketpet-fur-shell-v3';
  return mat;
}
