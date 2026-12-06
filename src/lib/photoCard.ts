import type { PetSpecies, PetStats } from '../types/pet';
import type { CapturedPhoto } from './photoCapture';

/**
 * 포토카드 (1080 × 1440, 인스타 세로 비율)
 *  - 위: 펫을 가운데로 잡은 정사각 사진 + 날짜 스티커
 *  - 아래: 이름 · 함께한 날 · 칭호 해시태그 · 한마디 · 스탯 미니 바 · 발도장 + 로고
 */

export type CardTheme = 'cream' | 'pink' | 'lavender' | 'mint';

export const CARD_THEMES: Record<CardTheme, { label: string; bg: string; paper: string; accent: string; ink: string; soft: string }> = {
  cream: { label: '크림', bg: '#FFF7EE', paper: '#FFFDF9', accent: '#F27B63', ink: '#4A3128', soft: '#F6E6D6' },
  pink: { label: '체리', bg: '#FFE9EF', paper: '#FFF8FA', accent: '#F0648A', ink: '#4D2734', soft: '#F9D6E0' },
  lavender: { label: '라벤더', bg: '#EFE9FF', paper: '#FBF9FF', accent: '#8B6CF0', ink: '#352A55', soft: '#DFD6FA' },
  mint: { label: '민트', bg: '#E7F6EF', paper: '#F8FDFA', accent: '#3FAE84', ink: '#20433A', soft: '#CDEBDD' },
};

export interface CardInfo {
  name: string;
  species: PetSpecies;
  titles: string[];
  mood: string;
  stats: PetStats;
  days: number;
  date: Date;
}

