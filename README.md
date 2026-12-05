# 포켓 펫 (Pocket Pet) — 2단계 + 실제 공간 AR + 자율 행동

아이폰 Safari · 안드로이드 Chrome에서 설치 없이 바로 실행되는 3D AR 강아지·고양이 다마고치 웹앱.

- **1단계**: 기본 구조 + 후면 카메라 AR + 고퀄리티 3D 씬 + 온보딩
- **2단계**: 3대 스탯 & 실시간 시간 경과 · 수면 · 자동 성격 칭호 · 3D 교감 액션(쓰다듬기/간식/놀기) · 합성 사운드 · 글래스 UI

## 1. 설치 & 실행

```bash
npm install
npm run dev          # PC: https://localhost:5173
npm run dev:host     # 같은 Wi-Fi의 휴대폰에서 접속: https://<PC의 IP>:5173
npm run build        # 배포용 빌드 (dist/)
npm run preview      # 빌드 결과 미리보기
```

> ⚠️ **휴대폰 카메라·자이로는 HTTPS에서만 동작합니다.**
> 개발 서버는 `@vitejs/plugin-basic-ssl`로 자체 서명 HTTPS를 켜 둡니다.
> 아이폰에서 "이 연결은 비공개 연결이 아닙니다"가 뜨면 **세부사항 보기 → 이 웹 사이트 방문**을 누르세요.
> Vercel / Netlify / Cloudflare Pages 등에 `dist/`를 올리면 HTTPS가 자동 적용되어 가장 편합니다.

## 2. 폴더 구조

```
src/
├─ main.tsx  index.css  App.tsx            # App: 화면 단계, 권한, 교감 명령, 토스트
├─ types/pet.ts                            # 타입·상수 (스탯 변화량, 액션 효과, 애니메이션 드라이버)
├─ lib/
│  ├─ storage.ts                           # 프로필 · 펫 상태 · 음소거 localStorage
│  ├─ petSimulation.ts        ★2단계       # 시간 경과 계산, 수면 판정, 칭호, 기분 메시지 (순수 함수)
│  ├─ orientation.ts                       # iOS 자이로 권한 + 기울기 스토어
│  └─ josa.ts                 ★2단계       # 이름 뒤 조사(이/가) 자동 처리
├─ hooks/
│  ├─ useCameraStream.ts                   # 후면 카메라 + 폴백
│  ├─ usePetState.ts          ★2단계       # 3대 스탯 · lastUpdatedAt · 양육 로그 · 수면
│  └─ usePetGestures.ts       ★2단계       # 쓰다듬기(Raycast) · 꾹 눌러 옮기기 · 핀치/회전
├─ utils/sound.ts             ★2단계       # Web Audio 합성 효과음 + 음소거
└─ components/
   ├─ StartScreen.tsx  Onboarding.tsx  CameraBackground.tsx  StudioBackground.tsx  SafeBoundary.tsx
   ├─ ARScene.tsx                          # Canvas · 조명 · 환경맵 · 접지 그림자 · 자이로 패럴랙스
   ├─ PetActor.tsx            ★2단계       # 행동 상태머신 (idle / 간식 / 놀이 / 수면)
   ├─ PetModel.tsx                         # 프로시저럴 강아지·고양이 + 포즈 드라이버(수면/반달눈/달리기/냠냠)
   ├─ Particles.tsx           ★2단계       # 3D 하트 · 반짝이 · Zzz 파티클 풀
   ├─ PlayProps.tsx           ★2단계       # 뼈다귀/생선 간식, 테니스공/털실 공
   └─ HUD.tsx                              # 글래스모피즘 이름표·칭호·게이지 + 플로팅 버튼 4개
```

## 3. 다마고치 규칙

| 상태 | 포만감 | 행복도 | 에너지 |
| --- | --- | --- | --- |
| 깨어 있을 때 (1시간당) | −5 | −4 | −3 |
| 자는 동안 (1시간당) | −3 | −1.5 | **+12** (푹 자면 회복) |
| 간식 1회 | +28 | +6 | +3 |
| 놀기 1회 | −4 | +20 | −8 |
| 쓰다듬기 (문지르기 1단위) | — | +2.5 | — |

