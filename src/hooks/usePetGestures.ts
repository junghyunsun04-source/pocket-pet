import { useEffect, type MutableRefObject, type RefObject } from 'react';
import * as THREE from 'three';
import type { PetTransform } from '../types/pet';
import { PET_MOVE_RADIUS, PET_SCALE_MAX, PET_SCALE_MIN } from '../types/pet';

/** 카메라 쪽으로 너무 가까이 끌어오지 못하게 막는 z 최댓값 */
export const PET_MAX_Z = 1.5;
/** 이만큼(px) 문지를 때마다 쓰다듬기 1회 */
const RUB_UNIT_PX = 55;
/** 꾹 누르기(들어 올리기) 판정 시간 */
const LONG_PRESS_MS = 480;
/** 이 이상 움직이면 탭/꾹 누르기가 아님 */
const MOVE_TOLERANCE_PX = 10;

export interface PetGestureHandlers {
  /** 화면을 처음 만졌을 때 (안내 문구 숨김 등) */
  onInteract: () => void;
  /** 펫을 들어 올렸다/내려놓았다 */
  onLiftChange: (lifted: boolean) => void;
  /** 펫 위를 문질러 쓰다듬기 1단위 (firstInGesture: 이번 문지르기의 첫 단위) */
  onStroke: (firstInGesture: boolean) => void;
  /** 펫을 짧게 톡 쳤을 때 */
  onTap: () => void;
  /** 사용자가 펫을 옮기거나 크기/회전을 바꾸기 시작 */
  onManipulateStart: () => void;
}

interface PointerInfo {
  x: number;
  y: number;
  button: number;
}

type Gesture =
  | { type: 'none' }
  | { type: 'drag'; offsetX: number; offsetZ: number }
  | { type: 'rotate'; startX: number; startRotation: number }
  | { type: 'pinch'; startDistance: number; startAngle: number; startScale: number; startRotation: number }
  | {
      type: 'touchPet';
      startX: number;
      startY: number;
      lastX: number;
      lastY: number;
      startTime: number;
      rub: number;
      strokes: number;
      moved: boolean;
      timer: number;
      /** 꾹 누르기가 감지되어 '들어 올리기' 대기 중 */
      armed: boolean;
    };

export function clampScale(v: number, range: [number, number] = [PET_SCALE_MIN, PET_SCALE_MAX]): number {
  return THREE.MathUtils.clamp(v, range[0], range[1]);
}

export function clampToArea(x: number, z: number, radius = PET_MOVE_RADIUS): { x: number; z: number } {
  let nx = x;
  let nz = Math.min(z, PET_MAX_Z);
  const len = Math.hypot(nx, nz);
  if (len > radius) {
    nx = (nx / len) * radius;
    nz = (nz / len) * radius;
  }
  return { x: nx, z: nz };
}

/** 각도 차이를 -π ~ π 로 정규화 */
export function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

interface Options {
  gl: THREE.WebGLRenderer;
  camera: THREE.Camera;
  petRef: RefObject<THREE.Group>;
  target: MutableRefObject<PetTransform>;
  /** true 면 펫이 행동 중(간식/놀이)이라 제스처 무시 */
  busyRef: MutableRefObject<boolean>;
  handlers: MutableRefObject<PetGestureHandlers>;
  /** 크기 조절 범위 (실제 공간 AR 에서는 미터 단위로 작아짐) */
  scaleRange?: MutableRefObject<[number, number]>;
  /** 이동 반경 (실제 공간 AR 에서는 미터 단위로 작아짐) */
  moveRadius?: MutableRefObject<number>;
  /**
   * 옮길 위치 보정 (실제 공간 AR: 가구·벽·가장자리 너머로는 못 옮기게)
   * (현재 x,z, 원하는 x,z) → 실제로 갈 수 있는 x,z
   */
  constrain?: MutableRefObject<((fx: number, fz: number, x: number, z: number) => { x: number; z: number }) | null>;
}

/**
 * AR 제스처
 *  - 펫 위를 문지르기          : 쓰다듬기 (Raycast 로 펫 메시 감지)
 *  - 펫을 꾹 눌렀다가 드래그     : 펫 들어서 옮기기
 *  - 빈 바닥 드래그 / 좌클릭     : 펫 이동
 *  - 두 손가락 핀치 / 휠         : 크기 0.5 ~ 2.0배
 *  - 두 손가락 비틀기 / 우클릭   : Y축 회전
 */
