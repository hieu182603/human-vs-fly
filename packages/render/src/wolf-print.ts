import * as THREE from 'three/webgpu';
import { SeededRng } from '@hvf/core';

/** Draw the bedroom's silver wolf print once, including its mist and tree line. */
export function wolfPrint(): THREE.Texture {
  const canvas = typeof document === 'undefined' ? null : document.createElement('canvas');
  const ctx = canvas?.getContext('2d');
  const texture = canvas && ctx ? new THREE.CanvasTexture(canvas) : new THREE.Texture();
  texture.colorSpace = THREE.SRGBColorSpace;
  if (!canvas || !ctx) return texture;

  canvas.width = 1024;
  canvas.height = 512;
  ctx.translate(512, 0);
  const rng = new SeededRng(183);
  const wash = (gradient: CanvasGradient): void => {
    ctx.fillStyle = gradient;
    ctx.fillRect(-512, 0, 1024, 512);
  };
  const ink = (color: string, path: string): void => {
    ctx.fillStyle = color;
    ctx.fill(new Path2D(path));
  };
  const mist = ctx.createRadialGradient(0, 210, 100, 0, 210, 565);
  mist.addColorStop(0, '#f3f7f8');
  mist.addColorStop(0.55, '#93a6b7');
  mist.addColorStop(1, '#223040');
  wash(mist);
  ctx.beginPath();
  ctx.arc(0, 222, 192, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff4a';
  ctx.fill();

  // Mirror the contour plates. The fine strokes vary between the two sides.
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(side, 1);
    ink(
      '#172436',
      'M-1 104 Q32 100 61 111 Q104 54 140 32 Q159 91 136 174 L168 222 151 216 184 282 162 274 187 334 159 316 165 359 140 343 132 386 115 370 72 454 H-1Z',
    );
    ink('#9cadb9', 'M71 113 Q110 66 135 51 Q148 101 128 164 L126 141 107 152Z');
    ink('#324050', 'M86 118 Q106 83 130 70 L119 129 114 112 110 136Z');
    ink(
      '#647583',
      'M-1 113 L58 121 103 151 91 127 141 205 123 193 163 253 136 239 162 301 100 275 42 349 H-1Z',
    );
    ink(
      '#dce6ec',
      'M-1 116 L39 131 27 114 71 151 57 124 118 186 84 173 105 197 55 189 26 217 9 182 15 204 -1 193Z',
    );
    ink('#334357', 'M-1 133 L41 172 32 151 76 183 49 179 26 208 23 187 11 169 4 232 -1 218Z');
    ink(
      '#b3c3cf',
      'M-1 200 L32 249 82 257 126 225 116 249 148 274 122 265 151 318 118 299 131 337 99 317 98 368 57 412 H-1Z',
    );
    ink(
      '#f2f6f6',
      'M-1 235 L27 255 73 326 55 277 105 261 86 278 124 305 91 298 108 333 83 319 82 366 54 394 31 413 H-1Z',
    );
    ink('#758b9d', 'M-1 217 L29 264 52 327 19 318 -1 334Z');
    ink('#f5f9fa', 'M29 216 Q52 175 95 203 L70 202 50 219Z');
    ink('#101d2d', 'M25 257 Q38 207 88 218 L116 201 94 230 Q80 257 46 249 L58 287 35 248Z');
    ink('#72dafa', 'M42 235 Q52 220 83 226 Q70 247 42 235Z');
    ink('#0b1e30', 'M57 225 Q63 248 69 225Z');
    ink('#ffffff', 'M50 232 L58 226 59 231Z');
    ink('#192937', 'M-1 330 Q39 326 33 349 Q31 361 5 368 L3 382 48 393 0 390 -1 390Z');
    ink('#536778', 'M-1 334 Q26 332 28 341 L-1 344Z');
    ctx.beginPath();
    for (let i = 0; i < 420; i++) {
      const x = rng.nextInt(2, 145);
      const y = rng.nextInt(120, 353);
      if (x > y - 75 || (y > 195 && y < 255) || (x < 42 && y > 320)) continue;
      ctx.moveTo(x, y);
      ctx.lineTo(x + x * 0.14, y + rng.nextInt(6, 24));
    }
    ctx.strokeStyle = '#ffffff40';
    ctx.stroke();
    ctx.restore();
  }

  const dusk = ctx.createLinearGradient(0, 310, 0, 512);
  dusk.addColorStop(0, '#6287b600');
  dusk.addColorStop(0.63, '#486daaf0');
  dusk.addColorStop(1, '#152a52');
  wash(dusk);
  for (const [layer, color] of ['#314b71', '#182d50', '#0c1b32'].entries()) {
    ctx.fillStyle = color;
    ctx.beginPath();
    for (let x = -540; x < 540; x += rng.nextInt(6, 21)) {
      const height = (110 + Math.abs(x) * 0.4 - layer * 48) * (0.4 + rng.nextFloat() * 0.65);
      for (let tier = 0; tier < 7; tier++) {
        const y = 512 - height * (1 - tier / 7);
        const width = height * (0.027 + tier * 0.014);
        ctx.moveTo(x, y - height * 0.15);
        ctx.lineTo(x + width, y + height / 7);
        ctx.lineTo(x - width, y + height / 7);
      }
    }
    ctx.fill();
  }
  return texture;
}
