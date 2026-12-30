const $ = selector => document.querySelector(selector);
const dialog = $('dialog');
$('#listen').onclick = () => dialog.showModal();
dialog.onclick = e => {
  if (e.target !== dialog) return;
  const r = dialog.getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close();
};

const sky = $('#sky').getContext('2d');
const stars = $('#stars').getContext('2d');
const logo = $('#metal');
const image = $('img');
const motion = $('#motion');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let paused = reduced.matches, time = 0, previous = 0, frame;
let w, h, horizon, points, renderMetal;
const pointer = {x:.5, y:.5, target:0, force:0};

// Paint the distant light and water once per viewport change.
function paintSky() {
  const gradient = sky.createLinearGradient(0,0,0,h);
  const colors = [[0,'#020208'],[.32,'#08071b'],[.54,'#121033'],[.64,'#302161'],
    [.695,'#8154a4'],[.72,'#ef98ca'],[.724,'#4e3577'],[.76,'#1b153a'],[.86,'#080618'],[1,'#030309']];
  for (const [stop,color] of colors) gradient.addColorStop(stop,color);
  sky.fillStyle = gradient;
  sky.fillRect(0,0,w,h);
  function glow(x,y,rx,ry,color) {
    sky.save();
    sky.translate(x,y);
    sky.scale(rx,ry);
    const g = sky.createRadialGradient(0,0,0,0,0,1);
    g.addColorStop(0,color); g.addColorStop(1,'transparent');
    sky.fillStyle = g;
    sky.fillRect(-1,-1,2,2);
    sky.restore();
  }
  glow(.32*w,horizon,w*.49,h*.19,'#ff739dcc');
  glow(.78*w,horizon,w*.41,h*.31,'#507bffcd');
  glow(.47*w,horizon,w*.37,h*.048,'#ffe6da');
  glow(.47*w,horizon,w*.55,h*.004,'#fff4e0');
  let seed = 726;
  function rand(){ seed = seed*16807%2147483647; return seed/2147483647 }
  for(let i=0;i<w*17;i++){
    const d = rand()**2;
    const x = rand(), y = horizon+1+h*d*.2;
    const width = (.001+rand()**3*.047)*(d+.25)*w;
    const shine = Math.exp(-((x-.47)**2)*22);
    sky.fillStyle = rand()<.36 ? '#ffc5ee' : '#050314';
    sky.globalAlpha = rand()*(1-d)**3*(.09+shine*.52);
    sky.fillRect(x*w,y,width,.35+d*1.9);
  }
  sky.globalAlpha=1;
  const shade = sky.createLinearGradient(0,0,w,0);
  for(const [at,a] of [[0,.81],[.25,.15],[.5,0],[.75,.15],[1,.81]]) shade.addColorStop(at,'rgba(1,1,10,'+a+')');
  sky.fillStyle=shade;
  sky.fillRect(0,0,w,h);
  points = Array.from({length:Math.floor(w*h/880)},()=>[rand(),rand(),rand(),rand()]);
}

function drawStars(){
  stars.clearRect(0,0,w,h);
  for (const [u,v,z,p] of points){
    const depth = (z + time*.012)%1;
    const scale = .55+depth*.88;
    const x = (u-.5)*scale*w+w*.5, y = (v-.5)*scale*h+h*.47;
    if(y>horizon || y<0 || x<0 || x>w) continue;
    const r = (.35+depth**3*1.2)*(.5+p);
    stars.globalAlpha = Math.min(1,depth*6,(1-depth)*9,(horizon-y)/(.09*h))*(.62+.32*Math.sin(time*1.4+p*67));
    stars.fillStyle = p<.3?'#b3caff':'#fff4ff';
    stars.fillRect(x,y,r,r);
    if(p>.98 && depth>.45){
      stars.save();
      stars.translate(x,y);
      stars.shadowColor='#c3aeff';stars.shadowBlur=7;
      stars.beginPath();
      stars.moveTo(0,-6*r);
      for(let i=0;i<4;i++){
        stars.quadraticCurveTo(0,0,6*r,0);
        stars.rotate(Math.PI/2);
      }
      stars.fill();
      stars.restore();
    }
  }
}

