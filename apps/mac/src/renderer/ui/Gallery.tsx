import { DialogTitle } from '@ui-sdk/react/dialog';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { ModalShell } from '../Dialog.js';
import { t } from '../i18n.js';
import { AdaptiveToolbar, useContainerWidth, type ToolGroup } from './AdaptiveToolbar.js';
import { UiButton, UiIconButton } from './Button.js';
import { ModeSwitch, type WorkMode } from './ModeSwitch.js';
import { FieldOrigin, SuggestPill, TagPill } from './Pills.js';
import { SaveState, StatusLabel } from './Status.js';
import { TextField } from './TextField.js';
import { UiCard, UiListRow } from './Truncate.js';

/*
 * 元件總覽 (QC-161 M2-2): every v2 shared component in the order of the
 * Token board's component area, for development runs in v2 only. The
 * toolbar demos run at a range of container widths so each collapse step shows.
 */

/** The editor toolbar; what goes into 更多 first follows board 04 ③. */
function editorGroups(press: (label: string) => void): ToolGroup[] {
  const item = (
    id: string,
    label: string,
    icon: Parameters<typeof UiIconButton>[0]['icon'],
    extra: { moreRank?: number; iconRank?: number; iconOnly?: boolean } = {},
  ) => ({
    id,
    label,
    icon,
    ...extra,
    onSelect: () => {
      press(label);
    },
  });
  return [
    {
      id: 'history',
      items: [
        item('undo', t('ui.tbUndo'), 'undo', { iconOnly: true }),
        item('redo', t('ui.tbRedo'), 'redo', { iconOnly: true }),
      ],
    },
    { id: 'block', items: [item('paragraph', t('ui.tbParagraph'), 'heading', { iconRank: 1 })] },
    {
      id: 'marks',
      items: [
        item('bold', t('ui.tbBold'), 'bold', { iconOnly: true, moreRank: 5 }),
        item('italic', t('ui.tbItalic'), 'italic', { iconOnly: true, moreRank: 6 }),
        item('underline', t('ui.tbUnderline'), 'underline', { iconOnly: true, moreRank: 1 }),
      ],
    },
    {
      id: 'lists',
      items: [
        item('bullets', t('ui.tbBullets'), 'listBullet', { iconOnly: true, moreRank: 3 }),
        item('numbers', t('ui.tbNumbers'), 'listOrdered', { iconOnly: true, moreRank: 2 }),
      ],
    },
    {
      id: 'insert',
      items: [
        item('link', t('ui.tbLink'), 'link', { iconOnly: true, moreRank: 4 }),
        item('insert', t('ui.tbInsert'), 'plus', { iconRank: 2 }),
      ],
    },
  ];
}

/** Labelled actions that drop to icons first, then into 「更多」. */
function actionGroups(press: (label: string) => void): ToolGroup[] {
  const on = (label: string) => () => {
    press(label);
  };
  return [
    {
      id: 'ai',
      items: [
        {
          id: 'improve',
          label: t('ui.tbAiImprove'),
          icon: 'spark',
          variant: 'ai',
          iconRank: 2,
          onSelect: on(t('ui.tbAiImprove')),
        },
        {
          id: 'sync',
          label: t('ui.tbSync'),
          icon: 'sync',
          iconRank: 1,
          moreRank: 4,
          onSelect: on(t('ui.tbSync')),
        },
      ],
    },
    {
      id: 'inspect',
      items: [
        {
          id: 'history',
          label: t('ui.tbHistory'),
          icon: 'history',
          iconOnly: true,
          moreRank: 1,
          onSelect: on(t('ui.tbHistory')),
        },
        {
          id: 'assets',
          label: t('ui.tbAssets'),
          icon: 'image',
          iconOnly: true,
          moreRank: 2,
          onSelect: on(t('ui.tbAssets')),
        },
        {
          id: 'props',
          label: t('ui.tbProps'),
          icon: 'sliders',
          iconOnly: true,
          moreRank: 3,
          onSelect: on(t('ui.tbProps')),
        },
        {
          id: 'preview',
          label: t('ui.tbPreview'),
          icon: 'eye',
          iconOnly: true,
          onSelect: on(t('ui.tbPreview')),
        },
      ],
    },
  ];
}

function DemoFrame({
  width,
  resizable = false,
  children,
}: {
  width?: number;
  resizable?: boolean;
  children: ReactNode;
}) {
  const [ref, measured] = useContainerWidth<HTMLDivElement>();
  return (
    <figure className="ui-demo">
      <div
        ref={ref}
        className={resizable ? 'ui-demo__box ui-demo__box--resizable' : 'ui-demo__box'}
        style={width === undefined ? undefined : { width }}
        data-frame={width === undefined ? 'resizable' : String(width)}
        data-width={measured === null ? undefined : String(Math.round(measured))}
      >
        {children}
      </div>
      <figcaption className="ui-demo__cap mono">
        {t('ui.containerWidth', {
          width: measured === null ? '—' : String(Math.round(measured)),
        })}
      </figcaption>
    </figure>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="ui-gallery__sec" aria-label={title}>
      <h3 className="ui-gallery__h">{title}</h3>
      {children}
    </section>
  );
}

/** 元件總覽 in its own wide dialog: 設定's column is too narrow for the toolbar demos. */
export function ComponentGalleryDialog({ onClose }: { onClose: () => void }) {
  const panel = useRef<HTMLElement>(null);
  return (
    <ModalShell dismissible onClose={onClose} initialFocus={() => panel.current}>
      <section ref={panel} className="ui-sheet" tabIndex={-1}>
        <header className="ui-sheet__head">
          <DialogTitle className="ui-gallery__title">{t('ui.galleryTitle')}</DialogTitle>
          <UiIconButton variant="ghost" icon="close" label={t('common.close')} onClick={onClose} />
        </header>
        <div className="ui-sheet__body">
          <ComponentGallery />
        </div>
      </section>
    </ModalShell>
  );
}

