// Minimal WebGL2 post-processing engine for per-layer effects.
// Effects are single fragment-shader passes that take the layer's rendered
// canvas as a texture and return a shaded canvas (drawn back onto the 2D
// compositor). Shaders ported from vfx-js (https://github.com/fand/vfx-js,
// MIT © Takayosi Amagi) and adapted to our uniform set.
//
// Prototype: one effect (glitch). Structured so more effects + multi-pass
// chaining drop in later.
(function () {
  let gl = null;
  let glCanvas = null;
  let quadBuf = null;
  let supported = null;
  // Pool of input textures, round-robined per apply() call — not just one. A
  // single shared texture forces the GPU to stall: uploading new frame data
  // into a texture a still-in-flight previous draw is reading from requires
  // the browser to wait for that draw to retire first. Profiled at ~17ms for 4
  // chained effect calls in one frame (vs ~1.6ms if costs were purely
  // additive) before this fix — a project using several simultaneous layer
  // effects (grading + FX on other layers) hit this hard every frame.
  const TEXTURE_POOL_SIZE = 4;
  let texturePool = [];
  let texturePoolIndex = 0;
  const programs = Object.create(null); // name -> { program, loc:{...} }

  const VERT = `#version 300 es
precision highp float;
in vec2 position;
void main() { gl_Position = vec4(position, 0.0, 1.0); }
`;

  // Shared header for every effect. `time` arrives already offset by the layer's
  // seed/speed; `intensity` mixes effect vs. original. All effects flip Y to
  // match the 2D canvas and end by mixing against `orig` so intensity works
  // uniformly. Shaders ported from vfx-js (MIT © Takayosi Amagi).
  const HEAD = `#version 300 es
precision highp float;
uniform vec2 resolution;
uniform float time;
uniform float intensity;
uniform float scale;   // generic 0..1 "size/amount" knob (per-effect meaning)
uniform sampler2D src;
out vec4 outColor;
`;

  const NN = `
float nn(float y, float t) {
  float n = ( sin(y*.07 + t*8. + sin(y*.5 + t*10.)) + sin(y*.7 + t*2. + sin(y*.3 + t*8.))*.7 + sin(y*1.1 + t*2.8)*.4 );
  n += sin(y*124. + t*100.7) * sin(y*877. - t*38.8) * .3;
  return n;
}
`;
  const HSV = `
vec3 hsv2rgb(vec3 c){ vec4 K=vec4(1.,2./3.,1./3.,3.); vec3 p=abs(fract(c.xxx+K.xyz)*6.-K.www); return c.z*mix(K.xxx,clamp(p-K.xxx,0.,1.),c.y); }
vec3 rgb2hsv(vec3 c){ vec4 K=vec4(0.,-1./3.,2./3.,-1.); vec4 p=mix(vec4(c.bg,K.wz),vec4(c.gb,K.xy),step(c.b,c.g)); vec4 q=mix(vec4(p.xyw,c.r),vec4(c.r,p.yzx),step(p.x,c.r)); float d=q.x-min(q.w,q.y); float e=1e-10; return vec3(abs(q.z+(q.w-q.y)/(6.*d+e)),d/(q.x+e),q.x); }
vec3 hueShiftFn(vec3 rgb,float t){ vec3 hsv=rgb2hsv(rgb); hsv.x=fract(hsv.x+t); return hsv2rgb(hsv); }
`;
  const UV = `vec2 uv = gl_FragCoord.xy / resolution; uv.y = 1.0 - uv.y;`;
  // Mix RGB only and keep the source alpha, so effects never turn a transparent
  // pixel (e.g. a PNG logo's background) into opaque black.
  const MIX = `outColor = vec4(mix(orig.rgb, result.rgb, clamp(intensity, 0.0, 1.0)), orig.a);`;
  const RAND = `float rand(vec2 c){ return fract(sin(dot(c, vec2(12.9898,78.233)))*43758.5453); }`;

  const FRAGMENTS = {
    glitch: HEAD + NN + `
void main(){
  ${UV}
  vec4 orig = texture(src, uv); vec4 color = orig;
  float t = mod(time, 3.14*10.);
  float v = fract(sin(t*2.)*700.);
  if (abs(nn(uv.y,t)) < 1.2) v *= 0.01;
  vec2 focus=vec2(.5); float d=v*.6;
  vec2 ruv=focus+(uv-focus)*(1.-d), guv=focus+(uv-focus)*(1.-2.*d), buv=focus+(uv-focus)*(1.-3.*d);
  if (v > 0.1) {
    float y = floor(uv.y*13.*sin(35.*t)) + 1.;
    if (sin(36.*y*v) > 0.9) { ruv.x=uv.x+sin(76.*y)*.1; guv.x=uv.x+sin(34.*y)*.1; buv.x=uv.x+sin(59.*y)*.1; }
    v = pow(v*1.5, 2.)*.15;
    color.rgb *= .3;
    color.r += texture(src, vec2(uv.x+sin(t*123.45)*v, uv.y)).r;
    color.g += texture(src, vec2(uv.x+sin(t*157.67)*v, uv.y)).g;
    color.b += texture(src, vec2(uv.x+sin(t*143.67)*v, uv.y)).b;
  }
  if (abs(nn(uv.y,t)) > 1.1) {
    color.r = color.r*.5 + color.r*texture(src,ruv).r;
    color.g = color.g*.5 + color.g*texture(src,guv).g;
    color.b = color.b*.5 + color.b*texture(src,buv).b;
    color *= 2.;
  }
  color.a = orig.a;
  vec4 result = color; ${MIX}
}`,

    rgbShift: HEAD + NN + `
void main(){
  ${UV}
  vec4 orig = texture(src, uv);
  vec2 uvr=uv, uvg=uv, uvb=uv;
  float t = mod(time, 30.); float amp = 10./resolution.x;
  if (abs(nn(uv.y,t)) > 1.) { uvr.x+=nn(uv.y,t)*amp; uvg.x+=nn(uv.y,t+10.)*amp; uvb.x+=nn(uv.y,t+20.)*amp; }
  vec4 cr=texture(src,uvr), cg=texture(src,uvg), cb=texture(src,uvb);
  vec4 result = vec4(cr.r, cg.g, cb.b, smoothstep(0.,1.,cr.a+cg.a+cb.a));
  ${MIX}
}`,

    rgbGlitch: HEAD + `
float random(vec2 st){ return fract(sin(dot(st, vec2(948.,824.)))*30284.); }
void main(){
  ${UV}
  vec4 orig = texture(src, uv);
  vec2 uvr=uv, uvg=uv, uvb=uv;
  float tt = mod(time, 17.);
  if (fract(tt*0.73) > .8 || fract(tt*0.91) > .8) {
    float t = floor(tt*11.);
    float n = random(vec2(t, floor(uv.y*17.7)));
    if (n > .7) { uvr.x+=random(vec2(t,1.))*.1-.05; uvg.x+=random(vec2(t,2.))*.1-.05; uvb.x+=random(vec2(t,3.))*.1-.05; }
    float ny = random(vec2(t*17.) + floor(uv*19.7));
    if (ny > .7) { uvr.x+=random(vec2(t,4.))*.1-.05; uvg.x+=random(vec2(t,5.))*.1-.05; uvb.x+=random(vec2(t,6.))*.1-.05; }
  }
  vec4 cr=texture(src,uvr), cg=texture(src,uvg), cb=texture(src,uvb);
  vec4 result = vec4(cr.r, cg.g, cb.b, step(.1, cr.a+cg.a+cb.a));
  ${MIX}
}`,

    pixelate: HEAD + `
void main(){
  ${UV}
  vec4 orig = texture(src, uv);
  float b = sin(time*2.)*32. + 48.;
  vec4 result = texture(src, floor(uv*b)/b);
  ${MIX}
}`,

    sinewave: HEAD + `
vec4 swDraw(vec2 uv){
  vec2 uvr=uv, uvg=uv, uvb=uv; float amp=20./resolution.x;
  uvr.x+=sin(uv.y*7.+time*3.)*amp; uvg.x+=sin(uv.y*7.+time*3.+.4)*amp; uvb.x+=sin(uv.y*7.+time*3.+.8)*amp;
  vec4 cr=texture(src,uvr), cg=texture(src,uvg), cb=texture(src,uvb);
  return vec4(cr.r, cg.g, cb.b, cr.a+cg.a+cb.a);
}
void main(){
  ${UV}
  vec4 orig = texture(src, uv);
  vec2 dx = vec2(2,0)/resolution.x;
  vec4 result = (swDraw(uv)*2. + swDraw(uv+dx) + swDraw(uv-dx)) / 4.;
  ${MIX}
}`,

    shine: HEAD + `
void main(){
  ${UV}
  vec4 orig = texture(src, uv);
  vec2 p = uv*2. - 1.; float a = atan(p.y, p.x);
  float level = 1. + sin(a*10. + time*3.)*0.2;
  vec4 result = vec4(orig.rgb * vec3(1.,1.,.6) * level, orig.a);
  ${MIX}
}`,

    rainbow: HEAD + HSV + `
void main(){
  ${UV}
  vec4 orig = texture(src, uv);
  vec2 uv2 = uv; uv2.x *= resolution.x/resolution.y;
  float x = (uv2.x - uv2.y) - fract(time);
  float gray = length(orig.rgb);
  vec4 result = vec4(hueShiftFn(vec3(1,0,0), x)*gray, orig.a);
  ${MIX}
}`,

    hueShift: HEAD + HSV + `
void main(){
  ${UV}
  vec4 orig = texture(src, uv);
  vec4 result = vec4(hueShiftFn(orig.rgb, fract(time*0.1)), orig.a);
  ${MIX}
}`,

    duotone: HEAD + `
void main(){
  ${UV}
  vec4 orig = texture(src, uv);
  // Map luminance across a dark shadow -> light highlight ramp, stretching the
  // tonal range so the image reads as a true two-tone (not washed to one color).
  float g = dot(orig.rgb, vec3(0.299, 0.587, 0.114));
  g = smoothstep(0.1, 0.9, g);
  vec3 shadow    = vec3(0.10, 0.03, 0.30); // deep purple
  vec3 highlight = vec3(1.00, 0.80, 0.42); // warm gold
  vec4 result = vec4(mix(shadow, highlight, g), orig.a);
  ${MIX}
}`,

    filmGrain: HEAD + `
${RAND}
void main(){
  ${UV}
  vec4 orig = texture(src, uv);
  float n = rand(uv * resolution + vec2(fract(time)*143.0, fract(time*1.3)*271.0)) - 0.5;
  vec4 result = vec4(orig.rgb + n * 0.30, orig.a);
  ${MIX}
}`,

    vhs: HEAD + `
${RAND}
void main(){
  ${UV}
  float wob = sin(uv.y*120.0 + time*5.0)*0.0018 + sin(uv.y*13.0 + time)*0.0028;
  vec2 suv = uv; suv.x += wob;
  float sh = 0.004;
  vec4 orig = texture(src, uv);
  float r = texture(src, suv + vec2(sh,0.0)).r;
  float g = texture(src, suv).g;
  float b = texture(src, suv - vec2(sh,0.0)).b;
  vec3 col = vec3(r,g,b);
  col *= 0.85 + 0.15*sin(uv.y * resolution.y * 1.5);   // scanlines
  col += (rand(uv*resolution + fract(time)*100.0) - 0.5)*0.08; // tape noise
  vec4 result = vec4(col, orig.a);
  ${MIX}
}`,

    halftone: HEAD + `
void main(){
  ${UV}
  vec4 orig = texture(src, uv);
  float aspect = resolution.x / resolution.y;
  float dots = mix(20.0, 160.0, clamp(scale, 0.0, 1.0)); // low = big dots, high = fine
  vec2 grid = vec2(uv.x*aspect, uv.y) * dots;
  vec2 cell = floor(grid) + 0.5;
  vec2 sampleUv = vec2(cell.x/aspect, cell.y) / dots;
  float lum = dot(texture(src, sampleUv).rgb, vec3(0.299,0.587,0.114));
  float d = length(fract(grid) - 0.5);
  float radius = sqrt(max(0.0, 1.0 - lum)) * 0.75;
  float dotMask = 1.0 - smoothstep(radius - 0.08, radius, d);
  vec4 result = vec4(vec3(1.0 - dotMask), orig.a);
  ${MIX}
}`,

    posterize: HEAD + `
void main(){
  ${UV}
  vec4 orig = texture(src, uv);
  float levels = 5.0;
  vec4 result = vec4(floor(orig.rgb * levels + 0.5) / levels, orig.a);
  ${MIX}
}`,

    noise: HEAD + `
${RAND}
void main(){
  ${UV}
  vec4 orig = texture(src, uv);
  float n = rand(floor(uv * resolution * 0.5) + fract(time)*100.0);
  vec4 result = vec4(mix(orig.rgb, vec3(n), 0.5), orig.a);
  ${MIX}
}`,

    // Reproduces the exact math of gradeImageToCanvas() in main.js (brightness,
    // contrast, saturation via luminance mix, then a red/blue warmth push) as a
    // GPU fragment shader. Exists because gradeImageToCanvas's getImageData/
    // putImageData round-trip profiled at 86.8% of total frame time on a real
    // graded video background (Chrome Performance panel, real project) — this
    // avoids that CPU readback entirely.
    videoGrade: HEAD + `
uniform float uBrightness;
uniform float uContrast;
uniform float uSaturate;
uniform float uWarmth;
void main(){
  ${UV}
  vec4 orig = texture(src, uv);
  vec3 c = orig.rgb * 255.0;
  c *= uBrightness;
  c = (c - 128.0) * uContrast + 128.0;
  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = lum + (c - lum) * uSaturate;
  float warm = uWarmth * 0.7;
  c.r += warm;
  c.b -= warm;
  c = clamp(c, 0.0, 255.0) / 255.0;
  outColor = vec4(c, orig.a);
}`,

    ascii: HEAD + `
float character(int n, vec2 p){
  p = floor(p * vec2(4.0, -4.0) + 2.5);
  if (clamp(p.x, 0.0, 4.0) == p.x && clamp(p.y, 0.0, 4.0) == p.y) {
    int a = int(p.x) + 5 * int(p.y);
    if (((n >> a) & 1) == 1) return 1.0;
  }
  return 0.0;
}
void main(){
  ${UV}
  vec4 orig = texture(src, uv);
  vec2 pix = uv * resolution;
  vec2 cell = floor(pix / 8.0);
  vec3 col = texture(src, (cell * 8.0 + 4.0) / resolution).rgb;
  float g = dot(col, vec3(0.299,0.587,0.114));
  int n = 4096;
  if (g > 0.2) n = 65600;
  if (g > 0.3) n = 163153;
  if (g > 0.4) n = 15255086;
  if (g > 0.5) n = 13121101;
  if (g > 0.6) n = 15252014;
  if (g > 0.7) n = 13195790;
  if (g > 0.8) n = 11512810;
  vec2 pp = mod(pix, 8.0) / 8.0;
  float c = character(n, pp * 2.0 - 1.0);
  vec4 result = vec4(col * c, orig.a);
  ${MIX}
}`,
  };

  function isSupported() {
    if (supported !== null) return supported;
    try {
      const c = document.createElement('canvas');
      supported = !!c.getContext('webgl2');
    } catch (_) {
      supported = false;
    }
    return supported;
  }

  function init() {
    if (gl) return true;
    glCanvas = document.createElement('canvas');
    // preserveDrawingBuffer: true is REQUIRED — the export renders in a setTimeout
    // loop (not rAF), and without this the drawing buffer is cleared before we
    // drawImage() it back, making shaded layers read black in the exported MP4.
    gl = glCanvas.getContext('webgl2', { premultipliedAlpha: false, alpha: true, preserveDrawingBuffer: true });
    if (!gl) return false;
    quadBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    texturePool = [];
    for (let i = 0; i < TEXTURE_POOL_SIZE; i++) {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      texturePool.push(tex);
    }
    return true;
  }

  function compileShader(type, source) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, source);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      console.error('[gl-fx] shader compile failed:', gl.getShaderInfoLog(sh));
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  }

  function getProgram(name) {
    if (programs[name]) return programs[name];
    const frag = FRAGMENTS[name];
    if (!frag) return null;
    const vs = compileShader(gl.VERTEX_SHADER, VERT);
    const fs = compileShader(gl.FRAGMENT_SHADER, frag);
    if (!vs || !fs) return null;
    const program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.bindAttribLocation(program, 0, 'position');
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.error('[gl-fx] program link failed:', gl.getProgramInfoLog(program));
      return null;
    }
    const entry = {
      program,
      loc: {
        resolution: gl.getUniformLocation(program, 'resolution'),
        time: gl.getUniformLocation(program, 'time'),
        intensity: gl.getUniformLocation(program, 'intensity'),
        scale: gl.getUniformLocation(program, 'scale'),
        src: gl.getUniformLocation(program, 'src'),
        // videoGrade-only — gl.getUniformLocation returns null for shaders that
        // don't declare these, and gl.uniform1f() on a null location is a silent
        // no-op per spec, so this is harmless for every other effect.
        uBrightness: gl.getUniformLocation(program, 'uBrightness'),
        uContrast: gl.getUniformLocation(program, 'uContrast'),
        uSaturate: gl.getUniformLocation(program, 'uSaturate'),
        uWarmth: gl.getUniformLocation(program, 'uWarmth'),
      },
    };
    programs[name] = entry;
    return entry;
  }

  // Where the most recent apply() call's content actually landed within
  // glCanvas — the canvas itself is grow-only (see below) and is very often
  // larger than this call's content, so callers must read this exact source
  // rect, not assume (0,0,glCanvas.width,glCanvas.height).
  let lastX = 0, lastY = 0, lastW = 0, lastH = 0;
  function getLastRect() { return { x: lastX, y: lastY, width: lastW, height: lastH }; }

  // Apply `effectName` to `sourceCanvas`; returns the shaded WebGL canvas
  // (draw it straight onto a 2D canvas, using getLastRect() for the valid
  // content rect — see note above). Returns null on any failure so the
  // caller can fall back to the un-shaded layer.
  function apply(sourceCanvas, effectName, uniforms = {}) {
    try {
      if (!FRAGMENTS[effectName]) return null;
      if (!init()) return null;
      // sourceCanvas may be an HTMLVideoElement — texImage2D accepts video
      // elements directly (avoiding an extra 2D-canvas draw), but .width/.height
      // on a <video> reflect layout/attributes, not the actual frame size.
      const w = sourceCanvas.videoWidth || sourceCanvas.width;
      const h = sourceCanvas.videoHeight || sourceCanvas.height;
      if (!w || !h) return null;
      // Grow-only — never shrink. Resizing a canvas element forces a full GPU
      // backing-store reallocation, profiled as the dominant cost (~15ms/frame,
      // ~40x the sum of the actual shader work) when different-sized layers
      // (e.g. a full-canvas video background alongside small icon overlays)
      // are processed back-to-back in the same frame. Render into just the
      // needed sub-region via viewport+scissor instead of resizing to fit.
      if (glCanvas.width < w) glCanvas.width = w;
      if (glCanvas.height < h) glCanvas.height = h;

      const entry = getProgram(effectName);
      if (!entry) return null;

      // Viewport always starts at GL-origin (0,0) and exactly matches
      // resolution — every shader computes uv from gl_FragCoord/resolution,
      // and gl_FragCoord is in FULL FRAMEBUFFER coordinates, not
      // viewport-relative ones. Offsetting the viewport (an earlier attempt)
      // shifted gl_FragCoord out of the [0,resolution] range the shaders
      // assume, corrupting the UV math — invisible on a flat test color
      // (any uv samples the same color) but producing solid garbage on real
      // detailed content. So: render at the GL-origin, and instead tell the
      // caller where that content actually ended up once read back via 2D
      // canvas (whose (0,0) is the buffer's visual top-left — the opposite
      // corner from GL's origin) — see getLastRect().
      gl.viewport(0, 0, w, h);
      gl.scissor(0, 0, w, h);
      gl.enable(gl.SCISSOR_TEST);
      gl.useProgram(entry.program);

      const texture = texturePool[texturePoolIndex];
      texturePoolIndex = (texturePoolIndex + 1) % TEXTURE_POOL_SIZE;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sourceCanvas);
      gl.uniform1i(entry.loc.src, 0);

      gl.uniform2f(entry.loc.resolution, w, h);
      gl.uniform1f(entry.loc.time, uniforms.time || 0);
      gl.uniform1f(entry.loc.intensity, uniforms.intensity == null ? 1 : uniforms.intensity);
      gl.uniform1f(entry.loc.scale, uniforms.scale == null ? 0.5 : uniforms.scale);
      gl.uniform1f(entry.loc.uBrightness, uniforms.brightness == null ? 1 : uniforms.brightness);
      gl.uniform1f(entry.loc.uContrast, uniforms.contrast == null ? 1 : uniforms.contrast);
      gl.uniform1f(entry.loc.uSaturate, uniforms.saturate == null ? 1 : uniforms.saturate);
      gl.uniform1f(entry.loc.uWarmth, uniforms.warmth || 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.disable(gl.SCISSOR_TEST);

      // Content was rendered at GL-origin (0,0), i.e. the buffer's bottom-left.
      // 2D canvas APIs read row 0 as the visual top, which is the opposite
      // corner — so in 2D top-down coordinates this content actually starts
      // at row (glCanvas.height - h), not row 0.
      lastX = 0;
      lastY = glCanvas.height - h;
      lastW = w;
      lastH = h;

      return glCanvas;
    } catch (e) {
      console.error('[gl-fx] apply failed:', e);
      return null;
    }
  }

  const EFFECT_NAMES = Object.keys(FRAGMENTS);

  window.TrackVisGL = { apply, isSupported, getLastRect, EFFECT_NAMES };
})();
