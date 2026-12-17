import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

/** A real PNG generated in memory. */
export async function pngBytes(width = 800, height = 600, color = '#3366ff'): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: color } })
    .png()
    .toBuffer();
}

/** A real PNG of a small drawing (SVG). */
export async function drawnPng(svg: string): Promise<Buffer> {
  return sharp(Buffer.from(svg)).png().toBuffer();
}

/**
 * A real JPEG with EXIF capture time, camera and a GPS position (QC-142: the
 * service reads the first two and never the position).
 */
export async function exifPhotoBytes(color = '#336699'): Promise<Buffer> {
  return sharp({ create: { width: 640, height: 480, channels: 3, background: color } })
    .jpeg()
    .withExif({
      IFD0: { Make: 'Canon', Model: 'Canon EOS R5', DateTime: '2026:10:02 09:00:00' },
      IFD2: { DateTimeOriginal: '2026:10:01 08:30:15' },
      IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '35/1 0/1 4049/100' },
    })
    .toBuffer();
}

/** Minimal ISO-BMFF header (`ftyp isom`) that magic-byte sniffing recognizes as video/mp4. */
export function mp4Bytes(totalSize = 64 * 1024): Buffer {
  const ftyp = Buffer.from([
    0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00,
    0x69, 0x73, 0x6f, 0x6d, 0x69, 0x73, 0x6f, 0x32,
  ]);
  const body = Buffer.alloc(Math.max(0, totalSize - ftyp.length));
  for (let i = 0; i < body.length; i++) body[i] = (i * 31 + 7) & 0xff;
  return Buffer.concat([ftyp, body]);
}

/** A ZIP archive signature: something that must never be accepted, whatever it is named. */
export function zipBytes(): Buffer {
  return Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]), Buffer.alloc(200, 1)]);
}

/**
 * A stand-in ffprobe: a shell script that prints `json` (or exits with
 * `exitCode`). Never runs the real binary, so tests do not depend on Homebrew.
 */
export function fakeFfprobe(
  dir: string,
  behaviour: { json: unknown } | { exitCode: number },
): string {
  const file = path.join(dir, 'ffprobe');
  const script =
    'json' in behaviour
      ? `#!/bin/sh\ncat <<'JSON'\n${JSON.stringify(behaviour.json)}\nJSON\n`
      : `#!/bin/sh\necho "boom" >&2\nexit ${behaviour.exitCode}\n`;
  fs.writeFileSync(file, script, { mode: 0o755 });
  return file;
}

/** A picture one can tell from the others: a sky, hills and a lamp. */
export function sceneBytes(hue: number): Promise<Buffer> {
  const at = (h: number, l: number): string => `hsl(${String((hue + h) % 360)} 55% ${String(l)}%)`;
  return sharp(
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1440">
      <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="${at(0, 30)}"/><stop offset="1" stop-color="${at(40, 75)}"/>
      </linearGradient></defs>
      <rect width="1080" height="1440" fill="url(#g)"/>
      <circle cx="${String(250 + hue)}" cy="420" r="130" fill="${at(50, 88)}"/>
      <path d="M0 980 L300 720 L560 960 L820 660 L1080 940 V1440 H0Z" fill="${at(200, 28)}"/>
      <path d="M0 1180 L420 960 L760 1160 L1080 1020 V1440 H0Z" fill="${at(210, 18)}"/>
    </svg>`),
  )
    .jpeg({ quality: 82 })
    .toBuffer();
}