function ComponentGallery() {
  const [mode, setMode] = useState<WorkMode>('create');
  const [tags, setTags] = useState<string[]>([t('ui.sampleTag')]);
  const [last, setLast] = useState('');
  const editor = useMemo(() => editorGroups(setLast), []);
  const actions = useMemo(() => actionGroups(setLast), []);

  return (
    <div className="ui-gallery">
      <p className="ui-gallery__hint">{t('ui.galleryHint')}</p>
      <p className="ui-gallery__log" role="status">
        {last === '' ? '' : t('ui.pressed', { label: last })}
      </p>

      <Section title={t('ui.gButtons')}>
        <div className="ui-gallery__row">
          <UiButton variant="primary">{t('ui.primary')}</UiButton>
          <UiButton variant="secondary">{t('ui.secondary')}</UiButton>
          <UiButton variant="ghost">{t('ui.ghost')}</UiButton>
          <UiButton variant="ai" icon="spark">
            {t('ui.ai')}
          </UiButton>
          <UiButton variant="danger" icon="trash">
            {t('ui.delete')}
          </UiButton>
          <UiIconButton variant="secondary" icon="more" label={t('ui.more')} />
        </div>
      </Section>

      <Section title={t('ui.gInputs')}>
        <div className="ui-gallery__inputs">
          <TextField label={t('ui.inputPlain')} hideLabel defaultValue={t('ui.inputPlain')} />
          <TextField
            label={t('ui.inputFocus')}
            hideLabel
            defaultValue={t('ui.inputFocus')}
            className="ui-field--demo-focus"
          />
          <TextField
            label={t('ui.inputError')}
            hideLabel
            defaultValue={t('ui.inputError')}
            error={t('ui.inputErrorMessage')}
          />
        </div>
      </Section>

      <Section title={t('ui.gStatus')}>
        <div className="ui-gallery__row">
          {/* Sets wrap whole, so no label is left alone on a line. */}
          <span className="ui-gallery__set">
            <StatusLabel status="ready" />
            <StatusLabel status="incomplete" />
            <StatusLabel status="blocked" />
          </span>
          <span className="ui-gallery__set">
            <StatusLabel status="unconfigured" />
            <StatusLabel status="processing" />
          </span>
        </div>
      </Section>

      <Section title={t('ui.gSave')}>
        <div className="ui-gallery__row">
          <span className="ui-gallery__set">
            <SaveState state="saved" />
            <SaveState state="unsaved" />
            <SaveState state="saving" />
          </span>
          <span className="ui-gallery__set">
            <SaveState
              state="failed"
              onRetry={() => {
                setLast(t('ui.retry'));
              }}
            />
            <SaveState
              state="conflict"
              onCompare={() => {
                setLast(t('ui.compare'));
              }}
            />
            <SaveState state="readOnly" />
          </span>
        </div>
      </Section>

      <Section title={t('ui.gPills')}>
        <div className="ui-gallery__row">
          {tags.map((tag) => (
            <TagPill
              key={tag}
              tag={tag}
              onRemove={() => {
                setTags((all) => all.filter((x) => x !== tag));
                setLast(t('ui.removeTag', { tag }));
              }}
            />
          ))}
          <SuggestPill
            label={t('ui.suggest')}
            onAccept={() => {
              setLast(t('ui.suggest'));
            }}
          />
          <FieldOrigin
            origin="ai"
            onUndo={() => {
              setLast(t('ui.undoFill'));
            }}
          />
          <FieldOrigin origin="manual" />
        </div>
      </Section>

      <Section title={t('ui.gModes')}>
        <ModeSwitch value={mode} onChange={setMode} />
      </Section>

      <Section title={t('ui.gToolbar')}>
        <div className="ui-gallery__frames" data-demo="editor">
          <DemoFrame resizable>
            <AdaptiveToolbar label={t('ui.toolbarLabel')} groups={editor} />
          </DemoFrame>
          {[480, 400, 340, 300, 260, 220, 180, 140].map((w) => (
            <DemoFrame key={w} width={w}>
              <AdaptiveToolbar label={t('ui.toolbarLabel')} groups={editor} />
            </DemoFrame>
          ))}
        </div>
        <div className="ui-gallery__frames" data-demo="actions">
          {[420, 340, 300, 240, 200, 160].map((w) => (
            <DemoFrame key={w} width={w}>
              <AdaptiveToolbar label={t('ui.actionsLabel')} groups={actions} />
            </DemoFrame>
          ))}
        </div>
      </Section>

      <Section title={t('ui.gCards')}>
        <div className="ui-gallery__cards">
          {[t('ui.sampleTitleLong'), t('ui.sampleTitleShort')].map((title) => (
            <UiCard
              key={title}
              title={title}
              project={t('ui.sampleProject')}
              detail={t('ui.sampleDetail')}
              onOpen={() => {
                setLast(title);
              }}
            />
          ))}
        </div>
        <ul className="ui-gallery__rows" aria-label={t('ui.sampleList')}>
          {[
            {
              title: t('ui.sampleTitleLong'),
              project: t('ui.sampleProject'),
              detail: t('ui.sampleDetail'),
            },
            {
              title: t('ui.sampleTitleShort'),
              project: t('ui.sampleProjectShort'),
              detail: t('ui.sampleDetail'),
            },
          ].map(({ title, project, detail }) => (
            <li key={title}>
              <UiListRow
                title={title}
                project={project}
                detail={detail}
                onOpen={() => {
                  setLast(title);
                }}
              />
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}
