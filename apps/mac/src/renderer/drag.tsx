import { announce, bindDrag, createAutoScroll } from '@ui-sdk/core';
import { DRAG_ACTIVATION_PX } from '@qiu-creator/design-tokens';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';

/**
 * Dragging in the App (QC-124, replacing dnd-kit): the pointer, the 4 px start,
 * Esc to cancel, the swallowed click after a drop and scrolling near an edge
 * are UI SDK's `bindDrag` and `createAutoScroll`. On top of them this keeps
 * the App's drag as it was (DESIGN.md 動效 · 拖放): a lifted copy follows the
 * pointer, sortable items make room with a transform, and the copy lands with
 * one of three animations. The API follows the parts of dnd-kit the App used,
 * so each drag site kept its shape.
 */

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Transform {
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
}

const NO_TRANSFORM: Transform = { x: 0, y: 0, scaleX: 1, scaleY: 1 };

/** `translate3d(…) scaleX(…) scaleY(…)`, as dnd-kit wrote it. */
export function transformCss(t: Transform | null): string | undefined {
  if (t === null) return undefined;
  return `translate3d(${String(t.x)}px, ${String(t.y)}px, 0) scaleX(${String(t.scaleX)}) scaleY(${String(t.scaleY)})`;
}

/** Only the move, for items that make room. */
export function translateCss(t: Transform | null): string | undefined {
  if (t === null) return undefined;
  return `translate3d(${String(t.x)}px, ${String(t.y)}px, 0)`;
}

export function arrayMove<T>(list: readonly T[], from: number, to: number): T[] {
  const out = [...list];
  const [moved] = out.splice(from, 1);
  if (moved !== undefined) out.splice(to < 0 ? out.length + to : to, 0, moved);
  return out;
}

export interface DragItem {
  id: string;
  data: { current: unknown };
}

export interface DropTarget extends DragItem {
  rect: Rect;
}

export interface DragEvent {
  active: DragItem;
  over: DropTarget | null;
  /** How far the pointer moved since the press. */
  delta: { x: number; y: number };
  /** Where the pointer is now, in the viewport. */
  pointer: { x: number; y: number };
}

export interface CollisionArgs {
  active: DragItem;
  /** The dragged element's box where it is now (its start box moved by `delta`). */
  rect: Rect;
  pointer: { x: number; y: number };
  targets: readonly DropTarget[];
}

export type Collision = (args: CollisionArgs) => DropTarget | null;

const centre = (r: Rect) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });

/** The target whose centre is nearest the dragged box's centre. */
export const closestCenter: Collision = ({ rect, targets }) => {
  const c = centre(rect);
  let best: DropTarget | null = null;
  let dist = Infinity;
  for (const target of targets) {
    const t = centre(target.rect);
    const d = Math.hypot(t.x - c.x, t.y - c.y);
    if (d < dist) {
      dist = d;
      best = target;
    }
  }
  return best;
};

/** The innermost (smallest) target under the pointer. */
export const pointerWithin: Collision = ({ pointer, targets }) => {
  let best: DropTarget | null = null;
  for (const target of targets) {
    const r = target.rect;
    if (
      pointer.x >= r.left &&
      pointer.x <= r.left + r.width &&
      pointer.y >= r.top &&
      pointer.y <= r.top + r.height &&
      (best === null || r.width * r.height < best.rect.width * best.rect.height)
    ) {
      best = target;
    }
  }
  return best;
};

export interface Monitor {
  onDragStart?: (e: DragEvent) => void;
  onDragMove?: (e: DragEvent) => void;
  onDragOver?: (e: DragEvent) => void;
  onDragEnd?: (e: DragEvent) => void;
  onDragCancel?: (e: DragEvent) => void;
}

/** What screen readers hear at each step (dnd-kit's Announcements). */
export interface Announcements {
  onDragStart?: (e: DragEvent) => string | undefined;
  onDragOver?: (e: DragEvent) => string | undefined;
  onDragEnd?: (e: DragEvent) => string | undefined;
  onDragCancel?: (e: DragEvent) => string | undefined;
}