- 앱을 다시 켜면 `lastUpdatedAt` 이후 경과 시간을 5분 단위로 나눠 낮/밤·수면을 반영해 계산합니다 (최대 14일).
- 포만감이 20 이하면 행복도가 1.5배 빨리 떨어집니다.
- **수면**: 기기 시각 23시~6시 또는 에너지 20 이하 → 바닥에 웅크려 눈 감고 Zzz.
  깨우기 버튼이나 쓰다듬기로 깨우면 밤엔 30분, 피곤할 땐 15분 동안 깨어 있고, 그동안 놀아 주면 계속 연장됩니다.
  지쳐서 잠든 경우 에너지가 55까지 차면 스스로 일어납니다.
- **자동 칭호**: 밥 준 횟수 `#먹보대장`, 쓰다듬은 횟수 `#애교만점`, 놀아 준 횟수 `#에너자이저`,
  야간 접속 `#올빼미`, 접속 횟수 `#집사바라기` 중 가중치 점수 상위 2개 (기록이 적으면 `#아기댕댕` 등 기본 칭호).

## 4. 조작법

| 동작 | 모바일 | PC |
| --- | --- | --- |
| 쓰다듬기 | 펫 위를 손가락으로 문지르기 | 펫 위에서 드래그 |
| 펫 들어서 옮기기 | 펫을 꾹 누른 뒤 끌기 | 꾹 누른 뒤 드래그 |
| 바닥 위 이동 | 빈 바닥 드래그 | 빈 바닥 드래그 |
| 크기 (0.5~2.0배) | 두 손가락 핀치 | 마우스 휠 |
| Y축 회전 | 두 손가락 비틀기 | 오른쪽 드래그 |
| 간식 / 놀기 | 하단 버튼 | 하단 버튼 |

## 5. 실제 공간 인식 AR (바닥·책상 위에 진짜로 올려놓기)

| 기기 | 엔진 | 동작 |
| --- | --- | --- |
| 아이폰 / 아이패드 Safari, ARCore 없는 안드로이드 | **8th Wall Engine (SLAM, 브라우저 내장)** | 앱 안에서 카메라 영상으로 주변 공간을 인식(6DoF). 실제 바닥·책상 위 지점에 조준점 → 탭하면 펫이 그 면 위에 고정. 단위가 실제 미터(absolute scale)라 실제 크기(약 35cm)로 보이고, 폰을 들고 돌아다녀도 제자리에 있음 |
| 안드로이드 Chrome (ARCore 지원) | **WebXR hit-test** (기기 내장 ARCore) | 위와 같은 경험을 OS 의 ARCore 로 |
| 엔진을 쓸 수 없는 아이폰 (예비) | AR Quick Look | 정지 모델(USDZ)로 애플 기본 AR 열기 |
| PC | — | 버튼 숨김 |

**실제 공간 AR 안에서도 앱의 모든 기능이 그대로 동작합니다:** 쓰다듬기(하트·골골송), 꾹 눌러 옮기기, 핀치 크기·회전, 간식 던지기·냠냠, 공놀이, 수면·Zzz·깨우기, 스탯·칭호, 자율 행동, 효과음, 접지 그림자.

### 구조
- `src/lib/xr8.ts` — 엔진 로드(지연 로딩, 약 6MB), 호환성 확인, 파이프라인 모듈(카메라 포즈·렌즈 투영행렬 수신, hitTest)
- `ARScene.tsx` 의 `XR8Bridge` — 엔진이 카메라 영상을 그린 **같은 프레임 안에서** R3F 를 수동 렌더(`advance`) → 영상과 3D 의 어긋남 없음. 탭한 실제 면 위 지점을 씬 원점으로 변환해, 펫·그림자·간식·장난감 로직은 그대로 실제 면 위에서 동작
- `ARScene.tsx` 의 `XRPlacementManager` — 안드로이드 WebXR 버전 (같은 원점 변환 방식)
- `PetActor` 에 `unit=0.32` → 펫·간식·장난감·파티클·물리·이동 반경을 실제 미터 단위로

