/*
 * SkSL for the Bot burning a reply (mobile-bot-cleanup). Coordinates are the overlay canvas's
 * points; the effects are compiled on first use, not at import (launch stays light).
 */
import { Skia, type SkRuntimeEffect } from '@shopify/react-native-skia';

const NOISE = `
float hash(float2 p) {
  return fract(sin(dot(p, float2(127.1, 311.7))) * 43758.5453);
}
float noise(float2 p) {
  float2 i = floor(p);
  float2 f = fract(p);
  float2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + float2(1.0, 0.0)), u.x),
             mix(hash(i + float2(0.0, 1.0)), hash(i + float2(1.0, 1.0)), u.x), u.y);
}
float fbm(float2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    v += a * noise(p);
    p = p * 2.03 + float2(1.7, 9.2);
    a *= 0.5;
  }
  return v;
}
`;

/**
 * The flame: from the Bot's mouth to the message, noise-driven, widening as it goes and bending
 * upward with the heat. Temperature runs white-yellow at the core to orange and red at the edge.
 */
const FIRE = `
uniform float2 mouth;
uniform float2 target;
uniform float reach;
uniform float power;
uniform float time;
uniform float spread;
${NOISE}
half3 ramp(float heat) {
  half3 red = half3(0.78, 0.12, 0.05);
  half3 orange = half3(1.0, 0.45, 0.08);
  half3 yellow = half3(1.0, 0.82, 0.25);
  half3 white = half3(1.0, 0.97, 0.86);
  if (heat < 0.3) return mix(half3(0.25, 0.02, 0.0), red, heat / 0.3);
  if (heat < 0.55) return mix(red, orange, (heat - 0.3) / 0.25);
  if (heat < 0.8) return mix(orange, yellow, (heat - 0.55) / 0.25);
  return mix(yellow, white, min(1.0, (heat - 0.8) / 0.2));
}
half4 main(float2 p) {
  float2 axis = target - mouth;
  float len = max(1.0, length(axis));
  float2 dir = axis / len;
  float2 nrm = float2(-dir.y, dir.x);
  float2 rel = p - mouth;
  float s = dot(rel, dir) / len;
  // Hot gas rises: the farther along, the more the flame bends up.
  float2 lifted = rel + float2(0.0, s * s * len * 0.1);
  float d = dot(lifted, nrm);
  if (s < -0.06 || s > reach * 1.18 + 0.02) return half4(0.0);
  float half_width = mix(2.5, spread, smoothstep(0.0, 1.0, s)) + max(0.0, s - 1.0) * spread * 2.5;
  float n = fbm(float2(s * len / 20.0 - time * 7.0, d / 16.0 + time * 1.7));
  float body = 1.0 - abs(d) / (half_width * (0.7 + 0.7 * n));
  float front = smoothstep(reach * 1.18, reach * 0.9, s);
  float root = smoothstep(-0.06, 0.05, s);
  float heat = clamp(body, 0.0, 1.0) * front * root * power * (1.5 - 0.6 * clamp(s, 0.0, 1.0)) * (0.6 + 0.9 * n);
  float a = smoothstep(0.04, 0.32, heat);
  return half4(ramp(heat) * a, a);
}
`;

/**
 * The reply burning from where the flame touches it: past the front it is gone, just behind
 * the front a glowing edge, then a charred, curling band; the rest of the message is untouched.
 */
const BURN = `
uniform shader image;
uniform float2 origin;
uniform float4 rect;
uniform float progress;
uniform float time;
${NOISE}
half4 main(float2 p) {
  float far = length(max(abs(origin - rect.xy), abs(rect.xy + rect.zw - origin)));
  float reach = length(p - origin) / max(1.0, far);
  float n = fbm(p / 14.0 + float2(time * 0.4, 0.0));
  float edge = reach + (n - 0.5) * 0.28 - (progress * 1.3 - 0.12);
  if (edge < 0.0) return half4(0.0);
  // The paper curls toward the fire as it chars: sample a little further from the front.
  float curl = smoothstep(0.1, 0.0, edge);
  float2 away = normalize(p - origin + float2(0.001, 0.0));
  half4 c = image.eval(p + away * curl * 4.0);
  float charred = smoothstep(0.16, 0.0, edge);
  half3 ash = half3(0.09, 0.055, 0.035) * c.a;
  half3 col = mix(c.rgb, ash, charred);
  float glow = smoothstep(0.045, 0.0, edge) * (0.7 + 0.6 * n);
  col += half3(1.0, 0.48, 0.1) * glow * c.a * 1.7;
  return half4(col, c.a);
}
`;

let fire: SkRuntimeEffect | null = null;
let burn: SkRuntimeEffect | null = null;

function compile(source: string): SkRuntimeEffect {
  const effect = Skia.RuntimeEffect.Make(source);
  if (effect === null) throw new Error('cleanup shader failed to compile');
  return effect;
}

export function fireEffect(): SkRuntimeEffect {
  fire ??= compile(FIRE);
  return fire;
}

export function burnEffect(): SkRuntimeEffect {
  burn ??= compile(BURN);
  return burn;
}
