import Phaser from 'phaser';

// Per-map colour grade + anti-banding dither in ONE camera filter pass (it replaces the plain ColorMatrix grade, so the
// frame pays no extra pass). research/18c: a bare camera pass costs ~2.7 ms on its own, so we never stack a second one.
// 1. ColorMatrix (saturation + rgb gain), as before.
// 2. Split toning (ROUNDS key/fill, research/18b section 4): highlights lean to the map's key light colour, shadows to
//    its fill colour. The shift keeps luminance, so fighters keep their brightness and team colours stay readable.
// 3. Interleaved gradient noise (Jimenez 2014, the same IGN Phaser uses in GradientMap/Quantize), +-1 level of 8 bit,
//    so the dark sky and glow gradients do not show steps after the grade stretches them.

const NODE = 'FilterLightGrade';

const FRAG = `#pragma phaserTemplate(shaderName)
precision mediump float;
uniform sampler2D uMainSampler;
uniform float uColorMatrix[20];
uniform vec3 uHi;
uniform vec3 uLo;
uniform float uSplit;
uniform float uDither;
varying vec2 outTexCoord;
void main ()
{
  vec4 c = texture2D(uMainSampler, outTexCoord);
  if (c.a > 0.0) c.rgb /= c.a;
  vec3 r;
  r.r = uColorMatrix[0] * c.r + uColorMatrix[1] * c.g + uColorMatrix[2] * c.b + uColorMatrix[4];
  r.g = uColorMatrix[5] * c.r + uColorMatrix[6] * c.g + uColorMatrix[7] * c.b + uColorMatrix[9];
  r.b = uColorMatrix[10] * c.r + uColorMatrix[11] * c.g + uColorMatrix[12] * c.b + uColorMatrix[14];
  const vec3 W = vec3(0.299, 0.587, 0.114);
  float l = dot(r, W);
  float hi = smoothstep(0.45, 0.95, l);
  float lo = 1.0 - smoothstep(0.04, 0.4, l);
  r += (uHi - dot(uHi, W)) * hi * uSplit;
  r += (uLo - dot(uLo, W)) * lo * uSplit * 0.6 + uLo * lo * uSplit * 0.05;
  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  r += (n - 0.5) * uDither / 255.0;
  gl_FragColor = vec4(clamp(r, 0.0, 1.0) * c.a, c.a);
}
`;

type Manager = Phaser.Renderer.WebGL.RenderNodes.RenderNodeManager;
const Base = Phaser.Renderer.WebGL.RenderNodes.BaseFilterShader;

class GradeNode extends Base {
  constructor(manager: Manager) {
    super(NODE, manager, undefined, FRAG);
  }

  setupUniforms(controller: Phaser.Filters.Controller): void {
    const g = controller as LightGrade;
    const pm = (this as unknown as { programManager: { setUniform(n: string, v: unknown): void } }).programManager;
    pm.setUniform('uColorMatrix[0]', g.colorMatrix.getData());
    pm.setUniform('uHi', g.hi);
    pm.setUniform('uLo', g.lo);
    pm.setUniform('uSplit', g.split);
    pm.setUniform('uDither', g.dither);
  }
}

export class LightGrade extends Phaser.Filters.Controller {
  readonly colorMatrix = new Phaser.Display.ColorMatrix();
  hi: [number, number, number] = [1, 1, 1];
  lo: [number, number, number] = [0, 0, 0];
  split = 0;
  /** Dither amplitude in 8-bit levels (?dither=0 turns it off for A/B). */
  dither = typeof location !== 'undefined' && new URLSearchParams(location.search).get('dither') === '0' ? 0 : 1.5;

  constructor(camera: Phaser.Cameras.Scene2D.Camera) {
    const nodes = (camera.scene.renderer as Phaser.Renderer.WebGL.WebGLRenderer).renderNodes as unknown as {
      _nodeConstructors: Record<string, unknown>;
      addNodeConstructor(name: string, ctor: unknown): void;
    };
    if (!nodes._nodeConstructors[NODE]) nodes.addNodeConstructor(NODE, GradeNode);
    super(camera, NODE);
  }
}