/** How the lifted copy lands: from where it is to where the item now is, or keyframes of its own. */
export interface DropAnimation {
  duration: number;
  easing: string;
  /** The keyframes from the copy's transform at the drop; without them it settles on the item. */
  keyframes?: (args: { transform: Transform; copy: Rect }) => Keyframe[];
  /** The dragged item's opacity while the copy lands. */
  activeOpacity?: string;
}

interface Registered {
  node: HTMLElement | null;
  data: { current: unknown };
  disabled: boolean;
}

interface Sortable {
  container: string;
  /** Measured at the start, without the room-making transforms. */
  rects: Map<string, Rect>;
}

interface DragState {
  active: DragItem | null;
  over: DropTarget | null;
  /** The active element's box at the start. */
  start: Rect | null;
  /** Where the press was. */
  origin: { x: number; y: number };
  delta: { x: number; y: number };
  pointer: { x: number; y: number };
  /** The sortable list the active item is in, and where things are in it. */
  sortable: Sortable | null;
}

const IDLE: DragState = {
  active: null,
  over: null,
  start: null,
  origin: { x: 0, y: 0 },
  delta: { x: 0, y: 0 },
  pointer: { x: 0, y: 0 },
  sortable: null,
};

type SortStrategy = 'vertical' | 'horizontal' | 'rect';

interface Container {
  items: readonly string[];
  strategy: SortStrategy;
}

class DragStore {
  state: DragState = IDLE;
  readonly draggables = new Map<string, Registered>();
  readonly droppables = new Map<string, Registered>();
  readonly containers = new Map<string, Container>();
  readonly monitors = new Set<{ current: Monitor }>();
  /** A drop animation in flight: the copy keeps showing what was dragged. */
  landing = false;
  private readonly listeners = new Set<() => void>();
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  get = () => this.state;
  set(next: DragState) {
    this.state = next;
    for (const fn of this.listeners) fn();
  }
  containerOf(id: string): string | null {
    for (const [key, c] of this.containers) if (c.items.includes(id)) return key;
    return null;
  }
}

const StoreContext = createContext<DragStore | null>(null);

function useStore(): DragStore {
  const store = useContext(StoreContext);
  if (store === null) throw new Error('drag: no DragArea');
  return store;
}

function boxOf(el: Element): Rect {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
}

/** A box without the transform an item got to make room. */
function untransformed(el: HTMLElement): Rect {
  const r = boxOf(el);
  const t = new DOMMatrixReadOnly(getComputedStyle(el).transform);
  return { ...r, left: r.left - t.m41, top: r.top - t.m42 };
}

/**
 * Where a sortable item goes while another is dragged over the list (dnd-kit's
 * strategies): the items between the two make room by the dragged one's size.
 */
export function sortShift(
  strategy: SortStrategy,
  ids: readonly string[],
  rects: ReadonlyMap<string, Rect>,
  activeId: string,
  overId: string,
  id: string,
): { x: number; y: number } {
  const from = ids.indexOf(activeId);
  const to = ids.indexOf(overId);
  const at = ids.indexOf(id);
  const self = rects.get(id);
  if (from < 0 || to < 0 || at < 0 || self === undefined) return { x: 0, y: 0 };
  if (strategy === 'rect') {
    const moved = arrayMove(ids, from, to);
    const target = rects.get(ids[moved.indexOf(id)] ?? '');
    return target === undefined
      ? { x: 0, y: 0 }
      : { x: target.left - self.left, y: target.top - self.top };
  }
  const active = rects.get(activeId);
  if (active === undefined) return { x: 0, y: 0 };
  const vertical = strategy === 'vertical';
  if (id === activeId) {
    // The dragged item's own place moves to where it would drop.
    const slot = rects.get(ids[to] ?? '');
    if (slot === undefined || from === to) return { x: 0, y: 0 };
    if (vertical) {
      const y = from < to ? slot.top + slot.height - (self.top + self.height) : slot.top - self.top;
      return { x: 0, y };
    }
    const x = from < to ? slot.left + slot.width - (self.left + self.width) : slot.left - self.left;
    return { x, y: 0 };
  }
  const size = vertical ? active.height : active.width;
  const gapAfter = (i: number) => {
    const a = rects.get(ids[i] ?? '');
    const b = rects.get(ids[i + 1] ?? '');
    if (a === undefined || b === undefined) return 0;
    return vertical ? b.top - (a.top + a.height) : b.left - (a.left + a.width);
  };
  if (from < to && at > from && at <= to) {
    const d = size + gapAfter(from);
    return vertical ? { x: 0, y: -d } : { x: -d, y: 0 };
  }
  if (from > to && at >= to && at < from) {
    const d = size + gapAfter(Math.max(0, from - 1));
    return vertical ? { x: 0, y: d } : { x: d, y: 0 };
  }
  return { x: 0, y: 0 };
}

