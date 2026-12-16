import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from '@ui-sdk/react/menu';
import { PlatformIcon } from '@qiu-creator/platform-icons';
import { Tabs, TabsList, TabsTab } from '@ui-sdk/react/tabs';
import { animate, motion, useMotionValue } from 'motion/react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { PLATFORM_NAME_KEY } from '@qiu-creator/platform-preview';
import { t } from '../i18n.js';
import { Icon } from '../Icon.js';
import { springOf, tween } from '../motion.js';
import { moves, useMotionMode } from '../motion-mode.js';
import { isShown } from '../tab-active.js';
import { startOnChecked } from '../ui-sdk-fixes.js';
import { BodyScreen, FeedScreen, statusBarColor, screenTone } from './PhoneScreens.js';
import {
  PHONE_SCREENS,
  SCREENS,
  type PhoneActions,
  type PhoneModel,
  type Screen,
} from './phone-model.js';
import {
  clampPan,
  restingPan,
  FIT_HEIGHT,
  PHONE_H,
  PHONE_W,
  pinchZoom,
  scaleFor,
  stepZoom,
  SWIPE_PX,
  ZOOM_STEPS,
  zoomKey,
  type ZoomChoice,
} from './preview-prefs.js';

/** Width of one screen inside the bezel (390 − 2 × 11). */
const PAGE_W = PHONE_W - 22;

const SCREEN_LABEL = {
  publish: 'previewPanel.screenPublish',
  feed: 'previewPanel.screenFeed',
  body: 'previewPanel.screenBody',
} as const;

export function zoomLabel(choice: ZoomChoice): string {
  if (choice.kind === 'fit-height') return t('previewPanel.fitHeight');
  if (choice.kind === 'fit-width') return t('previewPanel.fitWidth');
  return '';
}

function useStageSize(ref: React.RefObject<HTMLElement | null>): { w: number; h: number } {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) return;
    const read = () => {
      setSize({ w: el.clientWidth, h: el.clientHeight });
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => {
      ro.disconnect();
    };
  }, [ref]);
  return size;
}

export interface PreviewStageProps {
  model: PhoneModel;
  actions: PhoneActions;
  screen: Screen;
  /** v2 (QC-161 M2-4): the screens this mode offers (適配: 發布資料; 發布: 刷到時, 正文). */
  screens?: readonly Screen[];
  onScreen: (screen: Screen) => void;
  zoom: ZoomChoice;
  onZoom: (zoom: ZoomChoice) => void;
  /** 發布資料 (QC-138): the cards shown instead of the phone on the first screen. */
  publish: ReactNode;
  /** 發布資料's own buttons (AI 從正文提取), right of the screen tabs instead of the zoom. */
  publishTools: ReactNode;
  /** v2 (QC-161 M5): tools beside the zoom on the phone screens (跟隨 on 正文). */
  phoneTools?: ReactNode;
  /** 發布 (QC-215): the check chip, at the toolbar's end. */
  checkChip?: ReactNode;
  /** Bumped when follow should scroll the body screen to the current block. */
  followTick: number;
  /** Follow scrolls smoothly unless reduced motion. */
  follow: boolean;
  /** Shown under the screen tabs on 正文 (公眾號's 排版 row, QC-136). */
  bodyBar?: ReactNode;
  /** The stage's corner note on 正文 instead of 「模擬」 (「預覽＝貼進後台的樣子」). */
  bodyNote?: string;
  /** QC-223: side-by-side delivery card beside the phone preview (WeChat MP in v2 publish). */
  sideCard?: ReactNode;
  /** QC-223: hide the floating simulation badge inside the stage when shown in the side card. */
  hideSimNote?: boolean;
}

/**
 * The stage (QC-084, PT-20261123-001 v2): the screen tabs 發布資料｜刷到時｜正文,
 * the phone at a fixed device size scaled by the zoom choice, position dots and
 * the zoom pill. QC-138: 發布資料 is cards without the phone (PT-20261129-003);
 * the phone shows 刷到時 and 正文. Only the current screen scrolls; the stage
 * itself never does.
 * Two-finger horizontal swipes and ←／→ on the tabs switch screens; ⌘0,
 * ⌘＋／⌘－ and pinching zoom while the pointer or focus is in the stage; with
 * the phone larger than the stage, hold Space and drag to pan.
 */
