const $ = selector => document.querySelector(selector);
const dialog = $('dialog');
$('#listen').onclick = () => { dialog.showModal(); playback() };
dialog.onclick = e => {
  if (e.target !== dialog) return;
  const r = dialog.getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close();
};

// Zephyr / black liquid
const ink = $('#ink');
const artwork = $('h1 img');
const motion = $('#motion');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let paused = reduced.matches, frame, last, time = 0, paint;
const pen = { x:.5, y:.5, oldX:.5, oldY:.5, down:false, active:false, pressed:false };

function track(e) {
  pen.x=e.clientX/innerWidth;
  pen.y=1-e.clientY/innerHeight;
  if(!pen.active) { pen.oldX=pen.x; pen.oldY=pen.y }
  pen.active=true;
}
ink.onpointermove=track;
ink.onpointerdown=e=>{pen.active=false;track(e);pen.down=pen.pressed=true;ink.setPointerCapture(e.pointerId)};
ink.onpointerup=e=>{track(e);pen.down=false};
ink.onpointercancel=ink.onpointerleave=()=>{pen.down=false;pen.active=false};
window.addEventListener('blur',()=>{pen.active=pen.down=false});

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

function init(){
  const gl=ink.getContext('webgl2',{alpha:false,antialias:false,depth:false});
  if(!gl) {motion.hidden=true;return}
  const half = !!gl.getExtension('EXT_color_buffer_float');
  function program(fragment){
    const p=gl.createProgram();
    function attach(type,code){
      const s=gl.createShader(type);
      gl.shaderSource(s,code);
      gl.compileShader(s);
      if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));
      gl.attachShader(p,s);
      gl.deleteShader(s);
    }
    attach(gl.VERTEX_SHADER,`#version 300 es
      out vec2 uv;
      void main(){
        uv=vec2(gl_VertexID==1?2.:0.,gl_VertexID==2?2.:0.);
        gl_Position=vec4(uv*2.-1.,0.,1.);
      }`);
    attach(gl.FRAGMENT_SHADER,`#version 300 es
      precision highp float;
      in vec2 uv;
      uniform sampler2D surface;
      uniform float t,aspect;
      out vec4 result;
      `+fragment);
    gl.linkProgram(p);
    if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));
    return p;
  }
  // Transport a soft height field and two velocity components. Viscosity
  // smooths each stroke before it settles back into the slower current.
  const fluid=program(`
    uniform vec4 brush;
    uniform float dt,pressure,scale;
    void main(){
      vec2 ar=vec2(aspect,1.);
      vec2 dx=1./vec2(textureSize(surface,0));
      vec2 v=texture(surface,uv).gb-vec2(128./255.);
      vec2 src=uv-v*dt*1.8/ar;
      vec4 old=texture(surface,src);
      vec3 a=old.rgb;
      vec3 avg=(texture(surface,src+vec2(dx.x,0)).rgb+texture(surface,src-vec2(dx.x,0)).rgb+
                texture(surface,src+vec2(0,dx.y)).rgb+texture(surface,src-vec2(0,dx.y)).rgb)*.25;
      a=mix(a,avg,min(.9,dt*26.));
      a.gb=mix(a.gb,vec2(128./255.),1.-exp(-dt*3.9));
      a.r=max(0.,a.r*exp(-dt*1.2)-.15/255.);
      vec2 b=(brush.zw-brush.xy)*ar;
      vec2 p=(uv-brush.xy)*ar;
      vec2 d=p-b*clamp(dot(p,b)/max(.000001,dot(b,b)),0.,1.);
      float distance2=dot(d,d);
      float stamp=exp(-distance2/(pressure>.5?.008:.0035));
      // Keep a separate melt field. A stroke softens the metal immediately,
      // but its shape lingers long after the fluid velocity has dissipated.
      float heat=max(0.,texture(surface,uv-v*dt*.38/ar).a-dt*.31);
      float brushMask=1.-smoothstep(.009*scale,.127*scale,sqrt(distance2));
      heat=max(heat,pressure*brushMask);
      float weight=min(.95,pressure*dt*5.+length(b)*3.);
      a.r=mix(a.r,.93,stamp*weight);
      a.gb+=stamp*(b*.62+pressure*dt*d*2.);
      result=vec4(a,heat);
    }`);
  const finish=program(`
    uniform sampler2D logo, rims;
    uniform vec2 light;
    uniform vec2 markSize;

    float bell(float x,float sharp){return exp(-x*x*sharp);}
    // Reflected strip lights with antialiased, hard boundaries.
    float strip(float d,float width){
      float aa=clamp(fwidth(d)*.55,.0003,width*3.);
      return 1.-smoothstep(width-aa,width+aa,abs(d));
    }
    // Moving folds in an unbroken reflective sheet.
    float film(vec2 p){
      vec2 q=p;
      q.x+=.19*sin(3.8*p.y+.63*t)+.15*cos(3.*p.x-1.3*p.y-t);
      q.y+=.155*cos(3.3*p.x+.6*t)+.16*sin(2.*p.y-1.1*t);
      float h=sin(4.1*q.y-1.8*q.x+.68*t)+.72*cos(3.2*q.x+3.8*q.y-.5*t);
      h+=.29*sin(8.*q.y+4.4*q.x+1.2*sin(4.*q.x+t)+t);
      h+=.11*cos(11.*q.x-5.*q.y-.7*t);
      return h;
    }
    vec3 chrome(float x){
      float l=.015+.028*bell(x+.13,40.)+.17*smoothstep(.2,.45,x)*(1.-smoothstep(.45,.46,x));
      l+=.57*strip(x-.48,.019)+.35*strip(x+.52,.013);
      l+=.92*strip(x+.56,.005)+.57*strip(x-.57,.004);
      return vec3(.85,.9,1.)*l;
    }
    float relief(vec2 p,vec2 pos){
      vec3 state=texture(surface,pos).rgb;
      float h=film(p+(state.gb-vec2(128./255.))*.2+state.r*.06);
      float pool=h+.1+.82*state.r;
      return h*.039+.09*sqrt(max(.0001,pool))+.052*state.r;
    }
    void main(){
      vec2 p=(uv-.5)*vec2(aspect,1.);
      vec4 trail=texture(surface,uv);
      float heat=smoothstep(0.,1.,trail.a);
      float wet=trail.r;
      vec2 flow=trail.gb-vec2(128./255.);
      float h=film(p+flow*.2+wet*.06);
      // Rounded menisci, with silver along grazing angles.
      float pool=h+.1+.82*wet;
      vec2 ex=vec2(.004,0.),ey=ex.yx,dx=ex/aspect;
      vec2 slope=vec2(relief(p+ex,uv+dx)-relief(p-ex,uv-dx),
                      relief(p+ey,uv+ey)-relief(p-ey,uv-ey))/.008;
      vec3 n=normalize(vec3(-slope,1.));
      vec3 r=reflect(vec3(0.,0.,-1.),n);
      float edge=1.-n.z;
      float box=dot(r,normalize(vec3(.37,.9,.28)));
      float key=dot(r,normalize(vec3(-.68,.57,.46)));
      // Narrow platinum and smoked titanium reflections on the black sheet.
      float facet=box-.72;
      float keyline=strip(facet,.009)+.37*strip(facet+.046,.003);
      float lightbox=smoothstep(-.15,.0,facet)*(1.-smoothstep(.0,.007,facet));
      float metal=.014+.028*max(r.y,0.)+.15*edge+.065*lightbox;
      vec3 oil=vec3(.88,.93,1.)*metal;
      oil+=vec3(.91,.96,1.)*(keyline*(.20+.65*edge)+.76*pow(max(key,0.),150.));
      oil+=vec3(.60,.76,.94)*(.41*strip(r.y+.59,.012)+.12*strip(r.y+.54,.004))*smoothstep(-.45,.7,r.x);
      oil+=chrome(pool*.56)*(.18+.23*edge);
      oil+=vec3(.77,.86,1.)*(.56*strip(pool,.009)+.16*strip(pool-.046,.005));
      oil+=vec3(.58,.47,.78)*.21*strip(pool+.019,.006);
      float quiet=smoothstep(.055,.36,abs(p.y)+.10*abs(p.x));
      oil*=.19+.81*quiet+.4*heat;
      oil*=1.-.54*smoothstep(.31,.51,abs(p.y));

      // Pull the lettering in the direction of the drag. A heavier trail
      // sags, necks into filaments, then returns to the exact source PNG.
      vec2 q=(uv-.5)/markSize+.5;
      q.y=1.-q.y;
      float x=q.x*3.719;
      float thread=pow(.5+.5*sin(18.*x+1.5*sin(7.*x)+t),4.);
      float sag=.118+.122*thread+.033*sin(12.*x+1.2*t);
      vec2 bend=vec2(.045*sin(q.y*7.+x*9.+t),sag);
      bend+=clamp(flow*vec2(1.85,-1.85),vec2(-.24),vec2(.24));
      bend+=.04*vec2(r.x,-r.y);
      q-=heat*bend/vec2(3.719,1.);
      vec2 lookup=clamp(q,0.,1.);
      vec4 s=texture(logo,lookup);
      float contact=textureLod(logo,clamp(q-vec2(.0,.012),0.,1.),5.).a;
      oil*=1.-.72*contact*(1.-heat);
      float l=dot(s.rgb,vec3(.30,.46,.24));
      float glint=sin(q.x*9.+q.y*2.+l*2.4+t*1.9);
      vec3 silver=vec3(.94,.97,1.)*(.025+.96*smoothstep(.09,.81,l));
      silver+=.5*pow(max(0.,glint),18.)*(.15+l);
      silver+=vec3(.025,.05,.095)*sin(3.14159*l)*(.5+.5*glint);

      // The moving light and the dragged material share the same UVs.
      vec4 rim=texture(rims,lookup);
      vec2 delta=rim.rg*2.-1.-light;
      float along=dot(delta,delta);
      float inset=1.-rim.b;
      float catchLight=(1.25*exp(-along*58.-inset*4.)+
                         .76*exp(-along*7.-inset*2.6))*rim.a;
      float submerged=smoothstep(.14,1.,heat+.1*heat*h)*(.91-.26*thread);
      vec3 cold=vec3(.73,.89,1.);
      silver=mix(silver,oil+.1*cold*edge,submerged);
      silver+=cold*catchLight*(1.-submerged);
      vec3 color=mix(oil,silver,s.a);
      color+=cold*contact*(1.-s.a)*(.025+.29*exp(-along*4.))*(1.-submerged);
      color+=cold*heat*(1.-.68*submerged)*.68*strip(s.a-.53,.23);
      // Silver collects along the pulled edge, then thins away.
      color+=cold*heat*contact*strip(l-.38,.058)*.46;
      color+=cold*rim.a*pow(rim.b,3.)*.14*(1.-submerged);
      result=vec4(color,1.);
    }`);
  function texture(){
    const tx=gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,tx);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    return tx;
  }
  function buffer(){
    const tx=texture(),fb=gl.createFramebuffer();
    gl.texImage2D(gl.TEXTURE_2D,0,half?gl.RGBA16F:gl.RGBA8,384,256,0,gl.RGBA,half?gl.HALF_FLOAT:gl.UNSIGNED_BYTE,null);
    gl.bindFramebuffer(gl.FRAMEBUFFER,fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,tx,0);
    gl.clearColor(0,128/255,128/255,0);gl.clear(gl.COLOR_BUFFER_BIT);
    return {tx,fb};
  }
  let front=buffer(),back=buffer();
  gl.activeTexture(gl.TEXTURE1);
  texture();
  const source=document.createElement('canvas');
  source.width=Math.min(artwork.naturalWidth,gl.getParameter(gl.MAX_TEXTURE_SIZE));
  source.height=Math.round(source.width*1210/4500);
  source.getContext('2d').drawImage(artwork,0,0,source.width,source.height);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,source);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
  gl.activeTexture(gl.TEXTURE2);
  texture();
  const {w,h,map}=traceChrome(artwork);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,map);
  gl.activeTexture(gl.TEXTURE0);
  gl.useProgram(finish);
  gl.uniform1i(gl.getUniformLocation(finish,'logo'),1);
  gl.uniform1i(gl.getUniformLocation(finish,'rims'),2);
  function uniforms(p,names){return Object.fromEntries(names.split(' ').map(k=>[k,gl.getUniformLocation(p,k)]))}
  const a=uniforms(fluid,'aspect brush dt pressure scale'),b=uniforms(finish,'aspect markSize t light');
  paint=dt=>{
    const aspect=ink.width/ink.height;
    gl.useProgram(fluid);
    gl.bindFramebuffer(gl.FRAMEBUFFER,back.fb);
    gl.viewport(0,0,384,256);
    gl.bindTexture(gl.TEXTURE_2D,front.tx);
    gl.uniform1f(a.aspect,aspect);
    gl.uniform4f(a.brush,pen.oldX,pen.oldY,pen.x,pen.y);
    gl.uniform1f(a.dt,dt);
    gl.uniform1f(a.scale,Math.min(1,artwork.clientHeight/innerHeight*2.7));
    gl.uniform1f(a.pressure,pen.down||pen.pressed?1:0);
    pen.pressed=false;
    pen.oldX=pen.x; pen.oldY=pen.y;
    gl.drawArrays(gl.TRIANGLES,0,3);
    [front,back]=[back,front];
    gl.useProgram(finish);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    gl.viewport(0,0,ink.width,ink.height);
    gl.bindTexture(gl.TEXTURE_2D,front.tx);
    gl.uniform1f(b.aspect,aspect);
    gl.uniform2f(b.markSize,artwork.clientWidth/innerWidth,artwork.clientHeight/innerHeight);

    const angle=time*2*Math.PI/7;
    gl.uniform2f(b.light,Math.cos(angle),Math.sin(angle));
    gl.uniform1f(b.t,time*.155);
    gl.drawArrays(gl.TRIANGLES,0,3);
  };
  resize();
  document.body.classList.add('loaded');
  playback();
}
function resize(){
  const ratio=Math.min(devicePixelRatio,2,Math.sqrt(3500000/(innerWidth*innerHeight)));
  ink.width=Math.round(innerWidth*ratio);ink.height=Math.round(innerHeight*ratio);
  paint?.(0);
}
function tick(now){
  const dt=Math.min((now-last)/1000,.05);
  if(dt>.015){time+=dt;paint(dt);last=now}
  frame=requestAnimationFrame(tick);
}
function playback(){
  cancelAnimationFrame(frame);
  motion.classList.toggle('paused',paused);
  motion.setAttribute('aria-label',paused?'Play animation':'Pause animation');
  if(paint&&!paused&&!document.hidden&&!dialog.open){last=performance.now();frame=requestAnimationFrame(tick)}
}
motion.onclick=()=>{paused=!paused;playback()};
reduced.onchange=()=>{paused=reduced.matches;playback()};
document.addEventListener('visibilitychange',playback);
dialog.addEventListener('close',playback);
window.addEventListener('resize',resize);
ink.onwebglcontextlost=e=>{e.preventDefault();cancelAnimationFrame(frame);paint=null;document.body.classList.remove('loaded')};
ink.onwebglcontextrestored=init;
artwork.decode().then(init).catch(console.error);
