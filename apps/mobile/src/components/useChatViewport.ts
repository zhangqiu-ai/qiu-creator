import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Keyboard,
  type KeyboardEvent,
  type FlatList,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type View,
} from 'react-native';
import { nearEnd, type ReadingState } from '../lib/assistant';

export function useChatViewport(reading: ReadingState) {
  const root = useRef<React.ComponentRef<typeof View>>(null);
  type ChatList = Pick<FlatList<unknown>, 'scrollToEnd' | 'scrollToOffset'>;
  const listRef = useRef<ChatList | null>(null);
  const attachList = useCallback((list: ChatList | null) => {
    listRef.current = list;
  }, []);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [away, setAway] = useState(reading.offset !== undefined);
  const follow = useRef(reading.offset === undefined);
  const dragging = useRef(false);
  const restore = useRef(reading.offset);
  const frame = useRef<number | undefined>(undefined);
  const bottom = useRef(0);
  const keyboardY = useRef(Infinity);
  const schedule = useCallback(() => {
    if (frame.current !== undefined) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = undefined;
      if (dragging.current) return;
      if (restore.current !== undefined) {
        listRef.current?.scrollToOffset({ offset: restore.current, animated: false });
        restore.current = undefined;
      } else if (follow.current) listRef.current?.scrollToEnd({ animated: false });
    });
  }, []);
  useEffect(() => {
    const change = (event: KeyboardEvent) => {
      keyboardY.current = event.endCoordinates.screenY;
      Keyboard.scheduleLayoutAnimation(event);
      setKeyboardHeight(Math.max(0, bottom.current - keyboardY.current));
    };
    const hide = (event: KeyboardEvent) => {
      keyboardY.current = Infinity;
      Keyboard.scheduleLayoutAnimation(event);
      setKeyboardHeight(0);
    };
    const move = Keyboard.addListener('keyboardWillChangeFrame', change);
    const close = Keyboard.addListener('keyboardWillHide', hide);
    return () => {
      move.remove();
      close.remove();
      if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    };
  }, []);
  const measure = useCallback(() => {
    root.current?.measureInWindow((_x, y, _width, h) => {
      bottom.current = y + h;
      setKeyboardHeight(Math.max(0, bottom.current - keyboardY.current));
    });
  }, []);
  const reset = useCallback((offset?: number) => {
    dragging.current = false;
    restore.current = offset;
    follow.current = offset === undefined;
    setAway(!follow.current);
  }, []);
  const scrollToBottom = useCallback(() => {
    reset();
    delete reading.offset;
    schedule();
  }, [reading, reset, schedule]);
  const track = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentSize, layoutMeasurement, contentOffset } = event.nativeEvent;
    if (!dragging.current && follow.current) return;
    const end = nearEnd(contentSize.height, layoutMeasurement.height, contentOffset.y);
    follow.current = end;
    if (end) delete reading.offset;
    else reading.offset = Math.max(0, contentOffset.y);
    setAway(!end);
  };
  return {
    root,
    measure,
    keyboardHeight,
    away,
    reset,
    listRef: attachList,
    scrollToBottom,
    listProps: {
      onLayout: schedule,
      onContentSizeChange: (_width: number, height: number) => {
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
