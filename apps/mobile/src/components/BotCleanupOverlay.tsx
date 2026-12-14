import {
  Blur,
  BlurMask,
  Canvas,
  Circle,
  Group,
  Image,
  ImageShader,
  Oval,
  Path,
  RadialGradient,
  Rect,
  Shader,
  Skia,
  useImage,
  vec,
  type SkImage,
  type SkPath,
} from '@shopify/react-native-skia';
import React, {
  useEffect,
  forwardRef,
  useCallback,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { StyleSheet, View } from 'react-native';
import {
  useDerivedValue,
  useFrameCallback,
  useSharedValue,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import VELVET from '../../assets/mascot/bot-mascot-velvet.png';
import {
  burnParticleCircles,
  CLEANUP_TIME_SCALE,
  cleanupTimeline,
  easeInOutSine,
  easeOutCubic,
  flightStretch,
  jumpArc,
  landingSquash,
  makeBurnParticles,
  makeScraps,
  messageHold,
  phase,
  scrapPose,
  type BurnParticle,
  type CleanupKind,
  type CleanupPoint,
  type CleanupRect,
  type Scrap,
} from '../lib/botCleanupMotion';
import { getScaledMascotMetrics } from '../lib/botMascotMotion';
import { burnEffect, fireEffect } from '../lib/cleanupShaders';
import { CHAT_METRICS } from '../theme/chatPalette';

/** One cleanup for the overlay to perform, in the overlay's points. */
export interface CleanupPerformance {
  kind: CleanupKind;
  /** The message as it looks now. */
  image: SkImage;
  rect: CleanupRect;
  /** The Bot lands left of an author message, right of a reply. */
  side: 'left' | 'right';
  /** The Bot's centre: where it jumps from, lands, and ends. */
  from: CleanupPoint;
  spot: CleanupPoint;
  home: CleanupPoint;
  /** False while another cleanup waits: the Bot stays for it instead of hopping home. */
  returnHome: boolean;
  /** The stage is up: hide the real bubble and header Bot. */
  onStart: () => void;
  /** The message is gone: close its gap. */
  onReflow: () => void;
}

export interface BotCleanupOverlayHandle {
  play(performance: CleanupPerformance): Promise<void>;
  /** Jump to the end (a tap anywhere does this too). */
  skip(): void;
}

interface Props {
  isDark: boolean;
}

const SIZE = CHAT_METRICS.heroAvatar;
const APEX = 72;

/**
 * The stage for the Bot cleaning up a message: drawn with Skia over the whole page and driven
 * by one clock on the UI thread. The canvas stays mounted (empty when idle) so a show starts on
 * its first frame.
 */
export const BotCleanupOverlay = forwardRef<BotCleanupOverlayHandle, Props>(
  function BotCleanupOverlay({ isDark }, ref) {
    const [current, setCurrent] = useState<CleanupPerformance | null>(null);
    const clock = useSharedValue(0);
    const total = useSharedValue(0);
    const reflowAt = useSharedValue(0);
    const reflowed = useSharedValue(false);
    const running = useSharedValue(false);
    const finish = useRef<(() => void) | null>(null);
    const performanceRef = useRef<CleanupPerformance | null>(null);

    const handleReflow = useCallback(() => {
      performanceRef.current?.onReflow();
    }, []);
    const handleDone = useCallback(() => {
      const done = finish.current;
      // Staying for the next message: keep the Bot on stage until that one starts.
      if (performanceRef.current?.returnHome !== false) setCurrent(null);
      finish.current = null;
      performanceRef.current = null;
      done?.();
    }, []);

    const frame = useFrameCallback((info) => {
      'worklet';
      if (!running.value) return;
      // A dropped frame slows the show down rather than skipping part of it.
      const dt = Math.min(info.timeSincePreviousFrame ?? 16, 1000 / 30);
      clock.value = Math.min(total.value, clock.value + dt * CLEANUP_TIME_SCALE);
      if (!reflowed.value && clock.value >= reflowAt.value) {
        reflowed.value = true;
        scheduleOnRN(handleReflow);
      }
      if (clock.value >= total.value) {
        running.value = false;
        scheduleOnRN(handleDone);
      }
    }, false);

    useImperativeHandle(
      ref,
      () => ({
        play(performance) {
          return new Promise<void>((resolve) => {
            const timeline = cleanupTimeline(performance.kind);
            performanceRef.current = performance;
            finish.current = resolve;
            clock.value = 0;
            total.value = performance.returnHome ? timeline.total : timeline.jumpBack[0];
            reflowAt.value = timeline.reflowAt;
            reflowed.value = false;
            setCurrent(performance);
          });
        },
        skip() {
          clock.value = total.value;
        },
      }),
      [clock, frame, reflowAt, reflowed, running, total],
    );

    // The canvas stays mounted and its shaders warm, so a show starts on its first frame.
    const texture = useImage(VELVET);
    // Start the clock once the stage has been drawn, and only then swap the real bubble and
    // header Bot for the stage's copies.
    useEffect(() => {
      if (current === null || running.value) return;
      let second = 0;
      const first = requestAnimationFrame(() => {
        second = requestAnimationFrame(() => {
          current.onStart();
          running.value = true;
          frame.setActive(true);
        });
      });
      return () => {
        cancelAnimationFrame(first);
        cancelAnimationFrame(second);
      };
    }, [current, frame, running]);

    const playing = current !== null;
    return (
      <View
        style={StyleSheet.absoluteFill}
        pointerEvents={playing ? 'auto' : 'none'}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        // A tap anywhere skips to the end.
        onStartShouldSetResponder={() => playing}
        onResponderRelease={() => {
          clock.value = total.value;
        }}
      >
        <Canvas style={StyleSheet.absoluteFill}>
          {texture !== null && <ShaderWarmup texture={texture} />}
          {current !== null && texture !== null && (
            <Stage performance={current} clock={clock} isDark={isDark} texture={texture} />
          )}
        </Canvas>
      </View>
    );
  },
);

const WARM_RECT = Skia.XYWHRect(0, 0, 2, 2);
const WARM_FIRE = { mouth: [0, 1], target: [2, 1], reach: 1, power: 1, time: 0, spread: 1 };
const WARM_BURN = { origin: [0, 0], rect: [0, 0, 2, 2], progress: 0.5, time: 0 };

/**
 * Metal compiles a shader's pipeline on its first draw, which stalled the first flame by up to
 * 300 ms. Drawing each effect once, invisibly, while the page is idle moves that cost off the show.
 */
function ShaderWarmup({ texture }: { texture: SkImage }): React.JSX.Element {
  return (
    <Group opacity={0.01}>
      <Rect rect={WARM_RECT}>
        <Shader source={fireEffect()} uniforms={WARM_FIRE} />
      </Rect>
      <Rect rect={WARM_RECT}>
        <Shader source={burnEffect()} uniforms={WARM_BURN}>
          <ImageShader image={texture} fit="fill" rect={WARM_RECT} />
        </Shader>
      </Rect>
      <Circle cx={1} cy={1} r={1} color="#000000">
        <BlurMask blur={2} style="normal" />
      </Circle>
      <Circle cx={1} cy={1} r={1} color="#000000">
        <BlurMask blur={1.4} style="solid" />
      </Circle>
    </Group>
  );
}

function Stage({
  performance,
  clock,
  isDark,
  texture,
}: {
  performance: CleanupPerformance;
  clock: SharedValue<number>;
  isDark: boolean;
  texture: SkImage;
}): React.JSX.Element {
  const { kind, rect, side, image } = performance;
  const timeline = cleanupTimeline(kind);
  const facing = side === 'left' ? 1 : -1;
  const metrics = getScaledMascotMetrics(SIZE);
  const from = performance.from;
  const spot = performance.spot;
  const home = performance.home;
  const returnHome = performance.returnHome;

  // The Bot: where it is and how it is squashed, from the clock.
  const pose = useDerivedValue(() => {
    const t = clock.value;
    let x = spot.x;
    let y = spot.y;
    let sx: number;
    let sy: number;
    let rot = 0;
    if (t < timeline.jumpOut[1]) {
      const p = phase(t, timeline.jumpOut);
      const at = jumpArc(from, spot, p, APEX);
      const [fx, fy] = flightStretch(p);
      x = at.x;
      y = at.y;
      sx = fx;
      sy = fy;
      rot = facing * Math.sin(Math.PI * p) * 0.18;
    } else if (returnHome && t >= timeline.jumpBack[0]) {
      const p = phase(t, timeline.jumpBack);
      const at = jumpArc(spot, home, p, APEX);
      const [fx, fy] = flightStretch(p);
      x = at.x;
      y = at.y;
      sx = fx;
      sy = fy;
      rot = -facing * Math.sin(Math.PI * p) * 0.18;
    } else {
      const squash = landingSquash(phase(t, timeline.land));
      sy = squash;
      sx = 2 - squash;
      const w = easeInOutSine(phase(t, timeline.windUp));
      const a = phase(t, timeline.act);
      const inAct = t >= timeline.act[0] && t < timeline.act[1];
      if (kind === 'blow') {
        // Breathing in swells the body; breathing out deflates it with a push backwards.
        const out = inAct ? easeOutCubic(Math.min(1, a * 2.2)) : t >= timeline.act[1] ? 1 : 0;
        const settle = t >= timeline.act[1] ? 0 : 1;
        const swell =
          w * (1 - out) * 0.14 + (out > 0 ? -0.1 * Math.sin(Math.PI * Math.min(1, a * 1.4)) : 0);
        sx *= 1 + swell;
        sy *= 1 + swell * 0.85;
        x -= facing * 8 * Math.sin(Math.PI * Math.min(1, a * 1.25)) * settle;
        const f = phase(t, timeline.flourish);
        rot = Math.sin(f * Math.PI * 6) * 0.16 * (1 - f);
      } else {
        // Charging tightens and trembles; the flame pushes back a little; then a hiccup.
        sx *= 1 + w * 0.06 * (inAct || t >= timeline.act[1] ? 0.4 : 1);
        sy *= 1 - w * 0.07 * (inAct || t >= timeline.act[1] ? 0.4 : 1);
        x += Math.sin(t * 0.9) * 1.3 * w * (t < timeline.act[0] ? 1 : 0);
        if (inAct) {
          x -= facing * 4 * Math.min(1, a * 6) * (1 - Math.max(0, (a - 0.85) / 0.15));
          x += Math.sin(t * 1.4) * 0.7;
        }
        const f = phase(t, timeline.flourish);
        y -= Math.sin(Math.PI * Math.min(1, f * 1.6)) * 9;
        sy *= 1 + Math.sin(Math.PI * Math.min(1, f * 1.6)) * 0.05;
      }
    }
    return { x, y, sx, sy, rot };
  });

  const botTransform = useDerivedValue(() => [
    { translateX: pose.value.x },
    { translateY: pose.value.y },
    { rotate: pose.value.rot },
    { scaleX: pose.value.sx },
    { scaleY: pose.value.sy },
  ]);

  // Eyes: open, straining (wind-up), squeezed (blowing / fire), or happy arcs at the end.
  const eyes = useDerivedValue(() => {
    const t = clock.value;
    const landed = t >= timeline.jumpOut[1] && (!returnHome || t < timeline.jumpBack[0]);
    const w = phase(t, timeline.windUp);
    const inAct = t >= timeline.act[0] && t < timeline.act[1];
    let open = 1;
    if (landed && t >= timeline.windUp[0] && t < timeline.act[0]) open = 1 - 0.45 * w;
    if (inAct) open = kind === 'blow' ? 0.22 : 0.38;
    const happy = t >= timeline.flourish[0] && t < timeline.jumpBack[0] ? 1 : 0;
    const look = landed ? facing * SIZE * 0.05 : 0;
    return { open, happy, look };
  });
  const eyeH = metrics.eyeHeight * 1.05;
  const eyeW = metrics.eyeWidth;
  const eyeCY = -metrics.eyeHeight * 0.12;
  const eyeDX = metrics.eyeGap / 2 + eyeW / 2;
  const leftEye = useDerivedValue(() => {
    const h = eyeH * eyes.value.open;
    return Skia.XYWHRect(-eyeDX - eyeW / 2 + eyes.value.look, eyeCY - h / 2, eyeW, h);
  });
  const rightEye = useDerivedValue(() => {
    const h = eyeH * eyes.value.open;
    return Skia.XYWHRect(eyeDX - eyeW / 2 + eyes.value.look, eyeCY - h / 2, eyeW, h);
  });
  const openEyesOpacity = useDerivedValue(() => 1 - eyes.value.happy);
  const happyOpacity = useDerivedValue(() => eyes.value.happy);
  const happyPath = useMemo(() => {
    const path = Skia.PathBuilder.Make();
    for (const cx of [-eyeDX, eyeDX]) {
      path.addArc(
        Skia.XYWHRect(cx - eyeW * 0.85, eyeCY - eyeW * 0.3, eyeW * 1.7, eyeW * 1.5),
        200,
        140,
      );
    }
    return path.detach();
  }, [eyeCY, eyeDX, eyeW]);

  // Mouth: an "o" while blowing, wide open for the flame, a small one for the hiccup.
  const mouth = useDerivedValue(() => {
    const t = clock.value;
    const a = phase(t, timeline.act);
    const inAct = t >= timeline.act[0] && t < timeline.act[1];
    const f = phase(t, timeline.flourish);
    let w = 0;
    let h = 0;
    if (inAct) {
      const env = Math.min(1, a * 8) * Math.min(1, (1 - a) * 6);
      w = (kind === 'blow' ? SIZE * 0.085 : SIZE * 0.13) * env;
      h = (kind === 'blow' ? SIZE * 0.1 : SIZE * 0.09) * env;
    } else if (kind === 'burn' && f > 0 && f < 0.5) {
      const env = Math.sin(Math.PI * f * 2);
      w = SIZE * 0.06 * env;
      h = SIZE * 0.05 * env;
    }
    return Skia.XYWHRect(facing * SIZE * 0.17 - w / 2, SIZE * 0.13 - h / 2, w, h);
  });

  // Fur puffing up while breathing in (blow), a warm glow while charging (burn).
  const puff = useDerivedValue(() => {
    if (kind !== 'blow') return 0;
    const t = clock.value;
    const w = easeInOutSine(phase(t, timeline.windUp));
    const a = phase(t, timeline.act);
    return w * (1 - Math.min(1, a * 3));
  });
  const puffTransform = useDerivedValue(() => [{ scale: 1 + puff.value * 0.09 }]);
  const puffOpacity = useDerivedValue(() => puff.value * 0.55);
  const glow = useDerivedValue(() => {
    if (kind !== 'burn') return 0;
    const t = clock.value;
    const w = phase(t, timeline.windUp);
    const a = phase(t, timeline.act);
    return t < timeline.act[0] ? w : t < timeline.act[1] ? 0.7 * (1 - a) + 0.2 : 0;
  });

  // The message's place and the Bot's mouth in overlay points.
  const mouthAt = useMemo(
    () => ({ x: spot.x + facing * SIZE * 0.2, y: spot.y + SIZE * 0.13 }),
    [facing, spot.x, spot.y],
  );
  const hit = useMemo(
    () => ({
      x: side === 'left' ? rect.x + 4 : rect.x + rect.w - 4,
      y: Math.min(Math.max(mouthAt.y, rect.y + 10), rect.y + rect.h - 10),
    }),
    [mouthAt.y, rect, side],
  );

  return (
    <>
      {kind === 'blow' ? (
        <Blow
          performance={performance}
          clock={clock}
          facing={facing}
          mouth={mouthAt}
          isDark={isDark}
        />
      ) : (
        <Burn performance={performance} clock={clock} mouth={mouthAt} hit={hit} image={image} />
      )}
      <Group transform={botTransform}>
        <Group transform={puffTransform} opacity={puffOpacity}>
          <Image image={texture} x={-SIZE / 2} y={-SIZE / 2} width={SIZE} height={SIZE}>
            <Blur blur={2.2} />
          </Image>
        </Group>
        <Image image={texture} x={-SIZE / 2} y={-SIZE / 2} width={SIZE} height={SIZE} />
        <Circle cx={0} cy={SIZE * 0.16} r={SIZE * 0.34} opacity={glow}>
          <RadialGradient
            c={vec(0, SIZE * 0.16)}
            r={SIZE * 0.34}
            colors={['rgba(255,170,60,0.75)', 'rgba(255,90,20,0)']}
          />
        </Circle>
        <Group opacity={openEyesOpacity}>
          <Oval rect={leftEye} color="#FFFFFF" />
          <Oval rect={rightEye} color="#FFFFFF" />
        </Group>
        <Path
          path={happyPath}
          style="stroke"
          strokeWidth={Math.max(1.5, eyeW * 0.42)}
          strokeCap="round"
          color="#FFFFFF"
          opacity={happyOpacity}
        />
        <Oval rect={mouth} color="#0B2A4A" />
      </Group>
    </>
  );
}

/** The author message torn into paper scraps and carried off by the Bot's breath. */
function Blow({
  performance,
  clock,
  facing,
  mouth,
  isDark,
}: {
  performance: CleanupPerformance;
  clock: SharedValue<number>;
  facing: number;
  mouth: CleanupPoint;
  isDark: boolean;
}): React.JSX.Element {
  const { rect, image } = performance;
  const timeline = cleanupTimeline('blow');
  const scraps = useMemo(
    () => makeScraps(rect.w, rect.h, performance.side, Math.round(rect.y * 13 + rect.w)),
    [performance.side, rect.h, rect.w, rect.y],
  );
  // Until the gust starts, the message is drawn whole (no seams between the scraps).
  const holdTransform = useDerivedValue(() => {
    const t = clock.value;
    const hold = messageHold(t - timeline.act[0], easeInOutSine(phase(t, timeline.windUp)), facing);
    return [{ translateX: hold.dx }, { translateY: hold.dy }];
  });
  const holdOpacity = useDerivedValue(() => (clock.value < timeline.act[0] ? 1 : 0));
  // Gusts: a few curved streaks from the mouth across the message.
  const streaks = useDerivedValue(() => {
    const path = Skia.PathBuilder.Make();
    const t = clock.value - timeline.act[0];
    if (t < 0 || t > 520) return path.detach();
    const length = Math.abs(rect.x + (facing > 0 ? rect.w : 0) - mouth.x) + 40;
    for (let i = 0; i < 4; i++) {
      const lane = (i - 1.5) * 9;
      const head = Math.min(1, (t - i * 35) / 260);
      const tail = Math.max(0, (t - 140 - i * 35) / 300);
      if (head <= tail) continue;
      const x0 = mouth.x + facing * length * tail;
      const x1 = mouth.x + facing * length * head;
      const y0 = mouth.y + lane * tail * 1.6;
      const y1 = mouth.y + lane * head * 1.6;
      path.moveTo(x0, y0);
      path.quadTo((x0 + x1) / 2, (y0 + y1) / 2 - 6 * Math.sin(i + t * 0.01), x1, y1);
    }
    return path.detach();
  });
  return (
    <>
      <Group transform={holdTransform} opacity={holdOpacity}>
        <Image image={image} x={rect.x} y={rect.y} width={rect.w} height={rect.h} fit="fill" />
      </Group>
      {scraps.map((scrap, index) => (
        <PaperScrap
          // Scraps are cut once per performance and never reorder.
          key={String(index)}
          scrap={scrap}
          image={image}
          rect={rect}
          clock={clock}
          facing={facing}
        />
      ))}
      <Path
        path={streaks}
        style="stroke"
        strokeWidth={2}
        strokeCap="round"
        color={isDark ? 'rgba(255,255,255,0.42)' : 'rgba(80,140,200,0.38)'}
      >
        <BlurMask blur={1.2} style="normal" />
      </Path>
    </>
  );
}

/** One torn piece of the message, carried by the gust: spinning, fluttering, fading. */
function PaperScrap({
  scrap,
  image,
  rect,
  clock,
  facing,
}: {
  scrap: Scrap;
  image: SkImage;
  rect: CleanupRect;
  clock: SharedValue<number>;
  facing: number;
}): React.JSX.Element {
  const timeline = cleanupTimeline('blow');
  const clip = useMemo(() => {
    const [ax, ay, bx, by, cx2, cy2, dx, dy] = scrap.quad;
    return Skia.PathBuilder.Make()
      .moveTo(rect.x + ax, rect.y + ay)
      .lineTo(rect.x + bx, rect.y + by)
      .lineTo(rect.x + cx2, rect.y + cy2)
      .lineTo(rect.x + dx, rect.y + dy)
      .close()
      .detach();
  }, [rect.x, rect.y, scrap]);
  const pose = useDerivedValue(() => {
    const t = clock.value;
    const inhale = easeInOutSine(phase(t, timeline.windUp));
    return scrapPose(scrap, t - timeline.act[0], inhale, facing);
  });
  const cx = rect.x + scrap.sx + scrap.sw / 2;
  const cy = rect.y + scrap.sy + scrap.sh / 2;
  const transform = useDerivedValue(() => [
    { translateX: cx + pose.value.dx },
    { translateY: cy + pose.value.dy },
    { rotate: pose.value.angle },
    { scaleX: pose.value.scale * pose.value.flip },
    { scaleY: pose.value.scale },
    { translateX: -cx },
    { translateY: -cy },
  ]);
  const opacity = useDerivedValue(() => pose.value.alpha);
  return (
    <Group transform={transform} opacity={opacity} clip={clip}>
      <Image image={image} x={rect.x} y={rect.y} width={rect.w} height={rect.h} fit="fill" />
    </Group>
  );
}

/** The reply set alight: a noise-driven flame, the message charring away, embers, ash and smoke. */
function Burn({
  performance,
  clock,
  mouth,
  hit,
  image,
}: {
  performance: CleanupPerformance;
  clock: SharedValue<number>;
  mouth: CleanupPoint;
  hit: CleanupPoint;
  image: SkImage;
}): React.JSX.Element {
  const { rect } = performance;
  const timeline = cleanupTimeline('burn');
  const fire = fireEffect();
  const burn = burnEffect();
  const start = timeline.act[0] + 130;
  const end = timeline.act[1] - 40;
  const origin = useMemo(() => ({ x: hit.x - rect.x, y: hit.y - rect.y }), [hit, rect]);
  const embers = useMemo(
    () => makeBurnParticles(rect.w, rect.h, origin, 90, 7, 'ember'),
    [origin, rect.h, rect.w],
  );
  const ash = useMemo(
    () => makeBurnParticles(rect.w, rect.h, origin, 46, 11, 'ash'),
    [origin, rect.h, rect.w],
  );
  const smoke = useMemo(
    () => makeBurnParticles(rect.w, rect.h, origin, 16, 17, 'smoke'),
    [origin, rect.h, rect.w],
  );

  const progress = useDerivedValue(() =>
    Math.min(1, Math.max(0, (clock.value - start) / (end - start))),
  );
  const fireUniforms = useDerivedValue(() => {
    const t = clock.value;
    const a = phase(t, timeline.act);
    const power = Math.min(1, a * 7) * Math.min(1, (1 - a) * 5);
    // The flame follows the burn front across the message.
    const away = Math.sign(hit.x - mouth.x) || 1;
    // Same front as the burn shader: reach = progress * 1.3 - 0.12 of the farthest corner.
    const front = Math.min(rect.w - 6, Math.max(0, progress.value * 1.3 - 0.12) * rect.w);
    return {
      mouth: [mouth.x, mouth.y],
      target: [hit.x + away * front, hit.y],
      reach: Math.min(1, a * 6),
      power,
      time: t / 1000,
      spread: Math.min(38, rect.h * 0.55 + 12),
    };
  });
  const burnUniforms = useDerivedValue(() => ({
    origin: [hit.x, hit.y],
    rect: [rect.x, rect.y, rect.w, rect.h],
    progress: progress.value,
    time: clock.value / 1000,
  }));

  const rx = rect.x;
  const ry = rect.y;
  // Each derived value reads the clock itself: that is how it knows to update every frame.
  const particlePath = (
    list: BurnParticle[],
    t: number,
    from: number,
    to: number,
    stretch: number,
  ) => {
    'worklet';
    return burnParticlesPath(list, t, start, end, rx, ry, from, to, stretch);
  };
  const embersHot = useDerivedValue(() => particlePath(embers, clock.value, 0, 0.35, 1));
  const embersWarm = useDerivedValue(() => particlePath(embers, clock.value, 0.35, 0.7, 1));
  const embersDim = useDerivedValue(() => particlePath(embers, clock.value, 0.7, 1, 1));
  const ashLight = useDerivedValue(() => particlePath(ash, clock.value, 0, 0.6, 1));
  const ashFading = useDerivedValue(() => particlePath(ash, clock.value, 0.6, 1, 1));
  const smokePath = useDerivedValue(() => particlePath(smoke, clock.value, 0, 1, 1));
  // The hiccup: a few small puffs from the mouth.
  const hiccup = useDerivedValue(() => {
    const path = Skia.PathBuilder.Make();
    const f = phase(clock.value, timeline.flourish);
    if (f <= 0.2 || f >= 1) return path.detach();
    for (let i = 0; i < 3; i++) {
      const k = Math.max(0, f - 0.2 - i * 0.12) / 0.6;
      if (k <= 0 || k >= 1) continue;
      path.addCircle(mouth.x + (i - 1) * 5, mouth.y - 8 - k * 34, 5 + k * 10);
    }
    return path.detach();
  });
  const hiccupOpacity = useDerivedValue(() => {
    const f = phase(clock.value, timeline.flourish);
    return f < 0.6 ? 0.55 : 0.55 * (1 - (f - 0.6) / 0.4);
  });
  const messageOpacity = useDerivedValue(() => (progress.value >= 1 ? 0 : 1));

  const pad = 120;
  // The flame can reach anywhere across the message, so its box spans the message and the mouth.
  const left = Math.min(mouth.x, rect.x) - pad;
  const right = Math.max(mouth.x, rect.x + rect.w) + pad;
  const fireBox = {
    x: left,
    y: Math.min(mouth.y, rect.y) - pad,
    w: right - left,
    h: Math.abs(mouth.y - rect.y) + rect.h + pad * 2,
  };
  return (
    <>
      <Rect
        x={rect.x - 6}
        y={rect.y - 6}
        width={rect.w + 12}
        height={rect.h + 12}
        opacity={messageOpacity}
      >
        <Shader source={burn} uniforms={burnUniforms}>
          <ImageShader
            image={image}
            fit="fill"
            rect={Skia.XYWHRect(rect.x, rect.y, rect.w, rect.h)}
          />
        </Shader>
      </Rect>
      <Path path={smokePath} color="rgba(120,120,126,0.32)">
        <BlurMask blur={9} style="normal" />
      </Path>
      <Path path={ashFading} color="rgba(120,112,104,0.45)" />
      <Path path={ashLight} color="rgba(74,66,60,0.85)" />
      <Rect x={fireBox.x} y={fireBox.y} width={fireBox.w} height={fireBox.h}>
        <Shader source={fire} uniforms={fireUniforms} />
      </Rect>
      <Path path={embersDim} color="rgba(196,52,24,0.85)" />
      <Path path={embersWarm} color="#FF8A2A" />
      <Path path={embersHot} color="#FFE7A0">
        <BlurMask blur={1.4} style="solid" />
      </Path>
      <Path path={hiccup} color="rgb(120,120,126)" opacity={hiccupOpacity}>
        <BlurMask blur={4} style="normal" />
      </Path>
    </>
  );
}

function burnParticlesPath(
  list: readonly BurnParticle[],
  t: number,
  start: number,
  end: number,
  x: number,
  y: number,
  from: number,
  to: number,
  stretch: number,
): SkPath {
  'worklet';
  const path = Skia.PathBuilder.Make();
  for (const c of burnParticleCircles(list, t, start, end, from, to)) {
    path.addCircle(x + c.x, y + c.y, c.r * stretch);
  }
  return path.detach();
}