/**
 * The one drag area (dnd-kit's DndContext): what is dragged, what it is over,
 * and the hand-off to the page when it is dropped.
 */
export function DragArea({
  collision = closestCenter,
  lockY = false,
  restoreFocus = true,
  announcements,
  onDragStart,
  onDragMove,
  onDragOver,
  onDragEnd,
  onDragCancel,
  children,
}: {
  collision?: Collision;
  /** Moves only sideways, like tabs along their bar. */
  lockY?: boolean;
  /** Whether the dragged element keeps focus after the drop (dnd-kit's restoreFocus). */
  restoreFocus?: boolean;
  announcements?: Announcements;
  children: ReactNode;
} & Monitor) {
  const [store] = useState(() => new DragStore());
  const own = useRef<Monitor>({});
  own.current = { onDragStart, onDragMove, onDragOver, onDragEnd, onDragCancel };
  const collisionRef = useRef(collision);
  collisionRef.current = collision;
  const words = useRef(announcements);
  words.current = announcements;
  const sideways = useRef(lockY);
  sideways.current = lockY;
  const refocus = useRef(restoreFocus);
  refocus.current = restoreFocus;
  useLayoutEffect(() => {
    store.monitors.add(own);
    return () => {
      store.monitors.delete(own);
    };
  }, [store]);
  useEffect(() => {
    engines.set(store, { collision: collisionRef, words, lockY: sideways, restoreFocus: refocus });
    return () => {
      engines.delete(store);
    };
  }, [store]);
  return <StoreContext.Provider value={store}>{children}</StoreContext.Provider>;
}

interface Engine {
  collision: { current: Collision };
  words: { current: Announcements | undefined };
  lockY: { current: boolean };
  restoreFocus: { current: boolean };
}

const engines = new WeakMap<DragStore, Engine>();

function eventOf(s: DragState): DragEvent | null {
  if (s.active === null) return null;
  return { active: s.active, over: s.over, delta: s.delta, pointer: s.pointer };
}

function emit(store: DragStore, kind: keyof Monitor, e: DragEvent) {
  for (const m of store.monitors) m.current[kind]?.(e);
  const words = engines.get(store)?.words.current;
  const say =
    kind === 'onDragStart'
      ? words?.onDragStart
      : kind === 'onDragOver'
        ? words?.onDragOver
        : kind === 'onDragEnd'
          ? words?.onDragEnd
          : kind === 'onDragCancel'
            ? words?.onDragCancel
            : undefined;
  const text = say?.(e);
  if (text !== undefined && text !== '') announce(text);
}

function targetsOf(store: DragStore): DropTarget[] {
  const out: DropTarget[] = [];
  for (const [id, d] of store.droppables) {
    if (d.disabled || d.node === null || !d.node.isConnected) continue;
    out.push({ id, data: d.data, rect: untransformed(d.node) });
  }
  return out;
}

