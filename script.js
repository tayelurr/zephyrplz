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

// The distant sky and cockpit are still plates. Between them the camera
// crosses a repeating 3D noise volume, one full tile every 80 seconds.
const motion = $('#motion');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const air = $('#air');
let paused = reduced.matches, frame, previous, flight = 0, cloudFrame = -1;
let paintClouds;
function setupClouds() {
  const gl = air.getContext('webgl2',{antialias:false,depth:false});
  if (!gl) return;
  const program = gl.createProgram();
  function attach(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program,shader);
    gl.deleteShader(shader);
  }
  attach(gl.VERTEX_SHADER,`#version 300 es
    out vec2 uv;
    void main() {
      uv = vec2(gl_VertexID == 1 ? 2. : 0., gl_VertexID == 2 ? 2. : 0.);
      gl_Position = vec4(uv * 2. - 1.,0.,1.);
    }`);
  attach(gl.FRAGMENT_SHADER,`#version 300 es
    precision highp float;
    uniform highp sampler3D field;
    uniform float travel;
    uniform float aspect;
    in vec2 uv;
    out vec4 color;
    float noise3(vec3 p) { return texture(field,p/64.).r; }
    float density(vec3 p) {
      float height = p.y + .72 - .88*smoothstep(.65,3.7,abs(p.x));
      p *= 2.;
      float base = noise3(p)*.54 + noise3(p*2.)*.28 + noise3(p*4.)*.18;
      return (base-.53)*2.35-height;
    }
    void main() {
      vec3 ray = vec3((uv.x-.5)*aspect, uv.y-.38, 1.);
      vec3 hash = fract(gl_FragCoord.xyx * .1031);
      hash += dot(hash, hash.yzx + 33.33);
      float jitter = fract((hash.x + hash.y) * hash.z);
      vec4 fog = vec4(0.);
      for(int i=0;i<36;i++) {
        float t = (float(i)+jitter)/36.;
        float z = .28+10.*t*t;
        vec3 p = ray*z;
        p.z += travel;
        float d = density(p);
        if (d < -.16) continue;
        d += .22*(noise3(p*16.)-.5) + .13*(noise3(p*32.)-.5) + .07*(noise3(p*64.)-.5);
        float opacity = smoothstep(-.06,.24,d)*(.15+.56*t);
        opacity *= (1.-smoothstep(5.,10.,z))*smoothstep(.28,1.9,z);
        float light = clamp(.27+(d-density(p+vec3(.1,.095,.06)))*1.4,0.,1.);
        vec3 shade = mix(vec3(.115,.16,.31),vec3(.55,.51,.66),light);
        shade += vec3(.38,.17,.075)*pow(light,4.)*(.36+uv.x);
        shade = mix(shade,vec3(.72,.56,.68),.23*t);
        fog += (1.-fog.a)*opacity*vec4(shade,1.);
        if(fog.a>.985) break;
      }
      color = fog;
    }`);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const noise = new Uint8Array(64**3);
  let seed = 79;
  for(let i=0;i<noise.length;i++) {
    seed = seed*16807%2147483647;
    noise[i] = seed & 255;
  }
  gl.bindTexture(gl.TEXTURE_3D,gl.createTexture());
  gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  gl.texImage3D(gl.TEXTURE_3D,0,gl.R8,64,64,64,0,gl.RED,gl.UNSIGNED_BYTE,noise);
  const travel = gl.getUniformLocation(program,'travel');
  const aspect = gl.getUniformLocation(program,'aspect');
  paintClouds = () => {
    gl.viewport(0,0,air.width,air.height);
    gl.uniform1f(aspect, Math.min(2.2,Math.max(.9,air.width/air.height)));
    gl.uniform1f(travel,flight*.0008);
    gl.drawArrays(gl.TRIANGLES,0,3);
  };
}
function initFlight(){
  try { setupClouds() } catch(error) { console.warn('Using still sky',error) }
}
air.onwebglcontextlost = e => { e.preventDefault(); paintClouds = null };
air.onwebglcontextrestored = () => { initFlight(); resize() };
function resize(){
  sizeHighlights();
  const scale = Math.min(1,Math.sqrt(360000/(innerWidth*innerHeight)));
  air.width = Math.round(innerWidth*scale);
  air.height = Math.round(innerHeight*scale);
  paintClouds?.();
}
initFlight();
function tick(now) {
  const elapsed = now - previous;
  if (elapsed >= 1000 / 60 - .5) {
    const dt = Math.min(elapsed, 50);
    flight = (flight + dt) % 80000;
    if (now-cloudFrame >= 32) {
      paintClouds?.();
      cloudFrame = now;
    }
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
  document.body.classList.toggle('running', running);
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
