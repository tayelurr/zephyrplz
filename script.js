const $ = selector => document.querySelector(selector);
const dialog = $('dialog');
$('#listen').onclick = () => { dialog.showModal(); playback() };
dialog.onclick = e => {
  if (e.target !== dialog) return;
  const r = dialog.getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close();
};

// The PNG handles the hue cycle. Only the white reflections need WebGL.
const mark = $('h1');
const artwork = mark.querySelector('img');
const highlights = document.createElement('canvas');
highlights.setAttribute('aria-hidden','true');
mark.append(highlights);
let cycle = 0, render;

// Walk the opaque outline with the metal always on the right. Each
// disconnected stroke and each interior cutout gets its own closed path.
function traceChrome(image) {
  const w = 1600, h = Math.round(w * image.naturalHeight / image.naturalWidth);
  const sample = document.createElement('canvas');
  sample.width = w;
  sample.height = h;
  const ctx = sample.getContext('2d');
  ctx.drawImage(image, 0, 0, w, h);
  const pixels = ctx.getImageData(0, 0, w, h).data;
  const solid = i => pixels[4*i+3] >= 128;
  const edges = new Map();
  // The PNG has transparent margins, so adjacent indexes are in bounds.
  for (let i = 0; i < w*h; i++) {
    if (!solid(i)) continue;
    if (!solid(i-w)) edges.set(i, i+1);
    if (!solid(i+1)) edges.set(i+1, i+1+w);
    if (!solid(i+w)) edges.set(i+1+w, i+w);
    if (!solid(i-1)) edges.set(i+w, i);
  }

  // Store distance to the closest edge and phase along it once. Encoding
  // phase as a unit vector lets the shader interpolate across the seam.
  const map = new Uint8Array(w*h*4);
  const radius = 15;
  const nearest = new Uint8Array(w*h).fill(255);
  for (const start of edges.keys()) {
    const path = [];
    let index = start;
    while (edges.has(index)) {
      path.push(index);
      index = edges.get(index);
      edges.delete(path[path.length-1]);
    }
    if (path.length < 60) continue;
    const turns = Math.max(1, Math.round(path.length/2150));
    const offset = (start % w)/w + .37*Math.floor(start/w)/h;
    for (let j = 0; j < path.length; j++) {
      const point = path[j];
      const phase = 2*Math.PI*(turns*j/path.length + offset);
      const cos = Math.round(127.5 + 127.5*Math.cos(phase));
      const sin = Math.round(127.5 + 127.5*Math.sin(phase));
      for (let y = -radius; y <= radius; y++) {
        for (let x = -radius; x <= radius; x++) {
          const i = point + y*w + x;
          const d = x*x+y*y;
          if (d >= nearest[i] || d > radius*radius) continue;
          nearest[i] = d;
          map[4*i] = cos;
          map[4*i+1] = sin;
          map[4*i+2] = Math.round(255*(1-Math.sqrt(d)/radius));
          map[4*i+3] = Math.round(pixels[4*i+3]*Math.min(1,.32+path.length/1200));
        }
      }
    }
  }
  return {w,h,map};
}

function setupHighlights() {
  const gl = highlights.getContext('webgl', {antialias:false, depth:false});
  if (!gl) return;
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
      uv = .5 + position * vec2(.5, -.5);
      gl_Position = vec4(position, 0., 1.);
    }`);
  attach(gl.FRAGMENT_SHADER, `
    precision highp float;
    varying vec2 uv;
    uniform sampler2D rims;
    uniform vec2 light;
    void main(){
      vec4 rim = texture2D(rims, uv);
      float glint = 0.;
      if (rim.b > 0.) {
        vec2 delta = rim.rg*2.-1. - light;
        float along = dot(delta,delta);
        float inset = 1.-rim.b;
        float pin = exp(-along*70. - inset*4.*inset);
        float reflection = exp(-along*9. - inset*2.8*inset);
        glint = rim.a*(1.15*pin + .82*reflection)*smoothstep(0.,.28,rim.b);
      }
      gl_FragColor = vec4(min(glint,1.));
    }`);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
  const pos = gl.getAttribLocation(program,'position');
  gl.enableVertexAttribArray(pos);
  gl.vertexAttribPointer(pos,2,gl.FLOAT,false,0,0);
  const glare = gl.getUniformLocation(program,'light');
  const {w,h,map} = traceChrome(artwork);

  gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,map);
  gl.uniform1i(gl.getUniformLocation(program,'rims'),0);
  render = () => {
    const angle = 2*Math.PI*cycle/7000;
    gl.uniform2f(glare, Math.cos(angle), Math.sin(angle));
    gl.drawArrays(gl.TRIANGLES,0,3);
  };
  sizeHighlights();
}
function sizeHighlights() {
  if (!render) return;
  const scale = Math.min(devicePixelRatio, 1.5);
  highlights.width = Math.round(highlights.clientWidth*scale);
  highlights.height = Math.round(highlights.clientHeight*scale);
  highlights.getContext('webgl').viewport(0,0,highlights.width,highlights.height);
  render();
}
highlights.onwebglcontextlost = e => {
  e.preventDefault();
  render = null;
};
highlights.onwebglcontextrestored = setupHighlights;
artwork.decode().then(setupHighlights).catch(() => console.warn('Using original PNG'));

// Original perspective, pale cyan squares and charcoal background.
// The initial canvas was 300px wide when its focal length was calculated.
const canvas = $('#stars');
const ctx = canvas.getContext('2d');
const motion = $('#motion');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const focal = 600;
let paused = reduced.matches, frame, previous, width, height, stars;

function resize() {
  sizeHighlights();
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
    // Complete one continuous circuit every seven seconds.
    cycle = (cycle + dt) % 7000;
    render?.();
    previous = now;
  }
  frame = requestAnimationFrame(tick);
}
function playback() {
  cancelAnimationFrame(frame);
  const running = !paused && !document.hidden && !dialog.open;
  mark.classList.toggle('running', running);
  motion.classList.toggle('paused', paused);
  motion.setAttribute('aria-label', paused ? 'Play animation' : 'Pause animation');
  if (running) {
    previous = performance.now();
    frame = requestAnimationFrame(tick);
  }
}
motion.onclick = () => { paused = !paused; playback() };
reduced.onchange = () => { paused = reduced.matches; playback(); };
dialog.addEventListener('close', playback);
document.addEventListener('visibilitychange', playback);
window.addEventListener('resize', resize);
resize();
playback();
