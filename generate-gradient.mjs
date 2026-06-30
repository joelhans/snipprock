#!/usr/bin/env node
// Generates the rainbow gradient blur used behind code snippets.
// Mirrors ngrok.com's RainbowGradientBlur: the Mantle dark-theme rainbow
// (amber-500 -> lime-400 -> emerald-400 -> sky-500 -> purple-500 -> rose-500)
// drawn as a soft, heavily-blurred ellipse that fades to transparent.
//
// Rendered with resvg-wasm (no native deps) using a real SVG feGaussianBlur,
// the same blur primitive the live site uses.
import { readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { Resvg, initWasm } from '@resvg/resvg-wasm';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// 16:9, matching ngrok's aspect-video blob.
const width = 1280;
const height = Math.round((width * 9) / 16);

// Mantle dark-theme palette converted from oklch to sRGB. Noticeably more
// saturated than the older Tailwind v3 hexes, matching the live site.
const stops = [
  [1.35, '#fe9a00'], // amber-500
  [18.48, '#5ea500'], // lime-400
  [38.35, '#009966'], // emerald-400
  [58.63, '#00a6f4'], // sky-500
  [79.7, '#ad46ff'], // purple-500
  [100, '#ff2056'], // rose-500
]
  .map(([offset, color]) => `<stop offset="${offset}%" stop-color="${color}" />`)
  .join('');

// Leave a transparent margin on every side so the blob fades fully to
// transparent before the image bounds. This lets the glow be scaled below 100%
// in the app without exposing hard edges ("black bars") against the dark
// backdrop. The gradient is mapped to the blob's horizontal extent (not the
// full image) so the whole rainbow still shows across the visible glow.
const MARGIN = 170;
const cx = width / 2;
const cy = height / 2;
const rx = width / 2 - MARGIN;
const ry = height / 2 - MARGIN;

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <linearGradient id="rainbow" gradientUnits="userSpaceOnUse" x1="${cx - rx}" y1="0" x2="${cx + rx}" y2="0">
      ${stops}
    </linearGradient>
    <mask id="blob">
      <ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="#fff" />
    </mask>
    <filter id="blur" x="-50%" y="-50%" width="200%" height="200%" color-interpolation-filters="linearRGB">
      <feGaussianBlur in="SourceGraphic" stdDeviation="64" />
    </filter>
  </defs>
  <g filter="url(#blur)">
    <rect width="${width}" height="${height}" fill="url(#rainbow)" mask="url(#blob)" />
  </g>
</svg>`;

await initWasm(readFileSync(join(__dirname, 'node_modules/.pnpm/@resvg+resvg-wasm@2.6.2/node_modules/@resvg/resvg-wasm/index_bg.wasm')));

const resvg = new Resvg(svg, { fitTo: { mode: 'width', value: width } });
const pngBuffer = resvg.render().asPng();

const outputPath = join(__dirname, 'public', 'rainbow.png');
writeFileSync(outputPath, pngBuffer);
console.log(`Gradient saved to ${outputPath}`);
console.log(`Dimensions: ${width}x${height}`);
