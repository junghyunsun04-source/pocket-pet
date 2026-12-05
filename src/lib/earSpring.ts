/**
 * 귀 움직임용 감쇠 스프링.
 *
 * 예전에는 귀 각도를 sin 파형과 "순간 튕김"으로 직접 정해서, 프레임이 튀거나
 * 짧은 주기로 바뀔 때 귀가 파바박 떨려 보였습니다.
 * 이제는 목표 각도만 정하고, 귀는 실제 연골처럼 관성을 가진 스프링으로 따라갑니다.
 *  - 살짝 넘쳤다가(overshoot) 부드럽게 자리 잡음
 *  - 쫑긋 반응은 "위치"가 아니라 "속도"에 작은 충격을 주는 방식 → 자연스러운 한 번의 까딱
 */
export class Spring1D {
  value: number;
  velocity = 0;

  constructor(
    initial: number,
    /** 강성 (클수록 빠르게 따라감) */
    public stiffness = 70,
    /** 감쇠비 (1 = 임계감쇠, 0.5~0.7 이면 살짝 출렁) */
    public dampingRatio = 0.62,
  ) {
    this.value = initial;
  }

  update(target: number, dt: number): number {
    // 큰 dt 에서도 폭주하지 않도록 잘게 나눠 적분 (semi-implicit Euler)
    const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
    const h = Math.min(dt, 0.1) / steps;
    const k = this.stiffness;
    const c = 2 * Math.sqrt(k) * this.dampingRatio;
    for (let i = 0; i < steps; i++) {
      const acc = k * (target - this.value) - c * this.velocity;
      this.velocity += acc * h;
      this.value += this.velocity * h;
    }
    return this.value;
  }

  /** 순간적인 '까딱' (속도 충격) */
  kick(amount: number): void {
    this.velocity += amount;
  }
}

/** 귀 한 쪽: 앞뒤(x) / 바깥쪽(z) 두 축 */
export class EarSpring {
  x: Spring1D;
  z: Spring1D;
  constructor(baseX: number, baseZ: number) {
    this.x = new Spring1D(baseX, 70, 0.6);
    this.z = new Spring1D(baseZ, 60, 0.6);
  }
}

/** 가끔 한쪽 귀만 쫑긋 — 다음 시각을 넉넉하게 랜덤으로 */
export function nextTwitchTime(now: number): number {
  return now + 4 + Math.random() * 6;
}