// Retain the original chrome contours. Refract the texture locally under
// the pointer, then tone the reflections using brightness and position.
function setupMetal(){
  const gl = logo.getContext('webgl',{alpha:true,premultipliedAlpha:false});
  if (!gl) return;
  function shader(type,source){
    const s=gl.createShader(type);
    gl.shaderSource(s,source);gl.compileShader(s);
    if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
    return s;
  }
  const program=gl.createProgram();
  gl.attachShader(program,shader(gl.VERTEX_SHADER,`
    attribute vec2 a;
    varying vec2 uv;
    void main(){uv=vec2(a.x,-a.y)*.5+.5;gl_Position=vec4(a,0.,1.);}
  `));
  gl.attachShader(program,shader(gl.FRAGMENT_SHADER,`
    precision highp float;
    varying vec2 uv;
    uniform sampler2D art;
    uniform vec3 lens;
    uniform float t;
    void main(){
      vec2 d=(uv-lens.xy)*vec2(3.719,1.);
      float f=exp(-dot(d,d)*9.)*lens.z;
      // Keep the outer silhouette inside the canvas near each edge.
      vec2 edge=min(uv,1.-uv);
      f*=smoothstep(0.,.06,edge.x)*smoothstep(0.,.13,edge.y);
      vec2 q=uv-(uv-lens.xy)*f*.43;
      vec4 s=texture2D(art,q);
      float value=dot(s.rgb,vec3(.32,.43,.25));
      float phase=q.x*8.+q.y*2.8+sin(q.y*15.+q.x*6.)*.65-t*.48;
      vec3 pearl=.77+.27*cos(phase+vec3(0.,2.,4.3));
      vec3 c=mix(vec3(.055,.026,.14),pearl,smoothstep(.05,.68,value));
      c=mix(c,vec3(1.,.98,1.),smoothstep(.59,.94,value));
      c=mix(c,s.rgb,.18);
      float beam=pow(max(0.,cos(q.x*7.+q.y*.47-t*.58)),24.);
      c+=(beam*.45+f*.52)*(.16+value)*vec3(.84,.9,1.);
      gl_FragColor=vec4(c,s.a);
    }
  `));
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
  const a=gl.getAttribLocation(program,'a');
  gl.enableVertexAttribArray(a);gl.vertexAttribPointer(a,2,gl.FLOAT,false,0,0);
  gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
  const source=document.createElement('canvas');
  source.width=2048;source.height=512;
  source.getContext('2d').drawImage(image,0,0,2048,512);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,source);
  gl.generateMipmap(gl.TEXTURE_2D);
  const t=gl.getUniformLocation(program,'t'), lens=gl.getUniformLocation(program,'lens');
  renderMetal=()=>{
    gl.viewport(0,0,logo.width,logo.height);
    gl.uniform1f(t,time);
    gl.uniform3f(lens,pointer.x,pointer.y,pointer.force);
    gl.drawArrays(gl.TRIANGLES,0,3);
  };
  renderMetal();
  image.style.opacity=0;
}
logo.onwebglcontextlost=e=>{e.preventDefault();image.style.opacity=1;renderMetal=null};
logo.onwebglcontextrestored=setupMetal;
image.decode().then(setupMetal).catch(error=>console.warn('Using static logo',error));

function resize(){
  w=innerWidth;h=innerHeight;horizon=h*.72;
  const ratio=Math.min(devicePixelRatio,2);
  for(const ctx of [sky,stars]){
    ctx.canvas.width=w*ratio;ctx.canvas.height=h*ratio;
    ctx.scale(ratio,ratio);
  }
  logo.width=logo.clientWidth*ratio;logo.height=logo.clientHeight*ratio;
  paintSky();drawStars();renderMetal?.();
}
logo.onpointermove=logo.onpointerdown=e=>{
  const b=logo.getBoundingClientRect();
  pointer.x=(e.clientX-b.left)/b.width;
  pointer.y=(e.clientY-b.top)/b.height;
  pointer.target=e.buttons?1.4:1;
};
logo.onpointerleave=logo.onpointercancel=()=>pointer.target=0;
logo.onpointerup=e=>pointer.target=e.pointerType==='mouse'?1:0;

function tick(now){
  const dt=Math.min(.06,(now-previous)/1000);
  if(dt>=.016){
    previous=now;time+=dt;
    pointer.force+=(pointer.target-pointer.force)*(1-Math.exp(-dt*13));
    drawStars();renderMetal?.();
  }
  frame=requestAnimationFrame(tick);
}
function playback(){
  cancelAnimationFrame(frame);
  motion.classList.toggle('paused',paused);
  motion.setAttribute('aria-label',paused?'Play animation':'Pause animation');
  if (paused) {pointer.force=0;renderMetal?.()}
  else if(!document.hidden) frame=requestAnimationFrame(tick);
}
motion.onclick=()=>{paused=!paused;playback()};
reduced.onchange=()=>{paused=reduced.matches;playback()};
document.addEventListener('visibilitychange',playback);
window.addEventListener('resize',resize);
resize();playback();
