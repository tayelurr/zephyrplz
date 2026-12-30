const $ = selector => document.querySelector(selector);
const dialog = $('dialog');
$('#listen').onclick = () => dialog.showModal();
dialog.onclick = e => {
  if (e.target !== dialog) return;
  const r = dialog.getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close();
};

const stars = $('#stars').getContext('2d');
const logo = $('#metal');
const image = $('img');
const motion = $('#motion');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let paused = reduced.matches, time = 0, previous = 0, frame;
let w, h, travel = 0, points, renderMetal;
const pointer = {x:.5, y:.5, aimX:.5, aimY:.5, target:0, force:0};

// Project stars out from a single vanishing point. Each ray recycles
// beyond the frame and fades in at depth, without a visible spawn ring.
function seedStars(){
  const count = Math.min(2600, Math.max(480, Math.round(w*h/780)));
  points = Array.from({length:count},()=>{
    const angle = Math.random()*Math.PI*2;
    const x = Math.cos(angle), y = Math.sin(angle);
    const edge = Math.min(w/Math.abs(x),h/Math.abs(y))*.54;
    return {x:x*edge,y:y*edge,phase:Math.random(),speed:.65+Math.random()*.65,
      size:Math.random()**3, tint:Math.random()};
  });
}
function drawStars(){
  stars.clearRect(0,0,w,h);
  stars.lineCap='round';
  const boost=pointer.force;
  for(const star of points){
    const z=(star.phase+travel*star.speed)%1;
    const radius=.12*z+.88*z**3;
    const dx=star.x*radius, dy=star.y*radius;
    const x=w/2+dx, y=h/2+dy;
    const trail=(.003+.052*boost*boost)*z*z*star.speed;
    stars.globalAlpha=Math.min(1,z*5)*(.26+.67*star.size)*(.75+.25*z);
    stars.strokeStyle=star.tint<.14?'#b2caff':star.tint>.94?'#e5ccff':'#effaff';
    stars.lineWidth=.55+z*(.55+star.size*1.25);
    stars.beginPath();
    stars.moveTo(x-dx*trail,y-dy*trail);
    stars.lineTo(x+.02,y);
    stars.stroke();
    if(star.size>.94 && z>.55){
      const r=stars.lineWidth*2;
      stars.globalAlpha*=.44;
      stars.lineWidth=.65;
      stars.beginPath();
      stars.moveTo(x-r,y);stars.lineTo(x+r,y);
      stars.moveTo(x,y-r*1.5);stars.lineTo(x,y+r*1.5);
      stars.stroke();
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
    void main(){uv=vec2(a.x,-a.y)*vec2(.56,.80)+.5;gl_Position=vec4(a,0.,1.);}
  `));
  gl.attachShader(program,shader(gl.FRAGMENT_SHADER,`
    precision highp float;
    varying vec2 uv;
    uniform sampler2D art;
    uniform vec3 lens;
    uniform float t;
    void main(){
      vec2 aspect=vec2(3.719,1.);
      vec2 d=(uv-lens.xy)*aspect;
      float r=length(d);
      float f=exp(-r*r*5.5)*lens.z;
      // A convex lens with a traveling twist along its rim.
      float wave=sin(19.*r-4.2*t);
      float angle=f*(.65+.34*wave);
      mat2 twist=mat2(cos(angle),sin(angle),-sin(angle),cos(angle));
      float squeeze=1.-.82*min(f,1.)+.085*f*wave;
      vec2 q=lens.xy+(twist*d)*squeeze/aspect;
      vec4 s=texture2D(art,q);
      // Separate the reflections at the edges of the moving glass.
      if(f>.005){
        vec2 split=f*vec2(.0035,.003)*sin(11.*r-t*3.);
        vec4 a=texture2D(art,q+split), b=texture2D(art,q-split);
        s.rgb=mix(s.rgb,vec3(a.r,s.g,b.b),.72);
        s.a=max(s.a,.65*max(a.a,b.a));
      }
      float value=dot(s.rgb,vec3(.32,.43,.25));
      float phase=q.x*8.+q.y*2.8+sin(q.y*15.+q.x*6.)*.65-t*.48;
      vec3 pearl=.77+.27*cos(phase+vec3(0.,2.,4.3));
      vec3 c=mix(vec3(.055,.026,.14),pearl,smoothstep(.05,.68,value));
      c=mix(c,vec3(1.,.98,1.),smoothstep(.59,.94,value));
      c=mix(c,s.rgb,.18);
      float beam=pow(max(0.,cos(q.x*7.+q.y*.47-t*.58)),24.);
      c+=(beam*.45+f*.22)*(.16+value)*vec3(.84,.9,1.);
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
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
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
  w=innerWidth;h=innerHeight;
  const ratio=Math.min(devicePixelRatio,2);
  {
    const ctx=stars;
    ctx.canvas.width=w*ratio;ctx.canvas.height=h*ratio;
    ctx.scale(ratio,ratio);
  }
  logo.width=logo.clientWidth*ratio;logo.height=logo.clientHeight*ratio;
  seedStars();drawStars();renderMetal?.();
}
const hit=$('h1');
hit.onpointermove=hit.onpointerdown=e=>{
  const b=hit.getBoundingClientRect();
  pointer.aimX=(e.clientX-b.left)/b.width;
  pointer.aimY=(e.clientY-b.top)/b.height;
  if(pointer.force<.02){pointer.x=pointer.aimX;pointer.y=pointer.aimY}
  pointer.target=e.buttons?1.22:1;
};
hit.onpointerleave=hit.onpointercancel=()=>pointer.target=0;
hit.onpointerup=e=>pointer.target=e.pointerType==='mouse'?1:0;

function tick(now){
  const dt=Math.min(.06,(now-previous)/1000);
  if(dt>=.016){
    previous=now;time+=dt;
    pointer.x+=(pointer.aimX-pointer.x)*(1-Math.exp(-dt*22));
    pointer.y+=(pointer.aimY-pointer.y)*(1-Math.exp(-dt*22));
    pointer.force+=(pointer.target-pointer.force)*(1-Math.exp(-dt*13));
    travel+=dt*(.065+.135*pointer.force);
    drawStars();renderMetal?.();
  }
  frame=requestAnimationFrame(tick);
}
function playback(){
  cancelAnimationFrame(frame);
  motion.classList.toggle('paused',paused);
  motion.setAttribute('aria-label',paused?'Play animation':'Pause animation');
  if (paused) {pointer.force=0;drawStars();renderMetal?.()}
  else if(!document.hidden) frame=requestAnimationFrame(tick);
}
motion.onclick=()=>{paused=!paused;playback()};
reduced.onchange=()=>{paused=reduced.matches;playback()};
document.addEventListener('visibilitychange',playback);
window.addEventListener('resize',resize);
resize();playback();