export function usePetGestures({ gl, camera, petRef, target, busyRef, handlers, scaleRange, moveRadius, constrain }: Options): void {
  useEffect(() => {
    const el = gl.domElement;
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    /** 드래그 목표 지점: 이동 반경 + (AR) 실제 공간 지도로 보정 */
    const moveTarget = (x: number, z: number) => {
      const a = clampToArea(x, z, moveRadius?.current ?? PET_MOVE_RADIUS);
      const fn = constrain?.current;
      return fn ? fn(target.current.x, target.current.z, a.x, a.z) : a;
    };
    const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const hit = new THREE.Vector3();
    const pointers = new Map<number, PointerInfo>();
    let gesture: Gesture = { type: 'none' };
    let lifted = false;

    const h = () => handlers.current;
    const range = (): [number, number] => scaleRange?.current ?? [PET_SCALE_MIN, PET_SCALE_MAX];

    const setLift = (value: boolean) => {
      if (lifted === value) return;
      lifted = value;
      h().onLiftChange(value);
    };

    const toNdc = (clientX: number, clientY: number): boolean => {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return false;
      ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(ndc, camera);
      return true;
    };

    const groundAt = (clientX: number, clientY: number): { x: number; z: number } | null => {
      if (!toNdc(clientX, clientY)) return null;
      if (!raycaster.ray.intersectPlane(ground, hit)) return null;
      // 지평선 근처를 찍으면 펫이 아주 멀리 날아가므로 제한
      if (hit.distanceTo(camera.position) > 14) return null;
      return { x: hit.x, z: hit.z };
    };

    const hitsPet = (clientX: number, clientY: number): boolean => {
      const pet = petRef.current;
      if (!pet || !toNdc(clientX, clientY)) return false;
      return raycaster.intersectObject(pet, true).length > 0;
    };

    const clearTimer = () => {
      if (gesture.type === 'touchPet' && gesture.timer) {
        window.clearTimeout(gesture.timer);
        gesture.timer = 0;
      }
    };

    const twoPointers = (): [PointerInfo, PointerInfo] | null => {
      const list = Array.from(pointers.values());
      return list.length >= 2 ? [list[0], list[1]] : null;
    };

    const beginDrag = (p: PointerInfo): boolean => {
      const g = groundAt(p.x, p.y);
      if (!g) {
        gesture = { type: 'none' };
        return false;
      }
      gesture = { type: 'drag', offsetX: target.current.x - g.x, offsetZ: target.current.z - g.z };
      h().onManipulateStart();
      setLift(true);
      return true;
    };

    const beginSingle = (p: PointerInfo, allowPetTouch: boolean) => {
      if (p.button === 2) {
        gesture = { type: 'rotate', startX: p.x, startRotation: target.current.rotationY };
        h().onManipulateStart();
        setLift(false);
        return;
      }
      if (allowPetTouch && hitsPet(p.x, p.y)) {
        const g: Gesture = {
          type: 'touchPet',
          startX: p.x,
          startY: p.y,
          lastX: p.x,
          lastY: p.y,
          startTime: performance.now(),
          rub: 0,
          strokes: 0,
          moved: false,
          timer: 0,
          armed: false,
        };
        // 꾹 누르면 펫이 살짝 들리며(진동) '옮기기' 대기 → 이어서 손가락을 움직이면 이동
        // 실제 전환은 다음 pointermove 에서 판단 (프레임이 느린 기기에서 문지르기를 오인하지 않도록)
        g.timer = window.setTimeout(() => {
          if (gesture !== g || g.moved || g.strokes > 0) return;
          g.timer = 0;
          g.armed = true;
          setLift(true);
          try {
            navigator.vibrate?.(12);
          } catch {
            /* 진동 미지원 */
          }
        }, LONG_PRESS_MS);
        gesture = g;
        return;
      }
      beginDrag(p);
    };

    const beginPinch = () => {
      const pair = twoPointers();
      if (!pair) return;
      clearTimer();
      const [a, b] = pair;
      gesture = {
        type: 'pinch',
        startDistance: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)),
        startAngle: Math.atan2(b.y - a.y, b.x - a.x),
        startScale: target.current.scale,
        startRotation: target.current.rotationY,
      };
      h().onManipulateStart();
      setLift(false);
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 2) return;
      e.preventDefault();
      h().onInteract();
      if (busyRef.current) return; // 간식/놀이 연출 중에는 조작 잠금

      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        /* 일부 구형 브라우저 */
      }
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, button: e.button });

      if (pointers.size === 1) beginSingle(pointers.get(e.pointerId)!, true);
      else if (pointers.size === 2) beginPinch();
    };

    const onPointerMove = (e: PointerEvent) => {
      const p = pointers.get(e.pointerId);
      if (!p) return;
      e.preventDefault();
      p.x = e.clientX;
      p.y = e.clientY;

      const t = target.current;
      switch (gesture.type) {
        case 'touchPet': {
          const g = gesture;
          if (g.armed) {
            const jump = Math.hypot(p.x - g.lastX, p.y - g.lastY);
            if (jump < 36) {
              // 꾹 누른 뒤 천천히 움직임 → 들어서 옮기기
              beginDrag({ x: g.startX, y: g.startY, button: 0 });
              const now = gesture as Gesture;
              if (now.type === 'drag') {
                const ground = groundAt(p.x, p.y);
                if (ground) {
                  const next = moveTarget(ground.x + now.offsetX, ground.z + now.offsetZ);
                  t.x = next.x;
                  t.z = next.z;
                }
              }
              return;
            }
            // 큰 움직임이 한꺼번에 들어옴 → 사실은 문지르던 중
            g.armed = false;
            setLift(false);
          }
          if (Math.hypot(p.x - g.startX, p.y - g.startY) > MOVE_TOLERANCE_PX) {
            g.moved = true;
            clearTimer();
          }
          const step = Math.hypot(p.x - g.lastX, p.y - g.lastY);
          g.lastX = p.x;
          g.lastY = p.y;
          // 손가락이 펫 위에 있을 때만 문지른 거리로 인정
          if (step > 0 && hitsPet(p.x, p.y)) {
            g.rub += step;
            while (g.rub >= RUB_UNIT_PX) {
              g.rub -= RUB_UNIT_PX;
              g.strokes += 1;
              h().onStroke(g.strokes === 1);
            }
          }
          break;
        }
        case 'drag': {
          const g = groundAt(p.x, p.y);
          if (!g) return;
          const next = moveTarget(g.x + gesture.offsetX, g.z + gesture.offsetZ);
          t.x = next.x;
          t.z = next.z;
          break;
        }
        case 'rotate': {
          t.rotationY = gesture.startRotation + (p.x - gesture.startX) * 0.012;
          break;
        }
        case 'pinch': {
          const pair = twoPointers();
          if (!pair) return;
          const [a, b] = pair;
          const distance = Math.hypot(b.x - a.x, b.y - a.y);
          const angle = Math.atan2(b.y - a.y, b.x - a.x);
          t.scale = clampScale(gesture.startScale * (distance / gesture.startDistance), range());
          // 화면에서 시계 방향으로 돌리면 위에서 봤을 때도 시계 방향(= -Y 회전)
          t.rotationY = gesture.startRotation - wrapAngle(angle - gesture.startAngle);
          break;
        }
        default:
          break;
      }
    };

    const onPointerEnd = (e: PointerEvent) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.delete(e.pointerId);
      try {
        el.releasePointerCapture(e.pointerId);
      } catch {
        /* noop */
      }

      if (gesture.type === 'touchPet') {
        const g = gesture;
        clearTimer();
        const quick = performance.now() - g.startTime < 350;
        if (!g.moved && g.strokes === 0 && quick && e.type === 'pointerup') h().onTap();
      }

      if (pointers.size === 1) {
        // 핀치 → 한 손가락으로 이어서 조작할 때 위치가 튀지 않도록 재시작 (쓰다듬기는 다시 시작하지 않음)
        beginSingle(Array.from(pointers.values())[0], false);
      } else if (pointers.size >= 2) {
        beginPinch();
      } else {
        gesture = { type: 'none' };
        setLift(false);
      }
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      h().onInteract();
      if (busyRef.current) return;
      // 트랙패드 핀치(ctrlKey)는 deltaY 가 작으므로 감도를 더 높임
      const sensitivity = e.ctrlKey ? 0.01 : 0.0015;
      target.current.scale = clampScale(target.current.scale * Math.exp(-e.deltaY * sensitivity), range());
    };

    const onContextMenu = (e: Event) => e.preventDefault();

    el.addEventListener('pointerdown', onPointerDown);
    el.addEventListener('pointermove', onPointerMove);
    el.addEventListener('pointerup', onPointerEnd);
    el.addEventListener('pointercancel', onPointerEnd);
    el.addEventListener('lostpointercapture', onPointerEnd);
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('contextmenu', onContextMenu);

    return () => {
      clearTimer();
      el.removeEventListener('pointerdown', onPointerDown);
      el.removeEventListener('pointermove', onPointerMove);
      el.removeEventListener('pointerup', onPointerEnd);
      el.removeEventListener('pointercancel', onPointerEnd);
      el.removeEventListener('lostpointercapture', onPointerEnd);
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('contextmenu', onContextMenu);
    };
  }, [gl, camera, petRef, target, busyRef, handlers, scaleRange, moveRadius, constrain]);
}
