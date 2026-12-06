import * as THREE from 'three';

/**
 * 소품용 절차적 텍스처 (외부 이미지 없이 캔버스로 그림, 한 번 만들고 재사용)
 *  - 나무 바닥, 니트·플리스 천, 라탄, 테니스공 펠트, 도자기 반점, 회벽, 러그, 잎맥, 구운 비스킷
 *  - 색(map)과 요철(bumpMap)을 같은 시드로 같이 만들어 사실적인 질감
 */

const cache = new Map<string, THREE.Texture>();

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 100000) / 100000;
  };
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function toTexture(c: HTMLCanvasElement, opts: { srgb?: boolean; repeat?: [number, number]; aniso?: number } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (opts.srgb !== false) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  if (opts.repeat) t.repeat.set(opts.repeat[0], opts.repeat[1]);
  t.anisotropy = opts.aniso ?? 4;
  t.needsUpdate = true;
  return t;
}

function cached(key: string, make: () => THREE.Texture): THREE.Texture {
  let t = cache.get(key);
  if (!t) {
    t = make();
    cache.set(key, t);
  }
  return t;
}

/** 가벼운 값 노이즈 (부드러운 얼룩) */
function valueNoise(w: number, h: number, cell: number, seed: number): Float32Array {
  const r = rng(seed);
  const gw = Math.ceil(w / cell) + 2;
  const gh = Math.ceil(h / cell) + 2;
  const grid = new Float32Array(gw * gh);
  for (let i = 0; i < grid.length; i++) grid[i] = r();
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const gy = y / cell;
    const y0 = Math.floor(gy);
    const fy = gy - y0;
    const sy = fy * fy * (3 - 2 * fy);
    for (let x = 0; x < w; x++) {
      const gx = x / cell;
      const x0 = Math.floor(gx);
      const fx = gx - x0;
      const sx = fx * fx * (3 - 2 * fx);
      const a = grid[y0 * gw + x0];
      const b = grid[y0 * gw + x0 + 1];
      const c = grid[(y0 + 1) * gw + x0];
      const d = grid[(y0 + 1) * gw + x0 + 1];
      out[y * w + x] = (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy;
    }
  }
  return out;
}

/* ---------------------------------------------------------------------
 * 나무 마루 (따뜻한 오크, 판자 이음새 + 결 + 판자마다 색 차이)
 * --------------------------------------------------------------------- */
export function woodFloorTextures(): { map: THREE.Texture; bump: THREE.Texture } {
  const map = cached('wood-map', () => buildWood(false));
  const bump = cached('wood-bump', () => buildWood(true));
  return { map, bump };
}

function buildWood(bump: boolean): THREE.Texture {
  const W = 1024;
  const H = 1024;
  const [c, ctx] = canvas(W, H);
  const r = rng(7);
  const planks = 8;
  const pw = W / planks;
  // 결: 가로로 촘촘하고 세로(판자 길이 방향)로 길게 늘어난 노이즈
  const SH = H / 24;
  const streak = valueNoise(W, SH + 2, 2.2, 11);
  const fine = valueNoise(W, H, 1.5, 13);
  const img = ctx.createImageData(W, H);
  const seams: number[] = [];
  const tones: number[] = [];
  const knots: [number, number, number][] = [];
  for (let i = 0; i < planks; i++) {
    seams.push(Math.floor(r() * H));
    tones.push(r());
    if (r() < 0.5) knots.push([i * pw + pw * (0.25 + r() * 0.5), r() * H, 6 + r() * 6]);
  }
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = Math.floor(x / pw);
      const lx = x - p * pw;
      const ly = (y + seams[p]) % H;
      const gy = ly / 24;
      const y0 = Math.floor(gy);
      const fy = gy - y0;
      const gx = (x + p * 61) % W;
      const g0 = streak[Math.min(SH + 1, y0) * W + gx];
      const g1 = streak[Math.min(SH + 1, y0 + 1) * W + gx];
      let g = g0 * (1 - fy) + g1 * fy;
      // 옹이 주변으로 결이 휘어짐
      for (const [kx, ky, kr] of knots) {
        if (Math.floor(kx / pw) !== p) continue;
        const d = Math.hypot(x - kx, ((ly - ky + H * 1.5) % H) - H / 2);
        if (d < kr * 4) g = g * 0.6 + (0.5 + 0.5 * Math.sin(d * 0.9)) * 0.4 * (1 - d / (kr * 4)) + g * 0.4 * (d / (kr * 4));
      }
      const tone = tones[p];
      let v = 0.66 + (g - 0.5) * 0.22 + (fine[y * W + x] - 0.5) * 0.05 + (tone - 0.5) * 0.14;
      const edge = Math.min(lx, pw - lx);
      const endEdge = Math.min(ly, H - ly) < 1.5;
      const groove = edge < 1.6 || endEdge;
      const i = (y * W + x) * 4;
      if (bump) {
        const b = groove ? 40 : 160 + (g - 0.5) * 50;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = b;
      } else {
        if (groove) v *= 0.6;
        img.data[i] = Math.min(255, 196 * v + 34);
        img.data[i + 1] = Math.min(255, 142 * v + 22);
        img.data[i + 2] = Math.min(255, 92 * v + 12);
      }
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return toTexture(c, { srgb: !bump, repeat: [3.5, 3.5], aniso: 8 });
}