const W = 1080;
const H = 1440;
const FONT = `'Pretendard', 'Apple SD Gothic Neo', 'Noto Sans KR', system-ui, sans-serif`;

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function paw(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, color: string) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(0, s * 0.32, s * 0.52, s * 0.42, 0, 0, Math.PI * 2);
  ctx.fill();
  for (const [dx, dy] of [
    [-0.55, -0.22],
    [-0.2, -0.55],
    [0.2, -0.55],
    [0.55, -0.22],
  ]) {
    ctx.beginPath();
    ctx.ellipse(dx * s, dy * s, s * 0.19, s * 0.25, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

export async function renderPhotoCard(photo: CapturedPhoto, info: CardInfo, theme: CardTheme): Promise<HTMLCanvasElement> {
  try {
    await document.fonts?.load(`800 64px Pretendard`);
    await document.fonts?.load(`600 32px Pretendard`);
  } catch {
    /* 기본 글꼴로 */
  }
  const t = CARD_THEMES[theme];
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;

  // 바탕 + 종이 결
  ctx.fillStyle = t.bg;
  ctx.fillRect(0, 0, W, H);
  ctx.globalAlpha = 0.05;
  for (let i = 0; i < 2600; i++) {
    ctx.fillStyle = i % 2 ? '#000' : '#fff';
    ctx.fillRect(Math.random() * W, Math.random() * H, 2, 2);
  }
  ctx.globalAlpha = 1;

  // 카드 본체 (그림자)
  ctx.save();
  ctx.shadowColor = 'rgba(60,30,20,0.16)';
  ctx.shadowBlur = 40;
  ctx.shadowOffsetY = 14;
  roundRect(ctx, 40, 40, W - 80, H - 80, 44);
  ctx.fillStyle = t.paper;
  ctx.fill();
  ctx.restore();

  // ---------- 사진 ----------
  const px = 80;
  const py = 80;
  const ps = W - 160;
  const src = photo.canvas;
  // 펫이 사진의 60% 정도 높이가 되도록 확대해서 가운데로
  const want = Math.min(src.width, src.height, (photo.petSize * src.height) / 0.6);
  const side = Math.max(Math.min(src.width, src.height) * 0.42, want);
  let sx = photo.focus.x * src.width - side / 2;
  let sy = photo.focus.y * src.height - side / 2;
  sx = Math.max(0, Math.min(src.width - side, sx));
  sy = Math.max(0, Math.min(src.height - side, sy));
  ctx.save();
  roundRect(ctx, px, py, ps, ps, 34);
  ctx.clip();
  ctx.filter = 'saturate(1.06) contrast(1.03)';
  ctx.drawImage(src, sx, sy, side, side, px, py, ps, ps);
  ctx.filter = 'none';
  // 가장자리 은은한 비네팅
  const vg = ctx.createRadialGradient(W / 2, py + ps / 2, ps * 0.35, W / 2, py + ps / 2, ps * 0.75);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(40,20,10,0.18)');
  ctx.fillStyle = vg;
  ctx.fillRect(px, py, ps, ps);
  ctx.restore();

  // 날짜 스티커
  const d = info.date;
  const dateText = `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
  ctx.font = `700 30px ${FONT}`;
  const dw = ctx.measureText(dateText).width + 44;
  ctx.save();
  ctx.translate(px + 30, py + 30);
  ctx.rotate(-0.04);
  roundRect(ctx, 0, 0, dw, 56, 28);
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  ctx.fill();
  ctx.fillStyle = t.ink;
  ctx.textBaseline = 'middle';
  ctx.fillText(dateText, 22, 29);
  ctx.restore();

  // ---------- 아래 정보 ----------
  let y = py + ps + 92;
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = t.ink;
  ctx.font = `800 76px ${FONT}`;
  ctx.fillText(info.name, px + 4, y);
  const nameW = ctx.measureText(info.name).width;

  // 함께한 날 배지
  const badge = `함께한 지 ${info.days}일`;
  ctx.font = `700 28px ${FONT}`;
  const bw = ctx.measureText(badge).width + 36;
  roundRect(ctx, px + nameW + 24, y - 50, bw, 50, 25);
  ctx.fillStyle = t.soft;
  ctx.fill();
  ctx.fillStyle = t.accent;
  ctx.fillText(badge, px + nameW + 42, y - 15);

  // 칭호
  y += 62;
  ctx.font = `700 34px ${FONT}`;
  ctx.fillStyle = t.accent;
  ctx.fillText(info.titles.map((s) => (s.startsWith('#') ? s : `#${s}`)).join('  '), px + 4, y);

  // 한마디
  y += 56;
  ctx.font = `500 32px ${FONT}`;
  ctx.fillStyle = t.ink;
  ctx.globalAlpha = 0.7;
  ctx.fillText(`“${info.mood}”`, px + 4, y);
  ctx.globalAlpha = 1;

  // 스탯 미니 바
  y += 50;
  const bars: [string, number, string][] = [
    ['포만감', info.stats.hunger, '#FFA15C'],
    ['행복도', info.stats.happiness, '#FF6F9C'],
    ['에너지', info.stats.energy, '#4CC9A4'],
  ];
  const colW = (ps - 220) / 3; // 오른쪽 발도장 자리 비우기
  bars.forEach(([label, v, color], i) => {
    const bx = px + 4 + i * (colW + 20);
    ctx.font = `600 26px ${FONT}`;
    ctx.fillStyle = t.ink;
    ctx.globalAlpha = 0.6;
    ctx.fillText(label, bx, y);
    ctx.globalAlpha = 1;
    roundRect(ctx, bx, y + 14, colW, 16, 8);
    ctx.fillStyle = t.soft;
    ctx.fill();
    roundRect(ctx, bx, y + 14, Math.max(16, (colW * Math.max(0, Math.min(100, v))) / 100), 16, 8);
    ctx.fillStyle = color;
    ctx.fill();
  });

  // 발도장 + 로고
  ctx.save();
  ctx.translate(W - 148, H - 238);
  ctx.rotate(-0.22);
  ctx.globalAlpha = 0.85;
  ctx.strokeStyle = t.accent;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(0, 0, 62, 0, Math.PI * 2);
  ctx.stroke();
  paw(ctx, 0, 0, 44, t.accent);
  ctx.restore();
  ctx.font = `800 26px ${FONT}`;
  ctx.fillStyle = t.ink;
  ctx.globalAlpha = 0.4;
  ctx.textAlign = 'right';
  ctx.fillText('POCKET PET', W - 90, H - 82);
  ctx.textAlign = 'left';
  ctx.fillText(info.species === 'dog' ? '🐕' : '🐈', px + 4, H - 82);
  ctx.globalAlpha = 1;

  return c;
}

export function canvasToBlob(c: HTMLCanvasElement, type = 'image/jpeg', q = 0.92): Promise<Blob | null> {
  return new Promise((resolve) => c.toBlob((b) => resolve(b), type, q));
}
