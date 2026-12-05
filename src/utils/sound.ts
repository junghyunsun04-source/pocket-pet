import { useSyncExternalStore } from 'react';
import type { PetSpecies } from '../types/pet';
import { loadMuted, saveMuted } from '../lib/storage';

/**
 * 외부 mp3 없이 Web Audio API 로 직접 합성하는 귀여운 효과음 엔진
 *
 * iOS Safari 주의
 *  - AudioContext 는 사용자 터치(클릭) 핸들러 안에서 unlock() 해야 소리가 납니다.
 *  - 아이폰 측면 무음 스위치가 켜져 있으면 웹 오디오도 들리지 않을 수 있어요.
 */

type WebkitWindow = Window & { webkitAudioContext?: typeof AudioContext };

const rand = (min: number, max: number) => min + Math.random() * (max - min);

class SoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private muted: boolean = typeof window !== 'undefined' ? loadMuted() : false;
  private listeners = new Set<() => void>();
  private purr: { stop: (fade?: number) => void } | null = null;
  private lastPlayed = new Map<string, number>();

  /* ------------------------------------------------------------------
   * 초기화 / 잠금 해제
   * ---------------------------------------------------------------- */
  /** 반드시 사용자 제스처(클릭/터치) 핸들러 안에서 호출 */
  unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as WebkitWindow).webkitAudioContext;
      if (!Ctor) return;
      try {
        this.ctx = new Ctor();
      } catch {
        return;
      }
      const compressor = this.ctx.createDynamicsCompressor();
      compressor.threshold.value = -14;
      compressor.knee.value = 10;
      compressor.ratio.value = 4;
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.85;
      this.master.connect(compressor);
      compressor.connect(this.ctx.destination);

      // 1초짜리 화이트 노이즈를 미리 만들어 재사용
      const length = this.ctx.sampleRate;
      this.noise = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
      const data = this.noise.getChannelData(0);
      for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;

      // iOS 구형 버전 잠금 해제용 무음 버퍼 재생
      const silent = this.ctx.createBufferSource();
      silent.buffer = this.ctx.createBuffer(1, 1, 22050);
      silent.connect(this.ctx.destination);
      silent.start(0);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => undefined);
    }
  }

  /* ------------------------------------------------------------------
   * 음소거
   * ---------------------------------------------------------------- */
  isMuted = (): boolean => this.muted;

  setMuted(muted: boolean): void {
    this.muted = muted;
    saveMuted(muted);
    if (this.master && this.ctx) {
      this.master.gain.cancelScheduledValues(this.ctx.currentTime);
      this.master.gain.setTargetAtTime(muted ? 0 : 0.85, this.ctx.currentTime, 0.03);
    }
    if (muted) this.stopPurr(0.05);
    this.listeners.forEach((fn) => fn());
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  /* ------------------------------------------------------------------
   * 내부 헬퍼
   * ---------------------------------------------------------------- */
  private ready(): AudioContext | null {
    if (!this.ctx || !this.master || this.muted) return null;
    if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => undefined);
    return this.ctx;
  }

  /** 너무 촘촘한 연속 재생 방지 */
  private throttle(key: string, ms: number): boolean {
    const t = performance.now();
    const last = this.lastPlayed.get(key) ?? 0;
    if (t - last < ms) return false;
    this.lastPlayed.set(key, t);
    return true;
  }

  /** 어택-디케이 볼륨 엔벨로프가 걸린 게인 노드 */
  private envelope(ctx: AudioContext, start: number, attack: number, peak: number, decay: number): GainNode {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), start + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, start + attack + decay);
    g.connect(this.master!);
    return g;
  }

  private tone(
    ctx: AudioContext,
    opts: {
      type: OscillatorType;
      start: number;
      freqs: [number, number][]; // [시각 오프셋, 주파수] 경로
      attack: number;
      peak: number;
      decay: number;
      filter?: BiquadFilterNode;
      exp?: boolean;
    },
  ): OscillatorNode {
    const osc = ctx.createOscillator();
    osc.type = opts.type;
    const [first, ...rest] = opts.freqs;
    osc.frequency.setValueAtTime(first[1], opts.start + first[0]);
    for (const [offset, f] of rest) {
      if (opts.exp === false) osc.frequency.linearRampToValueAtTime(f, opts.start + offset);
      else osc.frequency.exponentialRampToValueAtTime(f, opts.start + offset);
    }
    const env = this.envelope(ctx, opts.start, opts.attack, opts.peak, opts.decay);
    if (opts.filter) {
      osc.connect(opts.filter);
      opts.filter.connect(env);
    } else {
      osc.connect(env);
    }
    osc.start(opts.start);
    osc.stop(opts.start + opts.attack + opts.decay + 0.05);
    return osc;
  }

  private noiseBurst(
    ctx: AudioContext,
    opts: {
      start: number;
      duration: number;
      peak: number;
      filterType: BiquadFilterType;
      freq: number;
      freqEnd?: number;
      q?: number;
      attack?: number;
    },
  ): void {
    if (!this.noise) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = opts.filterType;
    filter.frequency.setValueAtTime(opts.freq, opts.start);
    if (opts.freqEnd) filter.frequency.exponentialRampToValueAtTime(opts.freqEnd, opts.start + opts.duration);
    filter.Q.value = opts.q ?? 1;
    const env = this.envelope(ctx, opts.start, opts.attack ?? 0.005, opts.peak, opts.duration);
    src.connect(filter);
    filter.connect(env);
    src.start(opts.start, Math.random() * 0.5);
    src.stop(opts.start + (opts.attack ?? 0.005) + opts.duration + 0.05);
  }

  /* ------------------------------------------------------------------
   * 동물 목소리
   * ---------------------------------------------------------------- */
  /** 강아지 "멍멍" — 짧게 튀어 오르는 귀여운 신스 짖음 */
  bark(times = 2, pitch = 1): void {
    const ctx = this.ready();
    if (!ctx || !this.throttle('bark', 250)) return;
    const t0 = ctx.currentTime + 0.01;
    for (let i = 0; i < times; i++) {
      const s = t0 + i * 0.17;
      const p = pitch * rand(0.95, 1.06) * (i === times - 1 ? 0.94 : 1);
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(2400, s);
      filter.frequency.exponentialRampToValueAtTime(900, s + 0.13);
      filter.Q.value = 3;
      this.tone(ctx, {
        type: 'sawtooth',
        start: s,
        freqs: [
          [0, 560 * p],
          [0.025, 860 * p],
          [0.13, 380 * p],
        ],
        attack: 0.012,
        peak: 0.26,
        decay: 0.13,
        filter,
      });
      this.tone(ctx, {
        type: 'triangle',
        start: s,
        freqs: [
          [0, 280 * p],
          [0.03, 430 * p],
          [0.13, 200 * p],
        ],
        attack: 0.01,
        peak: 0.22,
        decay: 0.12,
      });
      this.noiseBurst(ctx, { start: s, duration: 0.06, peak: 0.08, filterType: 'bandpass', freq: 1500, q: 1.2 });
    }
  }

  /** 고양이 "야옹" — 포먼트 필터를 미-아-옹 으로 스윕 */
  meow(pitch = 1): void {
    const ctx = this.ready();
    if (!ctx || !this.throttle('meow', 400)) return;
    const s = ctx.currentTime + 0.01;
    const p = pitch * rand(0.96, 1.05);

    const formant = ctx.createBiquadFilter();
    formant.type = 'bandpass';
    formant.Q.value = 5;
    formant.frequency.setValueAtTime(850, s);
    formant.frequency.linearRampToValueAtTime(2000, s + 0.16);
    formant.frequency.linearRampToValueAtTime(950, s + 0.5);

    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(520 * p, s);
    osc.frequency.linearRampToValueAtTime(860 * p, s + 0.17);
    osc.frequency.linearRampToValueAtTime(600 * p, s + 0.5);

    // 살짝 떨리는 비브라토
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 7;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 14;
    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, s);
    g.gain.exponentialRampToValueAtTime(0.5, s + 0.06);
    g.gain.linearRampToValueAtTime(0.38, s + 0.34);
    g.gain.exponentialRampToValueAtTime(0.0001, s + 0.58);
    g.connect(this.master!);

    osc.connect(formant);
    formant.connect(g);
    osc.start(s);
    lfo.start(s);
    osc.stop(s + 0.62);
    lfo.stop(s + 0.62);
  }

  /** 고양이 골골송 시작 (쓰다듬는 동안 지속) — 저역 노이즈를 25Hz로 진폭 변조 */
  startPurr(): void {
    const ctx = this.ready();
    if (!ctx || this.purr || !this.noise) return;
    const s = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const low = ctx.createBiquadFilter();
    low.type = 'lowpass';
    low.frequency.value = 210;
    low.Q.value = 0.7;

    const hum = ctx.createOscillator();
    hum.type = 'sawtooth';
    hum.frequency.value = 52;
    const humFilter = ctx.createBiquadFilter();
    humFilter.type = 'lowpass';
    humFilter.frequency.value = 160;
    const humGain = ctx.createGain();
    humGain.gain.value = 0.25;

    const am = ctx.createGain();
    am.gain.value = 0.5;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 24;
    const lfoDepth = ctx.createGain();
    lfoDepth.gain.value = 0.5;
    lfo.connect(lfoDepth);
    lfoDepth.connect(am.gain);

    const out = ctx.createGain();
    out.gain.setValueAtTime(0.0001, s);
    out.gain.exponentialRampToValueAtTime(0.9, s + 0.25);
    out.connect(this.master!);

    src.connect(low);
    low.connect(am);
    hum.connect(humFilter);
    humFilter.connect(humGain);
    humGain.connect(am);
    am.connect(out);

    src.start(s);
    hum.start(s);
    lfo.start(s);

    this.purr = {
      stop: (fade = 0.35) => {
        const t = ctx.currentTime;
        out.gain.cancelScheduledValues(t);
        out.gain.setValueAtTime(Math.max(out.gain.value, 0.0001), t);
        out.gain.exponentialRampToValueAtTime(0.0001, t + fade);
        src.stop(t + fade + 0.05);
        hum.stop(t + fade + 0.05);
        lfo.stop(t + fade + 0.05);
      },
    };
  }

  stopPurr(fade = 0.35): void {
    this.purr?.stop(fade);
    this.purr = null;
  }

  /** 강아지 기분 좋은 낑낑 (짧은 휘파람 톤) */
  whine(): void {
    const ctx = this.ready();
    if (!ctx || !this.throttle('whine', 600)) return;
    const s = ctx.currentTime + 0.01;
    this.tone(ctx, {
      type: 'sine',
      start: s,
      freqs: [
        [0, 900],
        [0.18, 1350],
        [0.42, 980],
      ],
      attack: 0.05,
      peak: 0.13,
      decay: 0.4,
      exp: false,
    });
  }

  /** 종에 맞는 목소리 */
  voice(species: PetSpecies, kind: 'happy' | 'call' | 'sleepy' = 'happy'): void {
    if (species === 'dog') {
      if (kind === 'sleepy') this.whine();
      else this.bark(kind === 'call' ? 2 : 1, kind === 'call' ? 1 : 1.12);
    } else {
      this.meow(kind === 'sleepy' ? 0.85 : kind === 'call' ? 1 : 1.12);
    }
  }

  /* ------------------------------------------------------------------
   * 효과음
   * ---------------------------------------------------------------- */
  /** 냠냠 — 두 번 씹는 소리 */
  nom(): void {
    const ctx = this.ready();
    if (!ctx || !this.throttle('nom', 180)) return;
    const t0 = ctx.currentTime + 0.01;
    for (let i = 0; i < 2; i++) {
      const s = t0 + i * 0.13;
      this.tone(ctx, {
        type: 'sine',
        start: s,
        freqs: [
          [0, rand(300, 340)],
          [0.09, 170],
        ],
        attack: 0.012,
        peak: 0.3,
        decay: 0.09,
      });
      this.noiseBurst(ctx, { start: s + 0.01, duration: 0.05, peak: 0.12, filterType: 'lowpass', freq: 1300 });
    }
  }

  /** 하트 뿅 */
  heartPop(): void {
    const ctx = this.ready();
    if (!ctx || !this.throttle('heart', 90)) return;
    const s = ctx.currentTime + 0.005;
    const p = rand(0.92, 1.12);
    this.tone(ctx, {
      type: 'sine',
      start: s,
      freqs: [
        [0, 520 * p],
        [0.08, 1100 * p],
      ],
      attack: 0.008,
      peak: 0.22,
      decay: 0.16,
    });
    this.tone(ctx, {
      type: 'triangle',
      start: s + 0.02,
      freqs: [
        [0, 1560 * p],
        [0.1, 2100 * p],
      ],
      attack: 0.006,
      peak: 0.05,
      decay: 0.12,
    });
  }

  /** 반짝반짝 — 펜타토닉 음계 핑 */
  sparkle(): void {
    const ctx = this.ready();
    if (!ctx || !this.throttle('sparkle', 200)) return;
    const notes = [1318.5, 1568, 1760, 2093, 2349.3, 2637];
    const s = ctx.currentTime + 0.01;
    for (let i = 0; i < 5; i++) {
      const f = notes[Math.floor(Math.random() * notes.length)];
      this.tone(ctx, {
        type: 'sine',
        start: s + i * 0.055,
        freqs: [[0, f]],
        attack: 0.004,
        peak: 0.07,
        decay: 0.28,
      });
    }
  }

  /** 카메라 셔터 — 기계식 2단 찰칵 */
  shutter(): void {
    const ctx = this.ready();
    if (!ctx || !this.throttle('shutter', 150)) return;
    const s = ctx.currentTime + 0.005;
    this.noiseBurst(ctx, { start: s, duration: 0.035, peak: 0.45, filterType: 'highpass', freq: 2600 });
    this.tone(ctx, { type: 'sine', start: s, freqs: [[0, 140], [0.04, 70]], attack: 0.003, peak: 0.25, decay: 0.05 });
    this.noiseBurst(ctx, { start: s + 0.085, duration: 0.06, peak: 0.32, filterType: 'bandpass', freq: 1600, q: 0.9 });
    this.tone(ctx, { type: 'sine', start: s + 0.085, freqs: [[0, 110], [0.05, 60]], attack: 0.003, peak: 0.18, decay: 0.06 });
  }

  /** 휙 — 간식 던질 때 */
  whoosh(): void {
    const ctx = this.ready();
    if (!ctx || !this.throttle('whoosh', 150)) return;
    const s = ctx.currentTime + 0.005;
    this.noiseBurst(ctx, {
      start: s,
      duration: 0.32,
      peak: 0.16,
      attack: 0.08,
      filterType: 'bandpass',
      freq: 380,
      freqEnd: 2400,
      q: 1.4,
    });
  }

  /** 통통 — 공/간식이 바닥에 닿을 때 (strength 0~1) */
  bounce(strength = 1): void {
    const ctx = this.ready();
    if (!ctx || !this.throttle('bounce', 60)) return;
    const k = Math.min(1, Math.max(0.15, strength));
    const s = ctx.currentTime + 0.005;
    this.tone(ctx, {
      type: 'sine',
      start: s,
      freqs: [
        [0, 200 + k * 90],
        [0.12, 95],
      ],
      attack: 0.004,
      peak: 0.32 * k,
      decay: 0.13,
    });
    this.noiseBurst(ctx, { start: s, duration: 0.03, peak: 0.06 * k, filterType: 'lowpass', freq: 800 });
  }

  /** 뽁 — 코로 툭 칠 때 */
  boop(): void {
    const ctx = this.ready();
    if (!ctx || !this.throttle('boop', 120)) return;
    const s = ctx.currentTime + 0.005;
    this.tone(ctx, {
      type: 'sine',
      start: s,
      freqs: [
        [0, 760],
        [0.09, 340],
      ],
      attack: 0.004,
      peak: 0.28,
      decay: 0.1,
    });
  }

  /** 킁킁 — 바닥 냄새 맡기 (짧은 콧바람 3번) */
  sniff(): void {
    const ctx = this.ready();
    if (!ctx || !this.throttle('sniff', 700)) return;
    const s0 = ctx.currentTime + 0.01;
    for (let i = 0; i < 3; i++) {
      this.noiseBurst(ctx, {
        start: s0 + i * 0.12,
        duration: 0.06,
        peak: 0.09,
        attack: 0.01,
        filterType: 'bandpass',
        freq: 2600,
        freqEnd: 1800,
        q: 2.2,
      });
    }
  }

  /** UI 버튼 톡 */
  tap(): void {
    const ctx = this.ready();
    if (!ctx || !this.throttle('tap', 50)) return;
    const s = ctx.currentTime + 0.003;
    this.tone(ctx, { type: 'sine', start: s, freqs: [[0, 1250], [0.04, 900]], attack: 0.003, peak: 0.08, decay: 0.05 });
  }
}

/** 앱 전역 싱글톤 */
export const sound = new SoundEngine();

/** 음소거 상태를 구독하는 React 훅 */
export function useSoundMuted(): boolean {
  return useSyncExternalStore(sound.subscribe, sound.isMuted, sound.isMuted);
}
