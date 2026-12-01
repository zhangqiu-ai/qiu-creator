import {
  V2_COLOR_TOKENS,
  v2Palettes,
  v2Type,
  v2VarName,
  type V2ColorToken,
} from '@qiu-creator/design-tokens';
import { Radio, RadioGroup } from '@ui-sdk/react/radio';
import { useState } from 'react';
import { Icon, type IconName } from './Icon.js';
import { t } from './i18n.js';
import { switchShell, useShell } from './shell.js';
import { UiButton } from './ui/Button.js';
import { ComponentGalleryDialog } from './ui/Gallery.js';

/**
 * 設定 › 關於, development runs only (QC-161 M2): which shell the windows
 * use, and in v2 the design sample of the v2 tokens and icons, laid out like
 * the prototype's Token board for side-by-side comparison. The packaged app
 * reports `switchable: false`, so none of this renders there.
 */
export function ShellDevSection() {
  const choice = useShell();
  const [saving, setSaving] = useState(false);
  const [gallery, setGallery] = useState(false);
  if (!choice.switchable) return null;
  return (
    <>
      {/* Narrow and in English the switch goes below its title rather than squeeze it. */}
      <div className="set-row" style={{ flexWrap: 'wrap' }}>
        <div className="set-row__k" style={{ flexBasis: 220 }}>
          {/* Title and hint show whole: they wrap instead of the row's one line. */}
          <b style={{ whiteSpace: 'normal' }}>{t('settingsPages.shellTitle')}</b>
          <span style={{ whiteSpace: 'normal' }}>{t('settingsPages.shellHint')}</span>
        </div>
        {/* Arrow keys, the one tab stop and ARIA are UI SDK's RadioGroup (QC-124). */}
        <RadioGroup
          className="seg"
          aria-label={t('settingsPages.shellTitle')}
          value={choice.shell}
          disabled={saving}
          onValueChange={(next) => {
            if (next === null || next === choice.shell) return;
            setSaving(true);
            void switchShell(next).finally(() => {
              setSaving(false);
            });
          }}
        >
          <Radio value="v1">{t('settingsPages.shellV1')}</Radio>
          <Radio value="v2">{t('settingsPages.shellV2')}</Radio>
        </RadioGroup>
      </div>
      {choice.shell === 'v2' && (
        <>
          <div className="set-row">
            <div className="set-row__k">
              <b>{t('ui.galleryTitle')}</b>
            </div>
            <UiButton
              onClick={() => {
                setGallery(true);
              }}
            >
              {t('ui.galleryOpen')}
            </UiButton>
          </div>
          {gallery && (
            <ComponentGalleryDialog
              onClose={() => {
                setGallery(false);
              }}
            />
          )}
          <DesignSpecimen />
        </>
      )}
    </>
  );
}

/** The icons PT-20261130-003 adds to the set. */
const NEW_ICONS: readonly IconName[] = [
  'bold',
  'italic',
  'underline',
  'listBullet',
  'listOrdered',
  'redo',
  'heading',
  'lock',
  'crop',
  'eye',
  'maximize',
  'code',
  'sync',
  'checkCircle',
  'alertCircle',
  'xCircle',
  'circleDashed',
  'loader',
  'sliders',
  'chevronsUpDown',
  'cloudOff',
];

function cssName(token: V2ColorToken): string {
  return v2VarName(token).replace(/^--ui-/, '--');
}

/** The v2 tokens and icons as the Token board shows them (v2 only). */
export function DesignSpecimen() {
  return (
    <section className="v2-specimen" aria-label={t('settingsPages.specimenTitle')}>
      <h2 className="v2-specimen__title">{t('settingsPages.specimenTitle')}</h2>
      <table className="v2-specimen__colors" aria-label={t('settingsPages.specimenColors')}>
        <thead>
          <tr>
            <th scope="col">{t('settingsPages.specimenColors')}</th>
            <th scope="col">{t('settingsPages.specimenLight')}</th>
            <th scope="col">{t('settingsPages.specimenDark')}</th>
          </tr>
        </thead>
        <tbody>
          {V2_COLOR_TOKENS.map((token) => (
            <tr key={token}>
              <th scope="row" className="mono">
                {cssName(token)}
              </th>
              {(['light', 'dark'] as const).map((scheme) => (
                <td key={scheme} className="mono">
                  <span
                    className="v2-specimen__swatch"
                    style={{ background: v2Palettes[scheme][token] }}
                    aria-hidden="true"
                  />
                  {v2Palettes[scheme][token].toUpperCase()}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <h3 className="v2-specimen__sub">{t('settingsPages.specimenType')}</h3>
      <ul className="v2-specimen__type">
        {Object.entries(v2Type).map(([name, style]) => (
          <li key={name} style={{ fontSize: style.size, fontWeight: style.weight }}>
            <span>{t('settingsPages.specimenTitle')}</span>
            <span className="mono v2-specimen__meta">
              {`${name} · ${String(style.size)} / ${String(style.weight)}`}
            </span>
          </li>
        ))}
      </ul>
      <h3 className="v2-specimen__sub">{t('settingsPages.specimenIcons')}</h3>
      <ul className="v2-specimen__icons">
        {NEW_ICONS.map((name) => (
          <li key={name}>
            <Icon name={name} size={16} />
            <span className="mono">{name}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