/* ---------------------------------------------------------------------
 * 니트 / 플리스 천 (방석·담요)
 * --------------------------------------------------------------------- */
export function knitTextures(color: string, key: string, scale = 1): { map: THREE.Texture; bump: THREE.Texture } {
  const map = cached(`knit-map-${key}`, () => buildKnit(color, false, scale));
  const bump = cached(`knit-bump-${key}`, () => buildKnit(color, true, scale));
  return { map, bump };
}

function buildKnit(color: string, bump: boolean, scale: number): THREE.Texture {
  const S = 256;
  const [c, ctx] = canvas(S, S);
  const base = new THREE.Color(color);
  const fuzz = valueNoise(S, S, 3, 21);
  const img = ctx.createImageData(S, S);
  const cols = 16;
  const rows = 22;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      // V 모양 니트 코: 각 칸을 좌우 반으로 나눠 사선 고리
      const cx = (x / S) * cols;
      const cy = (y / S) * rows;
      const fx = cx - Math.floor(cx);
      const fy = cy - Math.floor(cy);
      const half = fx < 0.5 ? fx * 2 : (1 - fx) * 2; // 0 가장자리 ~ 1 가운데
      const slope = fy + (fx < 0.5 ? fx : 1 - fx) * 0.9;
      const loop = Math.sin(Math.min(1, half) * Math.PI) * (0.55 + 0.45 * Math.sin(((slope % 1) as number) * Math.PI));
      const f = fuzz[y * S + x];
      const h = loop * 0.8 + f * 0.2;
      const i = (y * S + x) * 4;
      if (bump) {
        img.data[i] = img.data[i + 1] = img.data[i + 2] = 40 + h * 200;
      } else {
        const k = 0.72 + h * 0.36;
        img.data[i] = Math.min(255, base.r * 255 * k);
        img.data[i + 1] = Math.min(255, base.g * 255 * k);
        img.data[i + 2] = Math.min(255, base.b * 255 * k);
      }
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return toTexture(c, { srgb: !bump, repeat: [4 * scale, 3 * scale] });
}

/* ---------------------------------------------------------------------
 * 라탄 바구니 엮음
 * --------------------------------------------------------------------- */
export function wickerTextures(): { map: THREE.Texture; bump: THREE.Texture } {
  const map = cached('wicker-map', () => buildWicker(false));
  const bump = cached('wicker-bump', () => buildWicker(true));
  return { map, bump };
}

function buildWicker(bump: boolean): THREE.Texture {
  const S = 256;
  const [c, ctx] = canvas(S, S);
  const fib = valueNoise(S, S, 2, 31);
  const img = ctx.createImageData(S, S);
  const n = 12;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = (x / S) * n;
      const v = (y / S) * n;
      const iu = Math.floor(u);
      const iv = Math.floor(v);
      const fu = u - iu;
      const fv = v - iv;
      const horizOnTop = (iu + iv) % 2 === 0;
      const strand = horizOnTop ? Math.sin(fv * Math.PI) : Math.sin(fu * Math.PI);
      const under = horizOnTop ? Math.sin(fu * Math.PI) : Math.sin(fv * Math.PI);
      const h = Math.max(strand * 0.9, under * 0.45);
      const f = fib[y * S + x];
      const i = (y * S + x) * 4;
      if (bump) {
        img.data[i] = img.data[i + 1] = img.data[i + 2] = 20 + h * 220 + (f - 0.5) * 30;
      } else {
        const k = 0.55 + h * 0.5 + (f - 0.5) * 0.15;
        img.data[i] = Math.min(255, 214 * k);
        img.data[i + 1] = Math.min(255, 168 * k);
        img.data[i + 2] = Math.min(255, 110 * k);
      }
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return toTexture(c, { srgb: !bump, repeat: [6, 2] });
}

/* ---------------------------------------------------------------------
 * 테니스공 펠트 (보풀 노이즈)
 * --------------------------------------------------------------------- */
