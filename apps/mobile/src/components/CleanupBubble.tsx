import React, { useCallback, useEffect, useSyncExternalStore } from 'react';
import type { LayoutChangeEvent } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { cleanupKey, type CleanupPart, type CleanupState } from '../lib/botCleanupStore';
import type { BotCleanupApi, ViewHandle } from './useBotCleanup';

const NO_SUBSCRIBE = () => () => undefined;
const NONE = (): CleanupState | undefined => undefined;

interface Props {
  api: BotCleanupApi | undefined;
  taskId: string;
  part: CleanupPart;
  /** The turn's gap on this side closes with the bubble, so no hole is left behind. */
  gap: { edge: 'top' | 'bottom'; size: number } | null;
  reducedMotion: boolean;
  children: (bubbleRef: (view: ViewHandle | null) => void) => React.ReactNode;
}

/**
 * One message bubble that the Bot can clean up: invisible while the overlay draws it, then the
 * space closes with a spring (Reduce Motion: it fades out and the space closes evenly).
 */
export function CleanupBubble({ api, taskId, part, gap, reducedMotion, children }: Props) {
  const key = cleanupKey(taskId, part);
  const state = useSyncExternalStore(
    api?.store.subscribe ?? NO_SUBSCRIBE,
    api ? () => api.store.get(key) : NONE,
  );
  const height = useSharedValue(-1);
  const collapse = useSharedValue(0);
  const opacity = useSharedValue(1);

  const bubbleRef = useCallback(
    (view: ViewHandle | null) => {
      api?.register(key, view);
    },
    [api, key],
  );

  useEffect(() => {
    if (state === 'hidden') {
      opacity.value = 0;
    } else if (state === 'fading') {
      opacity.value = withTiming(0, { duration: 220 });
      collapse.value = withDelay(
        200,
        withTiming(1, { duration: 260, easing: Easing.out(Easing.cubic) }),
      );
    } else if (state === 'collapsing') {
      opacity.value = 0;
      collapse.value = reducedMotion
        ? withTiming(1, { duration: 260 })
        : withSpring(1, { damping: 18, stiffness: 170, mass: 0.9, overshootClamping: true });
    }
  }, [collapse, opacity, reducedMotion, state]);

  const onLayout = useCallback(
    (event: LayoutChangeEvent) => {
      if (collapse.value === 0) height.value = event.nativeEvent.layout.height;
    },
    [collapse, height],
  );

  const gapSize = gap?.size ?? 0;
  const gapEdge = gap?.edge;
  const style = useAnimatedStyle(() => {
    const k = collapse.value;
    if (k === 0 || height.value < 0) return { opacity: opacity.value };
    const margin = -gapSize * k;
    return {
      opacity: opacity.value,
      height: height.value * (1 - k),
      overflow: 'hidden',
      marginTop: gapEdge === 'top' ? margin : 0,
      marginBottom: gapEdge === 'bottom' ? margin : 0,
    };
  });

  if (state === 'removed') return null;
  return (
    <Animated.View
      onLayout={onLayout}
      style={style}
      // On its way out: screen readers hear only 「已撤回」/「已刪除」, not the message again.
      accessibilityElementsHidden={state !== undefined}
      importantForAccessibility={state !== undefined ? 'no-hide-descendants' : 'auto'}
    >
      {children(bubbleRef)}
    </Animated.View>
  );
}
