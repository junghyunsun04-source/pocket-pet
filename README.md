# 포켓 펫 (Pocket Pet) — 2단계 + 실제 공간 AR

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

| 기기 | 방식 | 할 수 있는 것 |
| --- | --- | --- |
| 안드로이드 Chrome (ARCore 지원) | **WebXR hit-test** | 앱 안에서 실제 바닥·책상 면을 인식 → 조준점이 보이면 탭해서 배치. 펫이 그 면에 고정되어, 폰을 들고 돌아다녀도 제자리에 있음. 간식·놀기·쓰다듬기·그림자 모두 실제 면 위에서 동작 |
| 아이폰 / 아이패드 Safari | **AR Quick Look** (애플 ARKit) | 펫을 실제 크기(약 35cm) 3D 모델(USDZ)로 즉석 변환해 애플 기본 AR 로 열기. 바닥·책상을 인식해 올려놓고, 돌아다니며 보고, 두 손가락으로 크기 조절 가능 |
| PC | — | 버튼이 보이지 않음 (스튜디오/카메라 모드) |

- **아이폰 사파리는 WebXR(웹에서 직접 공간 인식)을 지원하지 않습니다.** 그래서 아이폰에서는 애플 AR Quick Look 으로 넘어가며, 그 안에서는 펫이 **현재 포즈 그대로 멈춘 모델**로 보입니다(애니메이션·교감은 앱으로 돌아와서).
- 관련 코드: `src/lib/realAR.ts`(지원 감지 · WebXR 세션 · USDZ 내보내기 · Quick Look), `ARScene.tsx` 의 `XRPlacementManager`(조준점·탭 배치·기준 공간 이동).
- 실제 공간 AR 에서는 월드 단위가 미터라서 `PetActor` 에 `unit=0.32` 를 넘겨 펫·간식·장난감·파티클·물리 속도를 함께 줄입니다.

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
