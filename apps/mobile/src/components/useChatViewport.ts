import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  FlatList,
  LayoutChangeEvent,
  NativeScrollEvent,
  NativeSyntheticEvent,
} from 'react-native';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import { useAnimatedReaction, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { endOffset, nearEnd, type ReadingState } from '../lib/assistant';

/** Constant visual gap (in points) between the keyboard top edge and the floating composer pill. */
export const KEYBOARD_COMPOSER_GAP = 8;

/** Fallback height of the floating composer dock before initial `onLayout` measurement. */
export const DEFAULT_COMPOSER_HEIGHT = 62;

/**
 * Pure UI-thread lockstep formula for composer/content bottom lift.
 *
 * By taking `Math.max(closedBottomInset, overlap + keyboardGap)` instead of summing
 * tab-bar clearance and keyboard height across separate React state / LayoutAnimation frames,
 * the composer stays anchored above the tab bar while the keyboard rises behind it, then locks
 * 1:1 to the keyboard top edge at 60/120fps with zero bounce or gap on dismiss.
 */
export function computeKeyboardLift(
  keyboardHeight: number,
  screenBottomOffset: number,
  closedBottomInset: number,
  keyboardGap: number = KEYBOARD_COMPOSER_GAP,
): number {
  'worklet';
  const overlap = Math.max(0, keyboardHeight - screenBottomOffset);
  return Math.max(closedBottomInset, overlap + keyboardGap);
}

export interface UseChatViewportOptions {
  /** Resting distance from root bottom to composer bottom when keyboard is closed. */
  closedBottomInset?: number;
  /** Distance from screen bottom to root bottom (`insets.bottom` on iPad SafeAreaView, `0` on iPhone). */
  screenBottomOffset?: number;
  /** Constant gap above the keyboard when open (defaults to 8pt). */
  keyboardGap?: number;
  /** Optional callback invoked when keyboard opens while following the conversation tail. */
  onKeyboardOpen?: () => void;
}

export function useChatViewport(reading: ReadingState, options?: UseChatViewportOptions) {
  const closedBottomInset = options?.closedBottomInset ?? 0;
  const screenBottomOffset = options?.screenBottomOffset ?? 0;
  const keyboardGap = options?.keyboardGap ?? KEYBOARD_COMPOSER_GAP;
  const onKeyboardOpenRef = useRef(options?.onKeyboardOpen);
  onKeyboardOpenRef.current = options?.onKeyboardOpen;

  type ChatList = Pick<FlatList<unknown>, 'scrollToOffset'>;
  const listRef = useRef<ChatList | null>(null);
  // The list's real content height (padding included) and visible height, for `toEnd`.
  const contentHeight = useRef(0);
  const visibleHeight = useRef(0);
  const toEnd = useCallback((animated: boolean) => {
    listRef.current?.scrollToOffset({
      offset: endOffset(contentHeight.current, visibleHeight.current),
      animated,
    });
  }, []);
  const attachList = useCallback((list: ChatList | null) => {
    listRef.current = list;
  }, []);

  // `height.value` is 0 when closed and negative (e.g. -336) when open; `progress.value` is 0..1.
  const { height: keyboardTranslateY, progress: keyboardProgress } =
    useReanimatedKeyboardAnimation();
  const closedBottomInsetSV = useSharedValue(closedBottomInset);
  const screenBottomOffsetSV = useSharedValue(screenBottomOffset);
  const keyboardGapSV = useSharedValue(keyboardGap);
  const composerHeightSV = useSharedValue(DEFAULT_COMPOSER_HEIGHT);

  useEffect(() => {
    closedBottomInsetSV.value = closedBottomInset;
  }, [closedBottomInset, closedBottomInsetSV]);

  useEffect(() => {
    screenBottomOffsetSV.value = screenBottomOffset;
  }, [screenBottomOffset, screenBottomOffsetSV]);

  useEffect(() => {
    keyboardGapSV.value = keyboardGap;
  }, [keyboardGap, keyboardGapSV]);

  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [away, setAway] = useState(reading.offset !== undefined);
  const follow = useRef(reading.offset === undefined);
  const dragging = useRef(false);
  const restore = useRef(reading.offset);
  const frame = useRef<number | undefined>(undefined);

  const schedule = useCallback(() => {
    if (frame.current !== undefined) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = undefined;
      if (dragging.current) return;
      if (restore.current !== undefined) {
        listRef.current?.scrollToOffset({ offset: restore.current, animated: false });
        restore.current = undefined;
      } else if (follow.current) {
        toEnd(false);
      }
    });
  }, [toEnd]);

  useEffect(() => {
    return () => {
      if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    };
  }, []);

  const handleKeyboardStateChange = useCallback(
    (visible: boolean, scrollTail: boolean) => {
      setKeyboardVisible(visible);
      if (scrollTail && !dragging.current && follow.current) {
        toEnd(true);
        onKeyboardOpenRef.current?.();
      }
    },
    [toEnd],
  );

  useAnimatedReaction(
    () => keyboardProgress.value,
    (next, prev) => {
      const previous = prev ?? 0;
      if (next > 0 && previous === 0) {
        scheduleOnRN(handleKeyboardStateChange, true, true);
      } else if (next === 1 && previous < 1) {
        // Settle the latest message cleanly above the composer once the keyboard reaches full height.
        scheduleOnRN(handleKeyboardStateChange, true, true);
      } else if (next === 0 && previous > 0) {
        scheduleOnRN(handleKeyboardStateChange, false, false);
      }
    },
  );

  const onComposerLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const measured = event.nativeEvent.layout.height;
      if (measured > 0) {
        composerHeightSV.value = measured;
      }
    },
    [composerHeightSV],
  );

  const composerAnimatedStyle = useAnimatedStyle(() => {
    const kbHeight = Math.max(0, -keyboardTranslateY.value);
    const lift = computeKeyboardLift(
      kbHeight,
      screenBottomOffsetSV.value,
      closedBottomInsetSV.value,
      keyboardGapSV.value,
    );
    return {
      transform: [{ translateY: -lift }],
    };
  });

  const contentAnimatedStyle = useAnimatedStyle(() => {
    const kbHeight = Math.max(0, -keyboardTranslateY.value);
    const lift = computeKeyboardLift(
      kbHeight,
      screenBottomOffsetSV.value,
      closedBottomInsetSV.value,
      keyboardGapSV.value,
    );
    return {
      paddingBottom: lift + composerHeightSV.value,
    };
  });

  const bottomVeilAnimatedStyle = useAnimatedStyle(() => {
    const kbHeight = Math.max(0, -keyboardTranslateY.value);
    const lift = computeKeyboardLift(
      kbHeight,
      screenBottomOffsetSV.value,
      closedBottomInsetSV.value,
      keyboardGapSV.value,
    );
    const extraLift = Math.max(0, lift - closedBottomInsetSV.value);
    return {
      transform: [{ translateY: -extraLift }],
    };
  });

  const reset = useCallback((offset?: number) => {
    dragging.current = false;
    restore.current = offset;
    follow.current = offset === undefined;
    setAway(!follow.current);
  }, []);

  const scrollToBottom = useCallback(
    (animated = false) => {
      reset();
      delete reading.offset;
      if (animated) {
        toEnd(true);
      } else {
        schedule();
      }
    },
    [reading, reset, schedule, toEnd],
  );

  const track = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentSize, layoutMeasurement, contentOffset } = event.nativeEvent;
    contentHeight.current = contentSize.height;
    visibleHeight.current = layoutMeasurement.height;
    if (!dragging.current && follow.current) return;
    const end = nearEnd(contentSize.height, layoutMeasurement.height, contentOffset.y);
    follow.current = end;
    if (end) delete reading.offset;
    else reading.offset = Math.max(0, contentOffset.y);
    setAway(!end);
  };

  return {
    keyboardTranslateY,
    keyboardProgress,
    keyboardVisible,
    composerAnimatedStyle,
    contentAnimatedStyle,
    bottomVeilAnimatedStyle,
    onComposerLayout,
    away,
    reset,
    /** Shows the very end of the list (FlatList's `scrollToEnd` stops short of its padding). */
    scrollToEnd: toEnd,
    listRef: attachList,
    scrollToBottom,
    listProps: {
      onLayout: (event: LayoutChangeEvent) => {
        visibleHeight.current = event.nativeEvent.layout.height;
        schedule();
      },
      onContentSizeChange: (_width: number, height: number) => {
        contentHeight.current = height;
        if (height > 0) schedule();
      },
      onScrollBeginDrag: () => {
        dragging.current = true;
        restore.current = undefined;
      },
      onScroll: track,
      onScrollEndDrag: (e: NativeSyntheticEvent<NativeScrollEvent>) => {
        track(e);
        dragging.current = false;
      },
      onMomentumScrollBegin: () => {
        dragging.current = true;
      },
      onMomentumScrollEnd: (e: NativeSyntheticEvent<NativeScrollEvent>) => {
        track(e);
        dragging.current = false;
      },
      scrollEventThrottle: 32,
    },
  };
}
