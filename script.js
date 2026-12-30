const $ = selector => document.querySelector(selector);
const dialog = $('dialog');
$('#listen').onclick = () => { dialog.showModal(); releaseLens(); playback() };
dialog.onclick = e => {
  if (e.target !== dialog) return;
  const r = dialog.getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close();
};

// A stationary pointer produces a stationary convex lens. Sample the
// original pixels directly, with one radial falloff and no time or rotation.
const mark = $('h1');
const artwork = mark.querySelector('img');
const lens = document.createElement('canvas');
lens.setAttribute('aria-hidden','true');
lens.className = 'lens';
mark.append(lens);
let sweep = -1, cycle = 0;
let render, focusX = .5, focusY = .5, aimX = .5, aimY = .5, strength = 0, target = 0, pending, last;

function setupLens() {
  const gl = lens.getContext('webgl', {antialias:false, depth:false});
  if (!gl || gl.getParameter(gl.MAX_TEXTURE_SIZE) < artwork.naturalWidth) return;
  const program = gl.createProgram();
  function attach(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  attach(gl.VERTEX_SHADER, `
    attribute vec2 position;
    varying vec2 uv;
    void main(){
      uv = .5 + position * vec2(.56, -.8);
      gl_Position = vec4(position, 0., 1.);
    }`);
  attach(gl.FRAGMENT_SHADER, `
    precision highp float;
    varying vec2 uv;
    uniform sampler2D logo;
    uniform vec3 focus;
    uniform float sweep;
    void main(){
      vec2 offset = uv - focus.xy;
      vec2 d = offset * vec2(4500./1210., 1.);
      float bulge = focus.z * exp(-5.5 * dot(d,d));
      vec2 q = uv - offset * bulge;
      vec4 metal = texture2D(logo, q);
      // A narrow light catches the chrome ridges. Keep the original
      // alpha and premultiplied color so no light spills into space.
      if (sweep >= 0. && metal.a > 0.) {
        float luma = dot(metal.rgb, vec3(.30,.55,.15)) / metal.a;
        float x = uv.x + .115*(uv.y-.5) + .017*(luma-.5);
        float d = x - mix(-.13, 1.13, sweep);
        float core = exp(-d*d*5500.);
        float shoulder = exp(-d*d*330.);
        float glint = (.81*core + .36*shoulder) * (.54+.46*smoothstep(.0,.48,luma));
        metal.rgb = mix(metal.rgb, vec3(metal.a), min(glint,1.));
      }
      gl_FragColor = metal;
    }`);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
  const pos = gl.getAttribLocation(program,'position');
  gl.enableVertexAttribArray(pos);
  gl.vertexAttribPointer(pos,2,gl.FLOAT,false,0,0);
  gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,artwork);
  if (gl.getError() !== gl.NO_ERROR) return;
  const focus = gl.getUniformLocation(program,'focus');
  const glare = gl.getUniformLocation(program,'sweep');
  render = () => {
    const scale = Math.min(devicePixelRatio,2);
    const width = Math.round(lens.clientWidth*scale), height = Math.round(lens.clientHeight*scale);
    if (lens.width !== width || lens.height !== height) {
      lens.width = width; lens.height = height;
      gl.viewport(0,0,width,height);
    }
    gl.uniform3f(focus,focusX,focusY,strength);
    gl.uniform1f(glare,sweep);
    gl.drawArrays(gl.TRIANGLES,0,3);
  };
  if (target) scheduleLens();
}
function scheduleLens() {
  if (!pending && render) pending = requestAnimationFrame(drawLens);
}
function drawLens(now) {
  pending = 0;
  const step = 1 - Math.exp(-Math.min(40, now - last || 16) / 62);
  last = now;
  strength += (target - strength) * step;
  focusX += (aimX - focusX) * step;
  focusY += (aimY - focusY) * step;
  if (!target && strength < .002) strength = 0;
  if (!render || (!strength && !target && sweep < 0)) {
    strength = 0;
    mark.classList.remove('magnified');
    return;
  }
  render();
  mark.classList.add('magnified');
  if (Math.abs(strength-target) + Math.abs(aimX-focusX) + Math.abs(aimY-focusY) > .0002) scheduleLens();
}
lens.onwebglcontextlost = e => {
  e.preventDefault();
  render = null;
  mark.classList.remove('magnified');
};
lens.onwebglcontextrestored = setupLens;
function moveLens(e) {
  const bounds = mark.getBoundingClientRect();
  aimX = (e.clientX - bounds.left) / bounds.width;
  aimY = (e.clientY - bounds.top) / bounds.height;
  if (!strength) { focusX = aimX; focusY = aimY }
  if (reduced.matches) return;
  target = e.buttons ? .88 : .78;
  scheduleLens();
}
function releaseLens() {
  target = 0;
  if (strength) scheduleLens();
}
mark.onpointerenter = mark.onpointermove = mark.onpointerdown = moveLens;
mark.onpointerleave = mark.onpointercancel = releaseLens;
mark.onpointerup = e => e.pointerType === 'mouse' ? moveLens(e) : releaseLens();
window.addEventListener('blur', releaseLens);
window.addEventListener('resize', releaseLens);
artwork.decode().then(() => { setupLens() }).catch(() => console.warn('Using original PNG'));

