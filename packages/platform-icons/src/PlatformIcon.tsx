import type { ReactElement } from 'react';
import { PLATFORM_ART, isPlatformId, type PlatformId } from './platforms.js';

export type PlatformIconStatus = 'ok' | 'warn';

export interface PlatformIconProps {
  /** One of the four platform ids; anything else draws a neutral grey tile. */
  platform: PlatformId | (string & {});
  size?: number;
  /** Fill state drawn as a dot at the tile's lower right: all filled, or something left. */
  status?: PlatformIconStatus;
  /**
   * The platform's name. Give it when the icon stands alone (it becomes the accessible name); leave
   * it out beside the name, where the icon is decoration.
   */
  label?: string;
  className?: string;
}

const TILE_RADIUS = 0.27;

/**
 * A platform's own icon on a rounded tile in its brand colour (QC-198): the one place the app and
 * the later iPad app draw a platform from. Plain SVG, no Electron.
 */
export function PlatformIcon({
  platform,
  size = 16,
  status,
  label,
  className,
}: PlatformIconProps): ReactElement {
  const known = isPlatformId(platform);
  const art = known ? PLATFORM_ART[platform] : null;
  const s = 24;
  const dot = Math.min(10, Math.max(8, Math.round(size * 0.56)));
  const g = art === null ? 0 : art.scale;
  const shift = (s - s * g) / 2;
  const glyph =
    art === null ? null : `translate(${String(shift)} ${String(shift)}) scale(${String(g)})`;
  const a11y =
    label === undefined
      ? ({ 'aria-hidden': true } as const)
      : ({ role: 'img', 'aria-label': label } as const);
  return (
    <span
      className={`pi${className === undefined ? '' : ` ${className}`}`}
      data-platform-icon={known ? platform : 'unknown'}
      data-stand-in={art?.standIn === true ? '' : undefined}
      style={{ width: size, height: size }}
      {...a11y}
    >
      <svg viewBox={`0 0 ${String(s)} ${String(s)}`} width={size} height={size} focusable="false">
        <rect
          width={s}
          height={s}
          rx={s * TILE_RADIUS}
          fill={art === null ? '#8A8F98' : art.color}
          stroke={platform === 'douyin' ? 'rgb(255 255 255 / .22)' : 'none'}
          strokeWidth={1}
        />
        {art === null || glyph === null ? (
          <circle cx={12} cy={12} r={4} fill="#fff" />
        ) : (
          <g transform={glyph}>
            {art.echo !== undefined && (
              <>
                <path
                  d={art.path}
                  fill={art.echo.cyan}
                  transform={`translate(${String(-art.echo.offset)} ${String(-art.echo.offset)})`}
                />
                <path
                  d={art.path}
                  fill={art.echo.red}
                  transform={`translate(${String(art.echo.offset)} ${String(art.echo.offset)})`}
                />
              </>
            )}
            <path d={art.path} fill="#fff" />
          </g>
        )}
      </svg>
      {status !== undefined && (
        <span
          className="pi__dot"
          data-status={status}
          style={{ width: dot, height: dot, fontSize: Math.round(dot * 0.7) }}
        >
          <svg viewBox="0 0 10 10" width="100%" height="100%" aria-hidden="true" focusable="false">
            {status === 'ok' ? (
              <path
                d="M2.4 5.2 4.2 7 7.6 3.2"
                fill="none"
                stroke="#fff"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ) : (
              <path
                d="M5 2.2v3.2M5 7.3v.1"
                fill="none"
                stroke="#fff"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            )}
          </svg>
        </span>
      )}
    </span>
  );
}
