const $ = selector => document.querySelector(selector);
const dialog = $('dialog');
$('#listen').onclick = () => { dialog.showModal(); dim(); playback() };
dialog.onclick = e => {
  if (e.target !== dialog) return;
  const r = dialog.getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close();
};

// The unmodified PNG sits above a soft, pointer-lit copy of its silhouette.
const mark = $('h1');
const halo = mark.querySelector('img').cloneNode();
halo.alt = '';
halo.className = 'halo';
mark.prepend(halo);
function light(e) {
  const bounds = mark.getBoundingClientRect();
  halo.style.setProperty('--x', (e.clientX - bounds.left) / bounds.width * 100 + '%');
  halo.style.setProperty('--y', (e.clientY - bounds.top) / bounds.height * 100 + '%');
  mark.classList.add('lit');
}
function dim() { mark.classList.remove('lit') }
mark.onpointerenter = mark.onpointermove = mark.onpointerdown = light;
mark.onpointerleave = mark.onpointercancel = dim;
mark.onpointerup = e => { if (e.pointerType !== 'mouse') dim() };
window.addEventListener('blur', dim);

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
reduced.onchange = () => { paused = reduced.matches; playback() };
dialog.addEventListener('close', playback);
document.addEventListener('visibilitychange', playback);
window.addEventListener('resize', resize);
resize();
playback();