export function PreviewStage({
  model,
  actions,
  screen,
  screens = SCREENS,
  onScreen,
  zoom,
  onZoom,
  publish,
  publishTools,
  phoneTools,
  checkChip,
  followTick,
  follow,
  bodyBar,
  bodyNote,
  sideCard,
  hideSimNote = false,
}: PreviewStageProps) {
  const mode = useMotionMode();
  const animated = moves(mode);
  const boxRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const size = useStageSize(stageRef);
  const scale = size.w === 0 ? 1 : scaleFor(zoom, size);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [spaceDown, setSpaceDown] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const pinching = useRef(false);
  const hover = useRef(false);
  const onPhone = screen !== 'publish';
  // On 發布資料 the phone (hidden) stays on 刷到時.
  const index = onPhone ? PHONE_SCREENS.indexOf(screen) : 0;
  const pagerX = useMotionValue(-index * PAGE_W);
  const phoneW = PHONE_W * scale;
  const phoneH = PHONE_H * scale;
  const shownPan = clampPan(pan, { w: phoneW, h: phoneH }, size);
  // Latest values for the native listeners below.
  const live = useRef({ scale, size, screen, screens, onScreen, onZoom });
  live.current = { scale, size, screen, screens, onScreen, onZoom };

  // Screen switch: a horizontal slide (base), or a jump without full motion.
  useEffect(() => {
    const to = -index * PAGE_W;
    if (!animated) {
      pagerX.set(to);
      return;
    }
    const a = animate(pagerX, to, tween('base'));
    return () => {
      a.stop();
    };
  }, [index, animated, pagerX]);

  // Pinch (ctrl-wheel) and two-finger horizontal swipes need a non-passive listener.
  useEffect(() => {
    const el = stageRef.current;
    if (el === null) return;
    let swipe = 0;
    let locked = false;
    let idle: ReturnType<typeof setTimeout> | null = null;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) {
        e.preventDefault();
        pinching.current = true;
        live.current.onZoom(pinchZoom(live.current.scale, e.deltaY));
        return;
      }
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
      e.preventDefault();
      if (idle !== null) clearTimeout(idle);
      idle = setTimeout(() => {
        swipe = 0;
        locked = false;
      }, 220);
      if (locked) return;
      swipe += e.deltaX;
      if (Math.abs(swipe) < SWIPE_PX) return;
      const i = live.current.screens.indexOf(live.current.screen) + (swipe > 0 ? 1 : -1);
      // 發布資料 scrolls its cards; a sideways swipe there only moves on to 刷到時.
      const next = live.current.screens[i];
      locked = true;
      swipe = 0;
      if (next !== undefined) live.current.onScreen(next);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
      if (idle !== null) clearTimeout(idle);
    };
  }, []);

  // ⌘0 / ⌘＋ / ⌘－ only while the pointer or focus is in the stage; elsewhere the App's own zoom.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = boxRef.current;
      // `hover` is left on when the tab goes behind under the pointer (QC-273).
      if (el === null || !isShown(el) || e.isComposing) return;
      const inside = hover.current || el.contains(document.activeElement);
      if (!inside) return;
      const k = zoomKey(e);
      if (k !== null) {
        e.preventDefault();
        e.stopPropagation();
        pinching.current = false;
        live.current.onZoom(
          k === 'fit' ? FIT_HEIGHT : stepZoom(live.current.scale, k === 'in' ? 1 : -1),
        );
        return;
      }
      if (e.key === ' ' && !e.repeat && !isInteractive(e.target)) {
        e.preventDefault();
        setSpaceDown(true);
      }
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.key === ' ') setSpaceDown(false);
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onUp, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', onUp, true);
    };
  }, []);

  // A new zoom choice from the pill or keys puts the phone back at rest: centred when it fits,
  // else with its top just under the screen tabs (nothing floats over the top of the phone).
  const measured = size.w > 0;
  useEffect(() => {
    if (!measured || pinching.current) return;
    // Only a new choice (or the first measurement) moves it; resizing keeps the pan.
    const { scale: s, size: at } = live.current;
    setPan(restingPan({ w: PHONE_W * s, h: PHONE_H * s }, at));
  }, [zoom, measured]);

  // Follow: bring the current block of the body screen into view.
  useEffect(() => {
    if (followTick === 0 || screen !== 'body') return;
    const page = stageRef.current?.querySelector<HTMLElement>('[data-screen="body"]');
    const block = page?.querySelector<HTMLElement>('.curp');
    if (page == null || block == null) return;
    const top =
      (block.getBoundingClientRect().top - page.getBoundingClientRect().top) / scale +
      page.scrollTop -
      160;
    page.scrollTo({ top: Math.max(0, top), behavior: follow && animated ? 'smooth' : 'auto' });
  }, [followTick, screen, scale, follow, animated]);

  // The first layout after the stage is measured jumps into place: nothing springs in from scale 1.
  const settled = useRef(false);
  useEffect(() => {
    if (measured) settled.current = true;
  }, [measured]);
  const spring =
    animated && settled.current && !pinching.current ? springOf('snappy') : { duration: 0 };
  const zoomed = scale * 100;

  return (
    <div
      ref={boxRef}
      className="pv-stagebox"
      onPointerEnter={() => {
        hover.current = true;
      }}
      onPointerLeave={() => {
        hover.current = false;
      }}
    >
      {/* Screen tabs on the left, zoom on the right: a bar above the stage, never over the phone (QC-085). */}
      <div className="pv-stage__bar">
        {/* Tab keys and ARIA are UI SDK's Tabs (QC-124); the stage below shows the chosen screen. */}
        <Tabs
          className="pv-stage__tabset"
          value={screen}
          onValueChange={(next) => {
            if (next !== null) onScreen(next);
          }}
        >
          <TabsList
            className="seg pv-stage__screens"
            aria-label={t('previewPanel.screens')}
            hidden={screens.length < 2}
          >
            {screens.map((s) => (
              <TabsTab key={s} value={s} data-screen-tab={s}>
                {t(SCREEN_LABEL[s])}
              </TabsTab>
            ))}
          </TabsList>
        </Tabs>
        {!onPhone && publishTools}
        {onPhone && phoneTools}
        <div className="pv-zoom" role="group" aria-label={t('previewPanel.zoom')} hidden={!onPhone}>
          <button
            type="button"
            aria-label={t('previewPanel.zoomOut')}
            title={`${t('previewPanel.zoomOut')} ⌘−`}
            onClick={() => {
              onZoom(stepZoom(scale, -1));
            }}
          >
            <Icon name="minus" size={14} />
          </button>
          {/* Keys, focus and dismissal are UI SDK's Menu (QC-124). */}
          <Menu
            open={menuOpen}
            modal={false}
            onOpenChange={(next) => {
              setMenuOpen(next);
            }}
          >
            <MenuTrigger className="pv-zoom__val">
              {zoomLabel(zoom)}
              <span className="pv-zoom__pct">{`${String(Math.round(zoomed))}%`}</span>
            </MenuTrigger>
            {menuOpen && (
              <ZoomMenu
                zoom={zoom}
                onPick={(z) => {
                  setMenuOpen(false);
                  onZoom(z);
                }}
              />
            )}
          </Menu>
          <button
            type="button"
            aria-label={t('previewPanel.zoomIn')}
            title={`${t('previewPanel.zoomIn')} ⌘＋`}
            onClick={() => {
              onZoom(stepZoom(scale, 1));
            }}
          >
            <Icon name="plus" size={14} />
          </button>
        </div>
        {checkChip}
      </div>
      {screen === 'body' && bodyBar}
      {!onPhone && publish}
      <div
        ref={stageRef}
        hidden={!onPhone}
        className={`pv-stage${sideCard !== undefined ? ' pv-stage--split' : ''}${spaceDown ? ' pv-stage--pan' : ''}${dragging ? ' pv-stage--panning' : ''}`}
        onPointerDown={(e) => {
          if (!spaceDown) return;
          e.preventDefault();
          const start = { x: e.clientX - shownPan.x, y: e.clientY - shownPan.y };
          setDragging(true);
          const move = (ev: PointerEvent) => {
            setPan({ x: ev.clientX - start.x, y: ev.clientY - start.y });
          };
          const up = () => {
            setDragging(false);
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
          };
          window.addEventListener('pointermove', move);
          window.addEventListener('pointerup', up);
        }}
      >
        {!hideSimNote && (
          <span className="pv-stage__sim" title={t('library.simulationNote')}>
            <PlatformIcon
              platform={model.platform}
              size={12}
              label={t(PLATFORM_NAME_KEY[model.platform])}
            />
            {screen === 'body' && bodyNote !== undefined ? bodyNote : t('previewPanel.simulated')}
          </span>
        )}

        <motion.div
          className="pv-phwrap"
          style={measured ? undefined : { visibility: 'hidden' }}
          initial={false}
          animate={{ width: phoneW, height: phoneH, x: shownPan.x, y: shownPan.y }}
          transition={dragging ? { duration: 0 } : spring}
          onAnimationComplete={() => {
            pinching.current = false;
          }}
        >
          <motion.div
            className="pv-phone"
            data-tone={screenTone(model.platform, screen)}
            initial={false}
            animate={{ scale }}
            transition={spring}
            aria-label={t('previewPanel.phone')}
            role="group"
          >
            <div
              className="pv-phone__bar"
              style={{ background: statusBarColor(model.platform, screen) }}
              aria-hidden="true"
            >
              <span>9:41</span>
              <span className="pv-phone__sig">
                <i />
                <i />
                <i />
                <b />
              </span>
            </div>
            <motion.div className="pv-pager" style={{ x: pagerX }}>
              {PHONE_SCREENS.map((s) => (
                <div
                  key={s}
                  className="pv-page"
                  data-tone={screenTone(model.platform, s)}
                  aria-hidden={s !== screen}
                  inert={s !== screen}
                >
                  {s === 'feed' && <FeedScreen model={model} actions={actions} />}
                  {s === 'body' && <BodyScreen model={model} actions={actions} />}
                </div>
              ))}
            </motion.div>
          </motion.div>
        </motion.div>

        {sideCard !== undefined && <div className="pv-stage__side">{sideCard}</div>}

        <div className="pv-dots" aria-hidden="true">
          {PHONE_SCREENS.map((s) => (
            <i key={s} className={s === screen ? 'on' : undefined} />
          ))}
        </div>
      </div>
    </div>
  );
}