### 8th Wall 엔진 설치·라이선스
- `npm install` 시 `scripts/copy-xr8.mjs` 가 `@8thwall/engine-binary` 를 `public/external/xr/` 로 복사합니다 (git 에는 올리지 않음, 빌드 결과에 포함).
- 8th Wall Distributed Engine Binary 라이선스(Niantic Spatial XR Engine License): 원본 그대로 배포 가능, **유료 판매 앱의 핵심 기능으로 사용 금지**. 고지 문구: *This product includes the XR Engine software developed by Niantic Spatial, Inc.* (AR 화면 하단에 표시, `dist/external/xr/LICENSE` 포함)
- 공간 인식 품질 팁: 밝은 곳, 무늬·질감이 있는 바닥/책상, 시작할 때 폰을 천천히 좌우로 한 뼘 움직이기.

## 5-1. 자율 행동 (혼자서도 진짜 강아지·고양이처럼)

가만히 두면 몇 초마다 스탯과 성향에 따라 스스로 행동합니다. 만지면 하던 걸 멈추고 사용자에게 집중해요.

| 행동 | 내용 | 잘 나오는 상황 |
| --- | --- | --- |
| 산책 | 근처로 걸어가 두리번 | 평소 |
| 킁킁 | 고개 숙여 바닥 냄새 맡으며 천천히 이동 (킁킁 소리) | 평소, 배고플 때 |
| 엎드려 쉬기 | 눈 뜬 채 바닥에 엎드림 | 에너지 낮을 때 |
| 두리번 | 좌우를 살피다 나를 봄 | 평소 |
| 다가오기 | 나에게 걸어와 올려다보며 짖기/야옹 (배고프면 낑낑) | 배고플 때 |
| 플레이 바우 / 기지개 | 앞다리 쭉, 엉덩이 들기 | 기분 좋을 때 |
| 꼬리 잡기 (강아지) | 제자리 빙글빙글 | 신날 때 |
| 우다다 | 작은 원을 그리며 질주 | 행복도·에너지 높을 때 |

## 6. 실제 GLB 모델로 바꾸기

`PetProfile.glbUrl` 에 경로를 넣으면 `PetModel` 이 자동으로 `useGLTF` + `useAnimations` 로 교체됩니다.
드라이버 상태에 따라 클립 이름에 `sleep` · `run`/`walk` · `eat` · `happy`/`jump` · `idle` 이 들어간 애니메이션으로 자동 크로스페이드됩니다.

## 7. 3단계 연결 지점

- `App.tsx` 의 `handlePhotoCard` / `handleShare` — 지금은 셔터음 + 플래시 + 안내 토스트만 실행합니다.
- `<Canvas gl={{ preserveDrawingBuffer: true }}>` 라 `canvas.toDataURL()` 로 바로 캡처할 수 있습니다.

## 8. 알아 둘 점

- 기본 카메라 모드는 카메라 영상 위에 가상 바닥(y=0)을 겹치는 방식이고, 실제 면 인식은 위 5번의 "실제 공간" 버튼으로 들어갑니다.
- 효과음은 첫 터치(“AR 카메라 시작하기”) 때 오디오가 잠금 해제됩니다. 아이폰 **무음 모드(측면 스위치)** 에서는 소리가 나지 않을 수 있어요.
- `<Environment preset="apartment" />` 의 HDR 파일은 CDN에서 받아옵니다. 오프라인이면 반사광 없이 렌더링됩니다.
- 저장 키: `pocket-pet:profile:v1`, `pocket-pet:state:v1`, `pocket-pet:muted:v1`. 이름표를 탭하면 펫과 기록을 초기화하고 다시 고를 수 있습니다.
