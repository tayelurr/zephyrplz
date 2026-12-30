const $ = selector => document.querySelector(selector);
const dialog = $('dialog');
$('#listen').onclick = () => { dialog.showModal(); dim(); playback() };
dialog.onclick = e => {
  if (e.target !== dialog) return;
  const r = dialog.getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close();
};

// A stationary pointer produces a stationary convex lens. Sample the
// original pixels directly, with one radial falloff and no time or rotation.
const mark = $('h1');
const artwork = mark.querySelector('img');
const halo = document.createElement('canvas');
halo.setAttribute('aria-hidden','true');
halo.width = 800;
halo.height = 307;
const glow = halo.getContext('2d');
function restGlow() {
  glow.clearRect(0,0,800,307);
  glow.drawImage(artwork,800*.06/1.12,307*.30/1.60,800/1.12,307/1.60);
}
halo.className = 'halo';
mark.prepend(halo);
const lens = document.createElement('canvas');
lens.setAttribute('aria-hidden','true');
lens.className = 'lens';
mark.append(lens);
let render, focusX, focusY, aimX, aimY, strength = 0, target = 0, pending, last;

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
    void main(){
      vec2 offset = uv - focus.xy;
      vec2 d = offset * vec2(4500./1210., 1.);
      float bulge = focus.z * exp(-5.5 * dot(d,d));
      gl_FragColor = texture2D(logo, uv - offset * bulge);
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
  render = () => {
    const scale = Math.min(devicePixelRatio,2);
    const width = Math.round(lens.clientWidth*scale), height = Math.round(lens.clientHeight*scale);
    if (lens.width !== width || lens.height !== height) {
      lens.width = width; lens.height = height;
      gl.viewport(0,0,width,height);
    }
    gl.uniform3f(focus,focusX,focusY,strength);
    gl.drawArrays(gl.TRIANGLES,0,3);
    // The halo uses the same curved silhouette, at lower resolution.
    glow.clearRect(0,0,800,307);
    glow.drawImage(lens,0,0,800,307);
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
  if (!render || strength < .002 && !target) {
    strength = 0;
    restGlow();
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
  restGlow();
  mark.classList.remove('magnified');
};
lens.onwebglcontextrestored = setupLens;
function light(e) {
  const bounds = mark.getBoundingClientRect();
  aimX = (e.clientX - bounds.left) / bounds.width;
  aimY = (e.clientY - bounds.top) / bounds.height;
  if (!strength) { focusX = aimX; focusY = aimY }
  halo.style.setProperty('--x', (aimX + .06) / 1.12 * 100 + '%');
  halo.style.setProperty('--y', (aimY + .30) / 1.60 * 100 + '%');
  mark.classList.add('lit');
  if (reduced.matches) return;
  target = e.buttons ? .88 : .78;
  scheduleLens();
}
function dim() {
  mark.classList.remove('lit');
  target = 0;
  if (strength) scheduleLens();
}
mark.onpointerenter = mark.onpointermove = mark.onpointerdown = light;
mark.onpointerleave = mark.onpointercancel = dim;
mark.onpointerup = e => e.pointerType === 'mouse' ? light(e) : dim();
window.addEventListener('blur', dim);
window.addEventListener('resize', dim);
artwork.decode().then(() => { restGlow(); if (!reduced.matches) setupLens() }).catch(() => console.warn('Using glow only'));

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
    draw(Math.min(elapsed, 50) * .06);
    previous = now;
  }
  frame = requestAnimationFrame(tick);
}
function playback() {
  cancelAnimationFrame(frame);
  motion.classList.toggle('paused', paused);
  motion.setAttribute('aria-label', paused ? 'Play animation' : 'Pause animation');
  if (!paused && !document.hidden && !dialog.open) {
    previous = performance.now();
    frame = requestAnimationFrame(tick);
  }
}
motion.onclick = () => { paused = !paused; playback() };
reduced.onchange = () => { paused = reduced.matches; dim(); playback(); if (!paused && !render && artwork.naturalWidth) setupLens() };
dialog.addEventListener('close', playback);
document.addEventListener('visibilitychange', playback);
window.addEventListener('resize', resize);
resize();
playback();
