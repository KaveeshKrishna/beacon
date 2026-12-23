import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(here, "assets", "photos");
mkdirSync(outDir, { recursive: true });

const scenes = [
  {
    file: "photo-01.jpg",
    title: "STUDIO DESK CHECK-IN",
    sub: "SYNTHETIC DEMO CAPTURE · 960×720",
    bg1: "#1b1f27",
    bg2: "#2f3848",
    accent: "#FF6A45",
    shapes: `
      <rect x="110" y="455" width="740" height="28" rx="6" fill="#0f1217" opacity="0.9"/>
      <rect x="145" y="483" width="22" height="170" fill="#0f1217" opacity="0.8"/>
      <rect x="793" y="483" width="22" height="170" fill="#0f1217" opacity="0.8"/>
      <rect x="305" y="255" width="350" height="185" rx="14" fill="#101319" stroke="#475569" stroke-width="5"/>
      <rect x="323" y="273" width="314" height="149" rx="6" fill="#1f2937"/>
      <path d="M350 375 L415 330 L485 352 L565 298 L615 320" fill="none" stroke="#FF6A45" stroke-width="4" stroke-linecap="round"/>
      <circle cx="565" cy="298" r="7" fill="#FF6A45"/>
      <rect x="445" y="440" width="70" height="16" fill="#334155"/>
      <rect x="180" y="388" width="58" height="67" rx="10" fill="#d6d3d1" opacity="0.88"/>
      <rect x="238" y="405" width="16" height="32" rx="8" fill="none" stroke="#d6d3d1" stroke-width="6" opacity="0.88"/>
      <rect x="710" y="340" width="72" height="115" rx="12" fill="#0b0d11" stroke="#64748b" stroke-width="3"/>
      <rect x="720" y="356" width="52" height="82" rx="5" fill="#1e293b"/>
    `,
  },
  {
    file: "photo-02.jpg",
    title: "PEARL DISTRICT COURTYARD",
    sub: "SYNTHETIC DEMO CAPTURE · 960×720",
    bg1: "#242830",
    bg2: "#4b3e36",
    accent: "#FF6A45",
    shapes: `
      <rect x="0" y="495" width="960" height="225" fill="#17191d"/>
      <rect x="70" y="170" width="210" height="340" fill="#1f242c"/>
      <rect x="315" y="120" width="290" height="390" fill="#2c2928"/>
      <rect x="645" y="210" width="250" height="300" fill="#20252e"/>
      <g fill="#fbbf24" opacity="0.28">
        <rect x="100" y="210" width="44" height="58" rx="3"/><rect x="170" y="210" width="44" height="58" rx="3"/>
        <rect x="100" y="300" width="44" height="58" rx="3"/><rect x="170" y="300" width="44" height="58" rx="3"/>
        <rect x="355" y="170" width="52" height="64" rx="3"/><rect x="435" y="170" width="52" height="64" rx="3"/><rect x="515" y="170" width="52" height="64" rx="3"/>
        <rect x="355" y="265" width="52" height="64" rx="3"/><rect x="515" y="265" width="52" height="64" rx="3"/>
        <rect x="685" y="255" width="48" height="56" rx="3"/><rect x="765" y="255" width="48" height="56" rx="3"/>
      </g>
      <circle cx="805" cy="115" r="36" fill="#FF6A45" opacity="0.72"/>
      <path d="M0 540 L960 540" stroke="#334155" stroke-width="2" stroke-dasharray="18 14"/>
    `,
  },
  {
    file: "photo-03.jpg",
    title: "TRANSIT PLATFORM NORTH",
    sub: "SYNTHETIC DEMO CAPTURE · 960×720",
    bg1: "#11161e",
    bg2: "#1f2e3c",
    accent: "#38bdf8",
    shapes: `
      <polygon points="0,470 960,470 960,720 0,720" fill="#0d1117"/>
      <polygon points="0,470 960,470 960,492 0,492" fill="#f59e0b" opacity="0.75"/>
      <rect x="90" y="150" width="780" height="22" rx="4" fill="#334155"/>
      <rect x="190" y="172" width="18" height="298" fill="#1e293b"/>
      <rect x="752" y="172" width="18" height="298" fill="#1e293b"/>
      <rect x="360" y="220" width="240" height="86" rx="10" fill="#090d12" stroke="#475569" stroke-width="4"/>
      <rect x="385" y="245" width="128" height="12" rx="4" fill="#38bdf8" opacity="0.85"/>
      <rect x="385" y="268" width="84" height="10" rx="4" fill="#94a3b8" opacity="0.65"/>
      <circle cx="565" cy="262" r="14" fill="#FF6A45" opacity="0.85"/>
    `,
  },
  {
    file: "photo-04.jpg",
    title: "PARK TRAILHEAD OVERLOOK",
    sub: "SYNTHETIC DEMO CAPTURE · 960×720",
    bg1: "#162420",
    bg2: "#2c463c",
    accent: "#FF6A45",
    shapes: `
      <circle cx="715" cy="175" r="56" fill="#FF6A45" opacity="0.78"/>
      <path d="M0 440 Q240 270 490 405 T960 360 L960 720 L0 720 Z" fill="#1d322a"/>
      <path d="M0 500 Q310 385 600 475 T960 445 L960 720 L0 720 Z" fill="#12211c"/>
      <path d="M405 720 Q460 595 510 520 Q535 480 545 450" fill="none" stroke="#9ca3af" stroke-width="26" opacity="0.24" stroke-linecap="round"/>
      <path d="M180 465 L210 375 L240 465 Z" fill="#0d1915"/>
      <path d="M235 475 L265 395 L295 475 Z" fill="#0d1915"/>
      <path d="M815 470 L845 365 L875 470 Z" fill="#0d1915"/>
    `,
  },
];

for (const scene of scenes) {
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="960" height="720" viewBox="0 0 960 720">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="${scene.bg1}"/>
          <stop offset="100%" stop-color="${scene.bg2}"/>
        </linearGradient>
      </defs>
      <rect width="960" height="720" fill="url(#bg)"/>
      ${scene.shapes}
      <!-- Subtle camera viewfinder reticles -->
      <g fill="none" stroke="#f5f3ee" stroke-width="2" opacity="0.28">
        <path d="M40 76 L40 40 L76 40"/>
        <path d="M884 40 L920 40 L920 76"/>
        <path d="M40 644 L40 680 L76 680"/>
        <path d="M884 680 L920 680 L920 644"/>
      </g>
      <circle cx="882" cy="72" r="8" fill="${scene.accent}" opacity="0.9"/>
      <circle cx="480" cy="360" r="22" fill="none" stroke="#f5f3ee" stroke-width="1.5" opacity="0.18"/>
    </svg>
  `;
  const target = path.join(outDir, scene.file);
  await sharp(Buffer.from(svg))
    .jpeg({ quality: 82, mozjpeg: true })
    .toFile(target);
  console.log(`Generated ${target}`);
}