/** Follow the pointer that pressed `node`, once it has moved 4 px. */
function startDrag(store: DragStore, id: string, node: HTMLElement, down: PointerEvent) {
  if (down.button !== 0 || store.state.active !== null || store.landing) return;
  const engine = engines.get(store);
  if (engine === undefined) return;
  const origin = { x: down.clientX, y: down.clientY };
  let latest = origin;
  const measure = () => {
    const s = store.state;
    if (s.active === null || s.start === null) return;
    const delta = { x: latest.x - origin.x, y: engine.lockY.current ? 0 : latest.y - origin.y };
    const rect = { ...s.start, left: s.start.left + delta.x, top: s.start.top + delta.y };
    const over = engine.collision.current({
      active: s.active,
      rect,
      pointer: latest,
      targets: targetsOf(store),
    });
    const changed = (over?.id ?? null) !== (s.over?.id ?? null);
    store.set({ ...s, over, delta, pointer: latest });
    const e = eventOf(store.state);
    if (e === null) return;
    emit(store, 'onDragMove', e);
    if (changed) emit(store, 'onDragOver', e);
  };
  const scroll = createAutoScroll({ onScroll: measure });
  // While pressed, the browser's own drag (of a card's picture, say) would take the pointer away.
  const noNativeDrag = (e: Event) => {
    e.preventDefault();
  };
  document.addEventListener('dragstart', noNativeDrag, true);
  const release = () => {
    document.removeEventListener('dragstart', noNativeDrag, true);
  };
  document.addEventListener('pointerup', release, { capture: true, once: true });
  document.addEventListener('pointercancel', release, { capture: true, once: true });
  bindDrag(node, down, {
    threshold: DRAG_ACTIVATION_PX,
    cancelOnEscape: true,
    onStart: () => {
      const reg = store.draggables.get(id);
      if (reg === undefined || reg.disabled) return false;
      const container = store.containerOf(id);
      const rects = new Map<string, Rect>();
      if (container !== null) {
        for (const item of store.containers.get(container)?.items ?? []) {
          const el = store.droppables.get(item)?.node;
          if (el !== null && el !== undefined) rects.set(item, untransformed(el));
        }
      }
      store.set({
        ...IDLE,
        active: { id, data: reg.data },
        start: boxOf(node),
        origin,
        pointer: origin,
        sortable: container === null ? null : { container, rects },
      });
      const e = eventOf(store.state);
      if (e !== null) emit(store, 'onDragStart', e);
      return true;
    },
    onMove: ({ x, y }) => {
      latest = { x, y };
      scroll.update(x, y);
      measure();
    },
    onEnd: (_event, canceled) => {
      scroll.stop();
      const before = store.state;
      const e = eventOf(before);
      if (e === null) return;
      // A drop is decided where the pointer was let go.
      const final = canceled ? { ...e, over: null } : e;
      store.landing = true;
      landed.set(store, { canceled, state: before });
      // The page moves on at once (items stop making room); only the copy still lands.
      store.set(IDLE);
      emit(store, canceled ? 'onDragCancel' : 'onDragEnd', final);
      const set = landers.get(store);
      if (set === undefined || set.size === 0) finish(store, node);
      else for (const fn of set) fn();
    },
  });
}

/** The last drop, for the copy to land from. */
const landed = new WeakMap<DragStore, { canceled: boolean; state: DragState }>();
const landers = new WeakMap<DragStore, Set<() => void>>();

function finish(store: DragStore, node: HTMLElement | null) {
  store.landing = false;
  landed.delete(store);
  // dnd-kit's restoreFocus: the dragged element keeps focus after the drop.
  if (
    engines.get(store)?.restoreFocus.current === true &&
    node !== null &&
    node.isConnected &&
    document.activeElement === document.body
  ) {
    node.focus({ preventScroll: true });
  }
}

/** Watch the drag from anywhere inside the area (dnd-kit's useDndMonitor). */
export function useDragMonitor(monitor: Monitor): void {
  const store = useStore();
  const ref = useRef(monitor);
  ref.current = monitor;
  useLayoutEffect(() => {
    store.monitors.add(ref);
    return () => {
      store.monitors.delete(ref);
    };
  }, [store]);
}

function useDragState(): DragState {
  const store = useStore();
  return useSyncExternalStore(store.subscribe, store.get);
}

/** What is being dragged, for things that look different meanwhile. */
export function useActiveDrag(): DragItem | null {
  return useDragState().active;
}

function useRegistration(
  map: 'draggables' | 'droppables',
  id: string,
  data: unknown,
  disabled: boolean,
): (node: HTMLElement | null) => void {
  const store = useStore();
  const entry = useRef<Registered>({ node: null, data: { current: data }, disabled });
  entry.current.data.current = data;
  entry.current.disabled = disabled;
  useLayoutEffect(() => {
    const reg = entry.current;
    store[map].set(id, reg);
    return () => {
      if (store[map].get(id) === reg) store[map].delete(id);
    };
  }, [store, map, id]);
  return useCallback((node: HTMLElement | null) => {
    entry.current.node = node;
  }, []);
}

