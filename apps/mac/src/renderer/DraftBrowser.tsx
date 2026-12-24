import type { CreatorHubClient } from '@qiu-creator/api-client';
import { LOCALES, translate } from '@qiu-creator/i18n';
import type { VariantView, WorkDetail } from '@qiu-creator/contracts';
import { PlatformIcon } from '@qiu-creator/platform-icons';
import { Button } from '@ui-sdk/react/button';
import { Input } from '@ui-sdk/react/input';
import { Resizable, ResizableHandle, ResizablePanel } from '@ui-sdk/react/resizable';
import {
  useCallback,
  useSyncExternalStore,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import type { DraftCommand, DraftPlatform, DraftState } from '../shared/draft-browser.js';
import { BrowserContext, BrowserVersions } from './draft-browser-context.js';
import { useMobileDrafts } from './mobile-drafts.js';
import { Dialog } from './Dialog.js';
import { useChangeEvents } from './events.js';
import { Icon, type IconName } from './Icon.js';
import { t } from './i18n.js';
import { useSlot } from './slots.js';
import type { Tab } from './tabs.js';
import { Tip } from './Tip.js';
import { useContainerWidth } from './ui/AdaptiveToolbar.js';
import type { EditorHandles } from './work-actions.js';
import { useWorkFrameOf } from './work-v2.js';
import './draft-browser.css';

const sites: readonly DraftPlatform[] = ['wechat_mp', 'xiaohongshu'];
const domains = { wechat_mp: 'mp.weixin.qq.com', xiaohongshu: 'creator.xiaohongshu.com' };
const portal = (site: DraftPlatform) =>
  t(site === 'wechat_mp' ? 'draftBrowser.wechatPortal' : 'draftBrowser.redPortal');

function destination(text: string): DraftPlatform | undefined {
  const query = text.trim().toLowerCase();
  if (['wechat', 'wx'].includes(query)) return 'wechat_mp';
  if (query === 'xhs') return 'xiaohongshu';
  return sites.find(
    (site) =>
      [domains[site], 'https://' + domains[site], 'https://' + domains[site] + '/'].includes(
        query,
      ) ||
      LOCALES.some((locale) =>
        [
          translate(locale, `draftBrowser.${site}`),
          translate(
            locale,
            site === 'wechat_mp' ? 'draftBrowser.wechatPortal' : 'draftBrowser.redPortal',
          ),
        ].some((name) => name.toLowerCase() === query),
      ),
  );
}

function Tool({
  name,
  label,
  onClick,
  disabled,
}: {
  name: IconName;
  label: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  const button = (
    <Button
      className="ui-btn ui-btn--ghost ui-btn--sm ui-btn--icon"
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
    >
      <Icon name={name} size={15} />
    </Button>
  );
  return disabled ? button : <Tip text={label}>{button}</Tip>;
}

interface SentVersion {
  view: VariantView;
  revision: number | undefined;
}

interface Props {
  client: CreatorHubClient | null;
  tab: Tab | null;
  handles: EditorHandles;
}

export function DraftWorkspace({
  children,
  onSidebarCover,
  openWork,
  ...props
}: Props & {
  children: ReactNode;
  openWork: (work: WorkDetail) => void;
  onSidebarCover: (cover: { reveal: () => void } | null) => void;
}) {
  const slot = useSlot('draft-browser-entry');
  const [open, setOpen] = useState(false);
  const [wide, setWide] = useState(false);
  const [share, setShare] = useState(44);
  const [ref, width] = useContainerWidth<HTMLDivElement>();
  const [sessions] = useState(() => new BrowserVersions());
  // The native tabs survive a collapse. Keep their last source snapshot with them.
  const [sent, setSent] = useState<Partial<Record<DraftPlatform, SentVersion>>>({});
  const [recent, setRecent] = useState<DraftPlatform[]>([]);
  const mobile = useMobileDrafts(props.client, {
    open,
    tab: props.tab,
    sessions,
    handles: props.handles,
    reveal(work) {
      if (props.tab?.id !== work.id) openWork(work);
      setOpen(true);
    },
  });
  const collapse = useCallback(() => {
    setOpen(false);
    setWide(false);
  }, []);
  const context = useMemo(() => ({ sessions, open, collapse }), [sessions, open, collapse]);
  const label = t(open ? 'draftBrowser.hide' : 'draftBrowser.open');
  const total = width ?? window.innerWidth;
  const overlay = total < 904;
  const right = overlay ? 44 : Math.min(100 - 48000 / total, Math.max(42000 / total, share));
  const split = open && !wide && !overlay;

  // Observe the actual navigation panel so the shortcut follows the CSS container query,
  // including when the user drags the split or expands the browser over the work.
  useLayoutEffect(() => {
    if (!open) return;
    const nav = ref.current?.querySelector('.v2-frame__side');
    if (!nav) return;
    const covered = { reveal: collapse };
    const update = () => {
      onSidebarCover(nav.getBoundingClientRect().width === 0 ? covered : null);
    };
    const observer = new ResizeObserver(update);
    observer.observe(nav);
    update();
    return () => {
      observer.disconnect();
      onSidebarCover(null);
    };
  }, [collapse, open, onSidebarCover, ref]);

  return (
    <BrowserContext value={context}>
      {slot !== null &&
        createPortal(
          <Tip text={label}>
            <Button
              aria-label={label}
              aria-pressed={open}
              className="ui-btn ui-btn--ghost ui-btn--sm ui-btn--icon"
              onClick={() => {
                if (open) collapse();
                else setOpen(true);
              }}
            >
              <Icon name="globe" size={16} />
            </Button>
          </Tip>,
          slot,
        )}
      <div
        className="db-workspace"
        ref={ref}
        data-view={!open ? 'closed' : wide ? 'wide' : overlay ? 'overlay' : 'split'}
      >
        <Resizable
          className="db-split"
          layout={[100 - right, right]}
          onLayoutChange={(sizes, details) => {
            const value = sizes[1];
            if (
              !split ||
              value === undefined ||
              (details.reason !== 'drag' && details.reason !== 'step-key')
            ) {
              details.cancel();
              return;
            }
            setShare(value);
          }}
        >
          <ResizablePanel className="db-work" minSize={split ? '480px' : 0}>
            {children}
          </ResizablePanel>
          <ResizableHandle
            className="db-handle"
            aria-label={t('draftBrowser.resize')}
            disabled={!split}
            onDoubleClick={() => {
              setShare(44);
            }}
          />
          <ResizablePanel className="db-pane" minSize={split ? '420px' : 0}>
            {open && (
              <Browser
                {...props}
                mobile={mobile}
                sessions={sessions}
                wide={wide}
                expand={() => {
                  setWide(!wide);
                }}
                close={collapse}
                sent={sent}
                remember={(platform, snapshot) => {
                  setSent((prev) => ({ ...prev, [platform]: snapshot }));
                }}
                recent={recent}
                markRecent={(site) => {
                  setRecent((prev) => [site, ...prev.filter((x) => x !== site)]);
                }}
              />
            )}
          </ResizablePanel>
        </Resizable>
      </div>
    </BrowserContext>
  );
}

type BrowserProps = Props & {
  mobile: ReturnType<typeof useMobileDrafts>;
  sessions: BrowserVersions;
  wide: boolean;
  expand: () => void;
  close: () => void;
  sent: Partial<Record<DraftPlatform, SentVersion>>;
  remember: (platform: DraftPlatform, snapshot: SentVersion) => void;
  recent: DraftPlatform[];
  markRecent: (platform: DraftPlatform) => void;
};

const initial: DraftState = {
  platform: null,
  host: '',
  busy: false,
  phase: 'home',
  canBack: false,
  canForward: false,
  direct: false,
};

function Browser({
  mobile,
  tab,
  client,
  handles,
  sessions,
  wide,
  expand,
  close,
  sent,
  remember,
  recent,
  markRecent,
}: BrowserProps) {
  const [state, setState] = useState<DraftState>(initial);
  const [notice, setNotice] = useState<'blocked' | 'failed' | 'needSave' | 'revision' | null>(null);
  const [address, setAddress] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [inspect, setInspect] = useState<VariantView | null>(null);
  const [pending, setPending] = useState(false);
  const [manual, setManual] = useState(false);
  const active = useRef(true);
  const generation = useRef(0);
  const preparing = useRef(false);
  const viewport = useRef<HTMLDivElement>(null);
  const visible = useRef(false);
  const isVisible = () => visible.current;
  const site = state.platform;
  const id = tab?.id;
  const frame = useWorkFrameOf((store) => (id ? store.report(id)?.revision : null));
  const revision = id ? frame.report(id)?.revision : null;
  const issue =
    tab === null
      ? 'noWork'
      : tab.conflict || tab.missing || tab.aiBusy
        ? 'needSave'
        : tab.kind === 'article' || (site === 'xiaohongshu' && tab.kind === 'image')
          ? null
          : 'unsupported';
  const busy = pending || state.busy || mobile.pending;
  const finished =
    state.phase === 'saved' || state.phase === 'unverified' || state.phase === 'stopped' || manual;
  const different = state.workId !== undefined && id !== state.workId && state.phase !== 'ready';
  const needsReview = !busy && (finished || different);
  const dispatch = useCallback(async (command: DraftCommand) => {
    try {
      const bridge = window.creatorhub;
      if (!bridge) throw new Error();
      const update = await bridge.draftBrowser(command);
      if (active.current && command.type !== 'bounds') setState(update);
    } catch {
      if (active.current) setNotice('failed');
    }
  }, []);
  const cancel = useCallback(() => {
    generation.current++;
    preparing.current = false;
    setPending(false);
  }, []);

  useLayoutEffect(() => {
    active.current = true;
    const off = window.creatorhub?.onDraftBrowser(setState);
    void dispatch({ type: 'state' });
    return () => {
      active.current = false;
      generation.current++;
      off?.();
      void dispatch({ type: 'close' });
    };
  }, [dispatch]);
  useLayoutEffect(() => {
    cancel();
    setNotice(null);
    setInspect(null);
    setAddress(null);
    setManual(false);
  }, [id, site, cancel]);
  useLayoutEffect(() => {
    if (state.busy && different) void dispatch({ type: 'stop' });
  }, [dispatch, different, state.busy]);
  useChangeEvents((event) => {
    if (
      state.busy &&
      event.entity === 'work' &&
      event.entity_id === state.workId &&
      (event.action === 'work.updated' ||
        event.action === 'work.assets_changed' ||
        (event.action === 'work.variant_changed' && event.data['platform'] === site))
    ) {
      void dispatch({ type: 'stop' });
      setNotice('revision');
    }
  });

  useLayoutEffect(() => {
    const element = viewport.current;
    if (element === null) return;
    let last = '';
    const position = () => {
      const rect = element.getBoundingClientRect();
      // Native child views sit above the renderer, including the browser top layer.
      const blocked = Array.from(
        document.querySelectorAll(
          '[aria-modal="true"], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], .ctx-menu, .pop, :popover-open',
        ),
      ).some((node) => {
        if (
          node.closest('.toast-stack, [data-image-copy], [role="tooltip"]') ||
          (node.matches(':popover-open:not([aria-modal="true"])') &&
            node.querySelector('[role="tooltip"]')) ||
          !node.checkVisibility()
        )
          return false;
        const box = node.getBoundingClientRect();
        return (
          node.getAttribute('aria-modal') === 'true' ||
          (box.left < rect.right &&
            box.right > rect.left &&
            box.top < rect.bottom &&
            box.bottom > rect.top)
        );
      });
      const x = Math.ceil(rect.x),
        y = Math.ceil(rect.y);
      const width = Math.floor(rect.right) - x,
        height = Math.floor(rect.bottom) - y;
      const bounds =
        !blocked && width > 0 && height > 0 && element.checkVisibility()
          ? { x, y, width, height }
          : null;
      const key = JSON.stringify(bounds);
      if (last === key) return;
      last = key;
      visible.current = bounds !== null;
      void dispatch({ type: 'bounds', bounds });
    };
    const observer = new ResizeObserver(position);
    const layers = new MutationObserver(position);
    observer.observe(element);
    layers.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['hidden', 'open', 'aria-modal', 'data-open'],
    });
    window.addEventListener('resize', position);
    position();
    return () => {
      observer.disconnect();
      layers.disconnect();
      window.removeEventListener('resize', position);
      visible.current = false;
    };
  }, [dispatch, site, wide]);

  const navigate = (command: DraftCommand) => {
    cancel();
    setNotice(null);
    setManual(false);
    setAddress(null);
    setQuery('');
    void dispatch(command);
  };
  const visit = (platform: DraftPlatform) => {
    markRecent(platform);
    navigate({ type: 'open', platform });
  };
  const search = (text: string) => {
    const platform = destination(text);
    if (platform !== undefined) visit(platform);
    else setNotice('blocked');
  };

  const prepare = async (action: 'review' | 'save') => {
    if (
      busy ||
      preparing.current ||
      !site ||
      !client ||
      !id ||
      !isVisible() ||
      (action === 'save' && (finished || issue))
    )
      return;
    const epoch = ++generation.current;
    preparing.current = true;
    setPending(true);
    setNotice(null);
    const editor = handles.get(id);
    const platform = sessions.get(id)?.get(site);
    try {
      if (!editor || !platform) throw new Error();
      const previousWork = editor.savedRevision();
      const previousPlatform = platform.snapshot;
      if (!(await editor.flush())) throw new Error();
      const workRevision = editor.savedRevision();
      if (!workRevision) throw new Error();
      await platform.saveAll();
      if (platform.hasPending() || platform.snapshot.status !== 'saved') throw new Error();
      const expected = platform.snapshot.view.revision;
      const view = await client.variants.get(id, site);
      if (generation.current !== epoch) return;
      if (
        !isVisible() ||
        editor !== handles.get(id) ||
        platform !== sessions.get(id)?.get(site) ||
        editor.savedRevision() !== workRevision ||
        (previousWork !== null && previousWork !== workRevision) ||
        (previousPlatform.status === 'saved' && previousPlatform.view.revision !== expected) ||
        platform.hasPending() ||
        view.revision !== expected ||
        view.revision !== platform.snapshot.view.revision ||
        view.work_id !== id ||
        view.platform !== site
      ) {
        setNotice('revision');
        return;
      }
      if (action === 'review') {
        setInspect(view);
        return;
      }
      remember(site, { view, revision: frame.report(id)?.revision });
      await dispatch({
        type: 'save',
        request: { platform: site, workId: id, workRevision, variantRevision: view.revision },
      });
    } catch {
      if (generation.current === epoch) setNotice('needSave');
    } finally {
      if (generation.current === epoch) cancel();
    }
  };

  const phase =
    (pending || mobile.pending) &&
    !state.busy &&
    (state.phase === 'ready' || state.phase === 'home')
      ? 'preparing'
      : state.phase;
  const activeSession = useSyncExternalStore(sessions.subscribe, () =>
    site && id ? sessions.get(id)?.get(site) : undefined,
  );
  const current = useSyncExternalStore(
    useCallback((cb) => activeSession?.subscribe(cb) ?? (() => {}), [activeSession]),
    () => activeSession?.snapshot.view,
  );
  const prior =
    site && state.workId && !state.remoteId && (state.busy || finished) ? sent[site] : undefined;
  const snapshot = prior && prior.view.work_id === state.workId ? prior : undefined;
  const version = snapshot?.view ?? (different ? undefined : current);
  const displayRevision = snapshot ? snapshot.revision : revision;
  const info =
    notice ||
    (different ? 'differentWork' : null) ||
    (phase === 'unverified' && state.error === 'save-unknown' ? 'unverified' : state.error) ||
    (phase === 'ready' && !manual ? issue : null);
  return (
    <aside className="db-browser" aria-label={t('draftBrowser.panel')}>
      <div className="db-title">
        <Icon name="globe" size={16} />
        <strong>{t('draftBrowser.title')}</strong>
        <div className="db-space" />
        <Tool
          name="plus"
          label={t('draftBrowser.newTab')}
          onClick={() => {
            navigate({ type: 'home' });
          }}
          disabled={busy}
        />
        <Tool
          name="maximize"
          label={t(wide ? 'draftBrowser.restore' : 'draftBrowser.wide')}
          onClick={expand}
        />
        <Tool name="close" label={t('draftBrowser.close')} onClick={close} />
      </div>
      <div className="db-location">
        <Tool
          name="chevronLeft"
          label={t('draftBrowser.back')}
          disabled={busy || !state.canBack}
          onClick={() => {
            navigate({ type: 'back' });
          }}
        />
        <Tool
          name="chevronRight"
          label={t('draftBrowser.forward')}
          disabled={busy || !state.canForward}
          onClick={() => {
            navigate({ type: 'forward' });
          }}
        />
        <Tool
          name="refresh"
          label={t('draftBrowser.reload')}
          disabled={busy || !site}
          onClick={() => {
            navigate({ type: 'reload' });
          }}
        />
        <form
          onSubmit={(e) => {
            e.preventDefault();
            search(address ?? state.host);
          }}
        >
          <Icon name={site && state.direct ? 'lock' : 'search'} size={13} />
          <Input
            aria-label={t('draftBrowser.address')}
            placeholder={t('draftBrowser.enter')}
            value={address ?? state.host}
            disabled={busy}
            onValueChange={setAddress}
            onFocus={(e) => {
              e.target.select();
            }}
            onBlur={() => {
              setAddress(null);
            }}
          />
          {site && state.direct && <small>{t('draftBrowser.direct')}</small>}
        </form>
        <Tool
          name="grid"
          label={t('draftBrowser.home')}
          disabled={busy}
          onClick={() => {
            navigate({ type: 'home' });
          }}
        />
      </div>
      {site && (
        <>
          <div className="db-actions">
            <Button
              className="ui-btn ui-btn--ghost ui-btn--sm db-current"
              aria-label={t('draftBrowser.source')}
              disabled={busy || !version}
              onClick={() => {
                if (snapshot) setInspect(snapshot.view);
                else void prepare('review');
              }}
            >
              <Icon name="doc" size={14} />
              <span>
                {version?.title || (!different && tab?.title) || t('draftBrowser.useWork')}
              </span>
              {displayRevision != null && !different && <small>r{displayRevision}</small>}
              <Icon name="chevronDown" size={12} />
            </Button>
            {busy ? (
              <Button
                className="ui-btn ui-btn--secondary ui-btn--sm"
                onClick={() => {
                  cancel();
                  setManual(true);
                  mobile.stop();
                  void dispatch({ type: 'stop' });
                }}
              >
                {t('draftBrowser.stop')}
              </Button>
            ) : needsReview ? (
              <>
                {!different && phase === 'saved' && (
                  <span className="db-done" role="status">
                    <Icon name="checkCircle" size={15} />
                    {t('draftBrowser.saved')}
                  </span>
                )}
                <Button
                  className="ui-btn ui-btn--secondary ui-btn--sm"
                  aria-describedby="db-review-hint"
                  onClick={() => {
                    setManual(false);
                    setNotice(null);
                    void dispatch({ type: 'acknowledge' });
                  }}
                >
                  {t('draftBrowser.acknowledge')}
                </Button>
              </>
            ) : (
              <>
                <Button
                  className="ui-btn ui-btn--ghost ui-btn--sm"
                  onClick={() => {
                    setManual(true);
                  }}
                >
                  {t('draftBrowser.manual')}
                </Button>
                <Button
                  className="ui-btn ui-btn--primary ui-btn--sm"
                  disabled={
                    !!issue || !state.direct || !version || phase === 'connecting' || different
                  }
                  onClick={() => {
                    void prepare('save');
                  }}
                >
                  <Icon name="upload" size={14} />
                  {t('draftBrowser.action')}
                </Button>
              </>
            )}
          </div>
          <div className="db-hint" role="status">
            {(mobile.pending || state.remoteId) && (
              <strong>{t('draftBrowser.remoteSource')} · </strong>
            )}
            {busy || phase === 'connecting' ? (
              t(`draftBrowser.${phase}`)
            ) : (
              <>
                {phase === 'stopped'
                  ? t('draftBrowser.stopped')
                  : manual && phase !== 'unverified'
                    ? t('draftBrowser.manualHint')
                    : !needsReview && t('draftBrowser.loginHint')}{' '}
                {site === 'wechat_mp' && t('draftBrowser.coverHint')}{' '}
                {site === 'xiaohongshu' && t('draftBrowser.local')}{' '}
                {needsReview && <span id="db-review-hint">{t('draftBrowser.ackHint')}</span>}
              </>
            )}
          </div>
        </>
      )}
      {info && (
        <div role="alert" className="db-message">
          {t(`draftBrowser.${info}`)}
        </div>
      )}
      {site === null ? (
        <div className="db-home">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              search(query);
            }}
          >
            <Icon name="search" size={16} />
            <Input
              aria-label={t('draftBrowser.search')}
              value={query}
              onValueChange={setQuery}
              placeholder={t('draftBrowser.searchHint')}
            />
            <Button
              type="submit"
              className="ui-btn ui-btn--ghost ui-btn--sm ui-btn--icon"
              aria-label={t('draftBrowser.go')}
            >
              <Icon name="chevronRight" size={16} />
            </Button>
          </form>
          <div className="db-favs">
            {sites.map((p) => (
              <Button
                key={p}
                onClick={() => {
                  visit(p);
                }}
              >
                <span>
                  <PlatformIcon platform={p} size={36} />
                </span>
                {t(`draftBrowser.${p}`)}
              </Button>
            ))}
          </div>
          <div className="db-recent">
            <strong>{t(recent.length ? 'draftBrowser.recent' : 'draftBrowser.sites')}</strong>
            {(recent.length ? recent : sites).map((p) => (
              <Button
                key={p}
                onClick={() => {
                  visit(p);
                }}
              >
                <PlatformIcon platform={p} size={16} />
                {portal(p)}
                <small>{domains[p]}</small>
                <Icon name="chevronRight" size={14} />
              </Button>
            ))}
          </div>
        </div>
      ) : (
        <div ref={viewport} className="db-native" />
      )}
      {inspect && site && (
        <Dialog
          title={t('draftBrowser.snapshot')}
          onClose={() => {
            setInspect(null);
          }}
          footer={
            <Button
              className="ui-btn ui-btn--secondary"
              onClick={() => {
                setInspect(null);
              }}
            >
              {t('common.close')}
            </Button>
          }
        >
          <dl className="db-review">
            <dt>{t('draftBrowser.target')}</dt>
            <dd>{portal(site)}</dd>
            <dt>{t('draftBrowser.work')}</dt>
            <dd>{inspect.title}</dd>
            <dt>{t('draftBrowser.version')}</dt>
            <dd>r{inspect.revision}</dd>
            <dt>{t('draftBrowser.images')}</dt>
            <dd>{inspect.images.length}</dd>
          </dl>
          <p className="db-text">{inspect.body}</p>
          {inspect.tags.length > 0 && <p>{inspect.tags.join(' · ')}</p>}
          <p>{t('draftBrowser.review')}</p>
        </Dialog>
      )}
    </aside>
  );
}