export function feltTexture(): THREE.Texture {
  return cached('felt', () => {
    const S = 256;
    const [c, ctx] = canvas(S, S);
    const a = valueNoise(S, S, 2, 41);
    const b = valueNoise(S, S, 12, 42);
    const img = ctx.createImageData(S, S);
    for (let i = 0; i < S * S; i++) {
      const k = 0.82 + (a[i] - 0.5) * 0.3 + (b[i] - 0.5) * 0.12;
      img.data[i * 4] = Math.min(255, 214 * k);
      img.data[i * 4 + 1] = Math.min(255, 236 * k);
      img.data[i * 4 + 2] = Math.min(255, 86 * k);
      img.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return toTexture(c);
  });
}

/* ---------------------------------------------------------------------
 * 유약 도자기 (잔 반점)
 * --------------------------------------------------------------------- */
export function speckleTexture(color: string, key: string): THREE.Texture {
  return cached(`speckle-${key}`, () => {
    const S = 256;
    const [c, ctx] = canvas(S, S);
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, S, S);
    const r = rng(51);
    for (let i = 0; i < 420; i++) {
      const x = r() * S;
      const y = r() * S;
      const rad = 0.4 + r() * 1.2;
      ctx.fillStyle = `rgba(90,60,50,${0.15 + r() * 0.35})`;
      ctx.beginPath();
      ctx.arc(x, y, rad, 0, Math.PI * 2);
      ctx.fill();
    }
    return toTexture(c, { repeat: [3, 1] });
  });
}

/* ---------------------------------------------------------------------
 * 회벽 (아주 옅은 얼룩)
 * --------------------------------------------------------------------- */
