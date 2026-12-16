import { PLATFORM_ART, isPlatformId } from '@qiu-creator/platform-icons';
import { Image } from 'expo-image';
import React, { useMemo } from 'react';

const TILE = 24;
const RADIUS = 0.27;

/** The platform's icon as an SVG string: the same art the Mac app draws (platform-icons). */
export function platformMarkSvg(platform: string): string {
  const art = isPlatformId(platform) ? PLATFORM_ART[platform] : null;
  const g = art === null ? 0 : art.scale;
  const shift = (TILE - TILE * g) / 2;
  const glyph =
    art === null
      ? '<circle cx="12" cy="12" r="4" fill="#fff"/>'
      : `<g transform="translate(${String(shift)} ${String(shift)}) scale(${String(g)})">${
          art.echo === undefined
            ? ''
            : `<path d="${art.path}" fill="${art.echo.cyan}" transform="translate(${String(-art.echo.offset)} ${String(-art.echo.offset)})"/><path d="${art.path}" fill="${art.echo.red}" transform="translate(${String(art.echo.offset)} ${String(art.echo.offset)})"/>`
        }<path d="${art.path}" fill="#fff"/></g>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${String(TILE)} ${String(TILE)}" width="96" height="96"><rect width="${String(TILE)}" height="${String(TILE)}" rx="${String(TILE * RADIUS)}" fill="${art === null ? '#8A8F98' : art.color}"/>${glyph}</svg>`;
}

/** A platform's brand tile, drawn from the shared platform-icons art. */
export function PlatformMark(props: { platform: string; size: number }): React.JSX.Element {
  const uri = useMemo(
    () => `data:image/svg+xml;utf8,${encodeURIComponent(platformMarkSvg(props.platform))}`,
    [props.platform],
  );
  return (
    <Image
      source={{ uri }}
      style={{ width: props.size, height: props.size }}
      contentFit="contain"
      accessibilityElementsHidden
    />
  );
}