// Original perspective, pale cyan squares and charcoal background.
// The initial canvas was 300px wide when its focal length was calculated.
const canvas = $('#stars');
const ctx = canvas.getContext('2d');
const motion = $('#motion');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const focal = 600;
let paused = reduced.matches, frame, previous, width, height, stars;

function resize() {
  width = innerWidth;
  height = innerHeight;
  const ratio = Math.min(devicePixelRatio, 1.5);
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.fillStyle = '#d1ffff';
  // On narrow screens a smaller fraction of projected stars land in view.
  const count = Math.min(1900, Math.max(900, Math.round(height * 3)));
  stars = Array.from({length:count}, () => ({
    x: (Math.random() - .5) * width,
    y: (Math.random() - .5) * height,
    z: Math.random() * width,
    opacity: .06 + Math.random() * .91
  }));
  draw(0);
}

function draw(distance) {
  ctx.clearRect(0, 0, width, height);
  for (const star of stars) {
    star.z -= distance;
    if (star.z <= 0) star.z += width;
    const size = focal / star.z;
    const x = width / 2 + star.x * size;
    const y = height / 2 + star.y * size;
    if (x >= width || y >= height || x + size <= 0 || y + size <= 0) continue;
    ctx.globalAlpha = star.opacity;
    ctx.fillRect(x, y, size, size);
  }
}

function tick(now) {
  const elapsed = now - previous;
  if (elapsed >= 1000 / 60 - .5) {
    const dt = Math.min(elapsed, 50);
    draw(dt * .06);
    // Sweep once every seven seconds, resting on the PNG between passes.
    cycle = (cycle + dt) % 7000;
    const next = cycle < 2600 ? cycle / 2600 : -1;
    if (next !== sweep) {
      sweep = next;
      scheduleLens();
    }
    previous = now;
  }
  frame = requestAnimationFrame(tick);
}
function playback() {
  cancelAnimationFrame(frame);
  if (sweep >= 0) { sweep = -1; scheduleLens() }
  motion.classList.toggle('paused', paused);
  motion.setAttribute('aria-label', paused ? 'Play animation' : 'Pause animation');
  if (!paused && !document.hidden && !dialog.open) {
    previous = performance.now();
    frame = requestAnimationFrame(tick);
  }
}
motion.onclick = () => { paused = !paused; playback() };
reduced.onchange = () => { paused = reduced.matches; releaseLens(); playback(); };
dialog.addEventListener('close', playback);
document.addEventListener('visibilitychange', playback);
window.addEventListener('resize', resize);
resize();
playback();
