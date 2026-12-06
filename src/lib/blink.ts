/**
 * 자연스러운 눈 깜빡임 타이머
 *
 * - 강아지·고양이는 사람보다 덜 자주 깜빡임: 평균 5~10초에 한 번
 * - 한 번 깜빡임 ≈ 0.3초: 빨리 감고(35%) 천천히 뜸(65%)
 * - 가끔(10%) 연달아 두 번 깜빡임
 * - 렌더 시계(clock.elapsedTime)가 아니라 자체 누적 시간을 써서,
 *   AR 엔진 전환 등으로 시계가 튀어도 깜빡임이 몰려 나오지 않음
 */
export class BlinkTimer {
  private time = 0;
  private next: number;
  private start = -1;
  private pendingDouble = false;

  constructor(
    private readonly minGap = 4.5,
    private readonly maxGap = 9.5,
    private readonly duration = 0.3,
  ) {
    this.next = 1.5 + Math.random() * 3;
  }

  /** 다음 깜빡임까지의 간격을 늘림 (졸릴 때·집중할 때 등) */
  delay(seconds: number) {
    this.next = Math.max(this.next, this.time + seconds);
  }

  /** @returns 0(뜸) ~ 1(완전히 감음) */
  update(dt: number): number {
    this.time += Math.max(0, Math.min(dt, 0.1));
    if (this.start < 0) {
      if (this.time < this.next) return 0;
      this.start = this.time;
    }
    const p = (this.time - this.start) / this.duration;
    if (p >= 1) {
      this.start = -1;
      if (!this.pendingDouble && Math.random() < 0.1) {
        this.pendingDouble = true;
        this.next = this.time + 0.18;
      } else {
        this.pendingDouble = false;
        this.next = this.time + this.minGap + Math.random() * (this.maxGap - this.minGap);
      }
      return 0;
    }
    // 빠르게 감고 천천히 뜸
    const closeEnd = 0.35;
    if (p < closeEnd) {
      const x = p / closeEnd;
      return x * x * (3 - 2 * x);
    }
    const x = (p - closeEnd) / (1 - closeEnd);
    return 1 - x * x * (3 - 2 * x);
  }
}
