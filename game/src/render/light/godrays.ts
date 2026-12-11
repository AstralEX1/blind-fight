import Phaser from 'phaser';
import { WORLD_H, WORLD_W } from '../../sim/constants';

// Animated light rays over the backdrop (tier >= 1), research/18c (god rays pick) and 18b (ROUNDS shafts = the lit
// gaps between block shadows).
//
// Algorithm after the pixi-filters GodrayFilter (https://github.com/pixijs/filters, src/godray), MIT License,
// Copyright (c) 2013-2025 Mathew Groves, Chad Engler: ray brightness = turbulence noise over the direction from one
// point light, animated in time, faded with depth, added on top. Changes for this game:
// - one ADD Shader quad over the backdrop instead of a full-screen filter pass, so no framebuffer copy (research/18c
//   measured ~2.7 ms for a bare filter pass at 1080p on Apple M4);
// - pixi's noise input is only the ray coordinate and time, so a cheap value-noise fbm on (ray, time) replaces the
//   periodic 3D Perlin turbulence;
// - the noise is sharpened into separate shafts with dark gaps, and the shafts take two slowly drifting colours;
// - the baked block shadows (MULTIPLY) are drawn after this quad, so blocks cut the rays like ROUNDS wedges.

const PAD = 60; // world units past each edge (camera shake / zoom drift)

const FRAG = `#pragma phaserTemplate(shaderName)
#pragma phaserTemplate(extensions)
#pragma phaserTemplate(features)
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
#pragma phaserTemplate(fragmentDefine)
varying vec2 outTexCoord;
#pragma phaserTemplate(outVariables)
#pragma phaserTemplate(fragmentHeader)
uniform vec2 uLight;
uniform vec2 uSize;
uniform float uTime;
uniform float uGain;
uniform float uFreq;
uniform float uOct;
uniform float uSharp;
uniform float uReach;
uniform float uGlow;
uniform vec3 uColA;
uniform vec3 uColB;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

void main ()
{
  vec2 p = vec2(outTexCoord.x, 1.0 - outTexCoord.y) * uSize;
  vec2 v = p - uLight;
  float ray = v.x / max(v.y, 1.0);
  float n = 0.0;
  float amp = 0.5;
  float sc = 1.0;
  float tot = 0.0;
  for (int i = 0; i < 4; i++) {
    if (float(i) >= uOct) break;
    float fi = float(i);
    n += amp * vnoise(vec2(ray * uFreq * sc + fi * 17.3, uTime * (0.11 + 0.07 * fi) + fi * 5.1));
    tot += amp;
    sc *= 2.35;
    amp *= 0.55;
  }
  n /= tot;
  float shaft = smoothstep(uSharp, uSharp + 0.28, n);
  float t = clamp(p.y / uSize.y, 0.0, 1.0);
  float fall = 1.0 - uReach * t;
  float k = vnoise(vec2(ray * uFreq * 0.29 + 41.0, uTime * 0.045));
  vec3 col = mix(uColA, uColB, smoothstep(0.25, 0.75, k));
  // soft sky glow around the light (main colour) plus a faint bounce of the second colour from below (ROUNDS
  // key + fill), so the light reads as a source and each map gets its own two-colour sky
  float glow = uGlow * exp(-length(v) / (uSize.y * 0.75));
  float fill = uGlow * 0.45 * smoothstep(0.35, 1.0, t);
  // IGN dither (ADD can only add, so 0..1.5 levels): the glow and fill gradients are written to 8 bit here
  float dn = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  gl_FragColor = vec4(col * (shaft * fall * uGain) + uColA * glow + uColB * fill + dn * (1.5 / 255.0), 0.0);
}
`;

const rgb = (c: number): [number, number, number] => [((c >> 16) & 255) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255];

export interface RayLook {
  /** Light position (world units). */
  light: [number, number];
  /** Colour pair; the shafts drift between them. */
  colors: [number, number];
  /** Peak added brightness (0..1); the static shafts use ~0.08 alpha. */
  gain: number;
  /** Shafts per unit of tangent (more = thinner, denser shafts). */
  freq: number;
  /** Noise level where a shaft starts (higher = fewer, sharper shafts). */
  sharp: number;
  /** Fade from top to bottom: 0 = none, 1 = gone at the bottom. */
  reach: number;
  /** Strength of the soft glow around the light (0..0.3). */
  glow: number;
}

export class GodRays {
  readonly obj: Phaser.GameObjects.Shader;
  private time = 0;
  private octaves = 3;
  private L: [number, number] = [WORLD_W / 2 + PAD, -400 + PAD];
  private A: [number, number, number] = [1, 1, 1];
  private B: [number, number, number] = [1, 1, 1];
  private gain = 0;
  private freq = 3;
  private sharp = 0.5;
  private reach = 0.6;
  private glow = 0;

  constructor(scene: Phaser.Scene) {
    const w = WORLD_W + PAD * 2, h = WORLD_H + PAD * 2;
    this.obj = scene.add.shader({
      name: 'LightGodRays',
      fragmentSource: FRAG,
      setupUniforms: (set: (name: string, value: unknown) => void) => {
        set('uLight', this.L);
        set('uSize', [w, h]);
        set('uTime', this.time);
        set('uGain', this.gain);
        set('uFreq', this.freq);
        set('uOct', this.octaves);
        set('uSharp', this.sharp);
        set('uReach', this.reach);
        set('uGlow', this.glow);
        set('uColA', this.A);
        set('uColB', this.B);
      },
    } as Phaser.Types.GameObjects.Shader.ShaderQuadConfig, -PAD, -PAD, w, h);
    this.obj.setOrigin(0).setBlendMode(Phaser.BlendModes.ADD);
  }

  configure(r: RayLook): void {
    this.L = [r.light[0] + PAD, r.light[1] + PAD];
    this.A = rgb(r.colors[0]);
    this.B = rgb(r.colors[1]);
    this.gain = r.gain;
    this.freq = r.freq;
    this.sharp = r.sharp;
    this.reach = r.reach;
    this.glow = r.glow;
  }

  /** Noise octaves (1..4): 2 at tier 1, 3 at tier 2. */
  setDetail(octaves: number): void {
    this.octaves = Math.max(1, Math.min(4, octaves));
  }

  update(dt: number): void {
    this.time += dt;
  }

  setVisible(v: boolean): void {
    this.obj.setVisible(v);
  }

  destroy(): void {
    this.obj.destroy();
  }
}