/** Space pans only when it would not type or press something (buttons, dnd handles, fields). */
function isInteractive(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.closest('button, input, textarea, select, a[href], [role="button"], [tabindex]') !== null
  );
}

function ZoomMenu({ zoom, onPick }: { zoom: ZoomChoice; onPick: (z: ZoomChoice) => void }) {
  const items: { z: ZoomChoice; label: string; key?: string }[] = [
    { z: FIT_HEIGHT, label: t('previewPanel.fitHeight'), key: '⌘0' },
    { z: { kind: 'fit-width' }, label: t('previewPanel.fitWidth') },
    ...ZOOM_STEPS.map((p): { z: ZoomChoice; label: string } => ({
      z: { kind: 'percent', percent: p },
      label: `${String(p)}%`,
    })),
  ];
  const keyOf = (z: ZoomChoice) => (z.kind === 'percent' ? `p${String(z.percent)}` : z.kind);
  return (
    <MenuContent
      // Opens on the zoom in use.
      ref={startOnChecked}
      className="pv-zmenu"
      aria-label={t('previewPanel.zoom')}
      side="bottom"
      align="end"
      sideOffset={6}
    >
      <MenuRadioGroup
        value={keyOf(zoom)}
        onValueChange={(value, details) => {
          details.cancel();
          const it = items.find((x) => keyOf(x.z) === value);
          if (it !== undefined) onPick(it.z);
        }}
      >
        {items.map((it, i) => (
          <MenuRadioItem
            key={it.label}
            value={keyOf(it.z)}
            label={it.label}
            className={i === 2 ? 'pv-zmenu__item pv-zmenu__sep' : 'pv-zmenu__item'}
          >
            {it.label}
            {it.key !== undefined && <kbd>{it.key}</kbd>}
          </MenuRadioItem>
        ))}
      </MenuRadioGroup>
    </MenuContent>
  );
}