/** Something that can be picked up (dnd-kit's useDraggable). Pointer only. */
export function useDraggable({
  id,
  data,
  disabled = false,
}: {
  id: string;
  data?: unknown;
  disabled?: boolean;
}) {
  const store = useStore();
  const setNodeRef = useRegistration('draggables', id, data, disabled);
  const state = useDragState();
  const node = useRef<HTMLElement | null>(null);
  const setRef = useCallback(
    (el: HTMLElement | null) => {
      node.current = el;
      setNodeRef(el);
    },
    [setNodeRef],
  );
  const onPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      if (disabled || node.current === null) return;
      startDrag(store, id, node.current, e.nativeEvent);
    },
    [store, id, disabled],
  );
  return {
    setNodeRef: setRef,
    listeners: { onPointerDown },
    isDragging: state.active?.id === id,
  };
}

/** Somewhere a drag can end (dnd-kit's useDroppable). */
export function useDroppable({
  id,
  data,
  disabled = false,
}: {
  id: string;
  data?: unknown;
  disabled?: boolean;
}) {
  const setNodeRef = useRegistration('droppables', id, data, disabled);
  const state = useDragState();
  return { setNodeRef, isOver: state.over?.id === id, active: state.active };
}

const ContainerContext = createContext<string | null>(null);

/** A list whose items make room for one dragged over them (dnd-kit's SortableContext). */
export function SortableList({
  items,
  strategy,
  children,
}: {
  items: readonly string[];
  strategy: SortStrategy;
  children: ReactNode;
}) {
  const store = useStore();
  const [key] = useState(() => `list-${String(Math.random()).slice(2)}`);
  const entry = useMemo(() => ({ items, strategy }), [items, strategy]);
  useLayoutEffect(() => {
    store.containers.set(key, entry);
    return () => {
      store.containers.delete(key);
    };
  }, [store, key, entry]);
  return <ContainerContext.Provider value={key}>{children}</ContainerContext.Provider>;
}

/** An item of a SortableList: draggable, a drop target, and moved aside while another passes. */
export function useSortable({
  id,
  data,
  disabled = false,
  transition,
}: {
  id: string;
  data?: unknown;
  disabled?: boolean;
  /** How it moves aside; null for at once. */
  transition: { duration: number; easing: string } | null;
}) {
  const store = useStore();
  const container = useContext(ContainerContext);
  const drag = useDraggable({ id, data, disabled });
  const drop = useDroppable({ id, data });
  const state = useDragState();
  const setNodeRef = useCallback(
    (el: HTMLElement | null) => {
      drag.setNodeRef(el);
      drop.setNodeRef(el);
    },
    [drag, drop],
  );
  const list = container === null ? undefined : store.containers.get(container);
  const items = list?.items ?? [];
  const sorting =
    state.active !== null && state.sortable !== null && state.sortable.container === container;
  const overId =
    sorting && state.over !== null && items.includes(state.over.id) ? state.over.id : null;
  const shift =
    sorting &&
    overId !== null &&
    list !== undefined &&
    state.active !== null &&
    state.sortable !== null
      ? sortShift(list.strategy, items, state.sortable.rects, state.active.id, overId, id)
      : { x: 0, y: 0 };
  // Without a lifted copy (dnd-kit without DragOverlay) the item itself follows the pointer.
  const follows = drag.isDragging && (landers.get(store)?.size ?? 0) === 0;
  if (follows) {
    shift.x = state.delta.x;
    shift.y = state.delta.y;
  }
  const moved = shift.x !== 0 || shift.y !== 0;
  return {
    setNodeRef,
    listeners: drag.listeners,
    isDragging: drag.isDragging,
    isOver: drop.isOver,
    active: state.active,
    index: items.indexOf(id),
    activeIndex: state.active === null ? -1 : items.indexOf(state.active.id),
    overIndex: overId === null ? -1 : items.indexOf(overId),
    transform: moved ? { ...NO_TRANSFORM, ...shift } : null,
    transition:
      sorting && transition !== null && !follows
        ? `transform ${String(transition.duration)}ms ${transition.easing}`
        : undefined,
  };
}