export function plasterTexture(color: string): THREE.Texture {
  return cached(`plaster-${color}`, () => {
    const S = 256;
    const [c, ctx] = canvas(S, S);
    const base = new THREE.Color(color);
    const a = valueNoise(S, S, 24, 61);
    const b = valueNoise(S, S, 4, 62);
    const img = ctx.createImageData(S, S);
    for (let i = 0; i < S * S; i++) {
      const k = 0.96 + (a[i] - 0.5) * 0.06 + (b[i] - 0.5) * 0.03;
      img.data[i * 4] = Math.min(255, base.r * 255 * k);
      img.data[i * 4 + 1] = Math.min(255, base.g * 255 * k);
      img.data[i * 4 + 2] = Math.min(255, base.b * 255 * k);
      img.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return toTexture(c, { repeat: [6, 2] });
  });
}

/* ---------------------------------------------------------------------
 * 둥근 러그 (양털 + 테두리 무늬)
 * --------------------------------------------------------------------- */
export function rugTextures(): { map: THREE.Texture; bump: THREE.Texture } {
  const map = cached('rug-map', () => buildRug(false));
  const bump = cached('rug-bump', () => buildRug(true));
  return { map, bump };
}

function buildRug(bump: boolean): THREE.Texture {
  const S = 512;
  const [c, ctx] = canvas(S, S);
  const wool = valueNoise(S, S, 2, 71);
  const clump = valueNoise(S, S, 9, 72);
  const img = ctx.createImageData(S, S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = x / S - 0.5;
      const dy = y / S - 0.5;
      const rr = Math.hypot(dx, dy) * 2; // 0 중심 ~ 1 가장자리
      const band = rr > 0.82 && rr < 0.9 ? 1 : 0;
      const dots = rr > 0.55 && rr < 0.62 ? 0.5 + 0.5 * Math.cos(Math.atan2(dy, dx) * 24) : 0;
      const h = wool[y * S + x] * 0.55 + clump[y * S + x] * 0.45;
      const i = (y * S + x) * 4;
      if (bump) {
        img.data[i] = img.data[i + 1] = img.data[i + 2] = 60 + h * 180;
      } else {
        let r0 = 248;
        let g0 = 238;
        let b0 = 226;
        if (band) {
          r0 = 236;
          g0 = 184;
          b0 = 170;
        } else if (dots > 0.6) {
          r0 = 222;
          g0 = 200;
          b0 = 182;
        }
        const k = 0.86 + h * 0.2;
        img.data[i] = Math.min(255, r0 * k);
        img.data[i + 1] = Math.min(255, g0 * k);
        img.data[i + 2] = Math.min(255, b0 * k);
      }
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const t = toTexture(c, { srgb: !bump });
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

/* ---------------------------------------------------------------------
 * 잎 (잎맥 + 가장자리 밝기 변화)
 * --------------------------------------------------------------------- */
export function leafTexture(): THREE.Texture {
  return cached('leaf', () => {
    const W = 128;
    const H = 256;
    const [c, ctx] = canvas(W, H);
    const g = ctx.createLinearGradient(0, 0, W, 0);
    g.addColorStop(0, '#2F6B3A');
    g.addColorStop(0.5, '#4C9255');
    g.addColorStop(1, '#2F6B3A');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    // 주맥
    ctx.strokeStyle = 'rgba(200,235,170,0.75)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(W / 2, H);
    ctx.lineTo(W / 2, 0);
    ctx.stroke();
    // 측맥
    ctx.lineWidth = 1.3;
    ctx.strokeStyle = 'rgba(190,230,160,0.45)';
    for (let i = 1; i < 12; i++) {
      const y = H - i * (H / 12);
      for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(W / 2, y);
        ctx.quadraticCurveTo(W / 2 + s * W * 0.25, y - 14, W / 2 + s * W * 0.48, y - 30);
        ctx.stroke();
      }
    }
    const t = toTexture(c);
    t.wrapS = THREE.ClampToEdgeWrapping;
    t.wrapT = THREE.ClampToEdgeWrapping;
    return t;
  });
}

/* ---------------------------------------------------------------------
 * 구운 비스킷 (뼈다귀 간식)
 * --------------------------------------------------------------------- */
export function biscuitTextures(): { map: THREE.Texture; bump: THREE.Texture } {
  const map = cached('biscuit-map', () => buildBiscuit(false));
  const bump = cached('biscuit-bump', () => buildBiscuit(true));
  return { map, bump };
}

function buildBiscuit(bump: boolean): THREE.Texture {
  const S = 128;
  const [c, ctx] = canvas(S, S);
  const a = valueNoise(S, S, 3, 81);
  const b = valueNoise(S, S, 16, 82);
  const img = ctx.createImageData(S, S);
  const r = rng(83);
  const pores = new Set<number>();
  for (let i = 0; i < 70; i++) pores.add(Math.floor(r() * S * S));
  for (let i = 0; i < S * S; i++) {
    const toast = b[i];
    const pore = pores.has(i) ? 1 : 0;
    if (bump) {
      const v = 150 + (a[i] - 0.5) * 80 - pore * 120;
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    } else {
      const k = 0.9 + (a[i] - 0.5) * 0.15 - toast * 0.22 - pore * 0.3;
      img.data[i * 4] = Math.min(255, 236 * k);
      img.data[i * 4 + 1] = Math.min(255, 196 * k);
      img.data[i * 4 + 2] = Math.min(255, 138 * k);
    }
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return toTexture(c, { srgb: !bump, repeat: [2, 1] });
}

/* ---------------------------------------------------------------------
 * 창밖 하늘 (위 파랑 → 아래 밝은 빛, 흐릿한 나무 실루엣)
 * --------------------------------------------------------------------- */
export function skyTexture(): THREE.Texture {
  return cached('sky', () => {
    const W = 256;
    const H = 256;
    const [c, ctx] = canvas(W, H);
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#9CC9F2');
    g.addColorStop(0.6, '#DDEEFF');
    g.addColorStop(1, '#FFF6E6');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    // 흐릿한 나뭇잎
    ctx.filter = 'blur(10px)';
    const r = rng(91);
    for (let i = 0; i < 26; i++) {
      ctx.fillStyle = `rgba(${110 + r() * 40},${160 + r() * 40},${110 + r() * 30},0.55)`;
      ctx.beginPath();
      ctx.arc(r() * W, H * 0.7 + r() * H * 0.4, 18 + r() * 30, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.filter = 'none';
    const t = toTexture(c);
    t.wrapS = THREE.ClampToEdgeWrapping;
    t.wrapT = THREE.ClampToEdgeWrapping;
    return t;
  });
}

/* ---------------------------------------------------------------------
 * 발바닥 액자 그림
 * --------------------------------------------------------------------- */
export function pawArtTexture(bg: string, ink: string, key: string): THREE.Texture {
  return cached(`paw-${key}`, () => {
    const S = 256;
    const [c, ctx] = canvas(S, S);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, S, S);
    const paw = (x: number, y: number, s: number, rot: number) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.fillStyle = ink;
      ctx.beginPath();
      ctx.ellipse(0, s * 0.35, s * 0.55, s * 0.45, 0, 0, Math.PI * 2);
      ctx.fill();
      for (const [dx, dy] of [
        [-0.55, -0.25],
        [-0.2, -0.55],
        [0.2, -0.55],
        [0.55, -0.25],
      ]) {
        ctx.beginPath();
        ctx.ellipse(dx * s, dy * s, s * 0.2, s * 0.26, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    };
    paw(80, 180, 34, -0.3);
    paw(140, 120, 30, 0.2);
    paw(190, 60, 26, -0.1);
    return toTexture(c);
  });
}