/**
 * The copy that follows the pointer (dnd-kit's DragOverlay), drawn above the
 * page. When the drag ends it lands with `dropAnimation`, still showing what
 * was dragged even though the page has moved on.
 */
export function DragOverlay({
  dropAnimation,
  modifier,
  children,
}: {
  dropAnimation: DropAnimation | null;
  /** Moves the copy from the grabbed element's corner (the works copy rides beside the pointer). */
  modifier?: (args: {
    origin: { x: number; y: number };
    start: Rect;
    transform: Transform;
  }) => Transform;
  children: ReactNode;
}) {
  const store = useStore();
  const state = useDragState();
  const box = useRef<HTMLDivElement>(null);
  const shown = useRef<ReactNode>(null);
  const [landing, setLanding] = useState(false);
  if (children !== null && children !== undefined && children !== false) shown.current = children;
  const animation = useRef(dropAnimation);
  animation.current = dropAnimation;

  useLayoutEffect(() => {
    let set = landers.get(store);
    if (set === undefined) {
      set = new Set();
      landers.set(store, set);
    }
    const land = () => {
      setLanding(true);
    };
    set.add(land);
    return () => {
      set.delete(land);
    };
  }, [store]);

  useLayoutEffect(() => {
    if (!landing) return;
    const el = box.current;
    const drop = landed.get(store);
    const s = drop?.state ?? IDLE;
    const activeNode = s.active === null ? null : (store.draggables.get(s.active.id)?.node ?? null);
    const done = () => {
      setLanding(false);
      shown.current = null;
      if (activeNode !== null) activeNode.style.opacity = '';
      finish(store, activeNode);
    };
    const anim = animation.current;
    if (el === null || anim === null || s.start === null || drop === undefined) {
      done();
      return;
    }
    const from = transformOf(s, modifier);
    let keyframes: Keyframe[];
    if (anim.keyframes !== undefined) {
      keyframes = anim.keyframes({ transform: from, copy: boxOf(el) });
    } else {
      // Settle on where the item is now (cancel: where it started).
      const to =
        activeNode !== null && activeNode.isConnected && !drop.canceled
          ? boxOf(activeNode)
          : s.start;
      const end: Transform = {
        ...NO_TRANSFORM,
        x: to.left - s.start.left,
        y: to.top - s.start.top,
      };
      keyframes = [{ transform: transformCss(from) }, { transform: transformCss(end) }];
    }
    if (activeNode !== null && anim.activeOpacity !== undefined) {
      activeNode.style.opacity = anim.activeOpacity;
    }
    const run = el.animate(keyframes, {
      duration: anim.duration,
      easing: anim.easing,
      fill: 'forwards',
    });
    run.onfinish = done;
    run.oncancel = done;
    return () => {
      run.onfinish = null;
      run.oncancel = null;
    };
  }, [landing, store, modifier]);

  const s = state.active !== null ? state : landing ? (landed.get(store)?.state ?? null) : null;
  if (s === null || s.start === null) return null;
  const style: CSSProperties = {
    position: 'fixed',
    left: s.start.left,
    top: s.start.top,
    width: s.start.width,
    height: s.start.height,
    // Above everything on the page while it moves (DESIGN.md 層級).
    zIndex: 'var(--qc-z-menu)',
    pointerEvents: 'none',
    transform: landing ? undefined : transformCss(transformOf(s, modifier)),
  };
  return createPortal(
    <div ref={box} style={style}>
      {shown.current}
    </div>,
    document.body,
  );
}

function transformOf(
  s: DragState,
  modifier:
    | ((args: { origin: { x: number; y: number }; start: Rect; transform: Transform }) => Transform)
    | undefined,
): Transform {
  const t: Transform = { ...NO_TRANSFORM, x: s.delta.x, y: s.delta.y };
  return modifier === undefined || s.start === null
    ? t
    : modifier({ origin: s.origin, start: s.start, transform: t });
}
