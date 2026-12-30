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
const pen = { x:.5, y:.5, oldX:.5, oldY:.5, down:false, active:false };

function track(e) {
  pen.x=e.clientX/innerWidth;
  pen.y=1-e.clientY/innerHeight;
  if(!pen.active) { pen.oldX=pen.x; pen.oldY=pen.y }
  pen.active=true;
}
ink.onpointermove=track;
ink.onpointerdown=e=>{track(e);pen.down=true;ink.setPointerCapture(e.pointerId)};
ink.onpointerup=ink.onpointercancel=ink.onpointerleave=()=>{pen.down=false;pen.active=false};
window.addEventListener('blur',()=>{pen.active=pen.down=false});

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
    uniform float dt,pressure;
    void main(){
      vec2 ar=vec2(aspect,1.);
      vec2 dx=1./vec2(textureSize(surface,0));
      vec2 v=texture(surface,uv).gb-vec2(128./255.);
      vec2 src=uv-v*dt*1.8/ar;
      vec3 a=texture(surface,src).rgb;
      vec3 avg=(texture(surface,src+vec2(dx.x,0)).rgb+texture(surface,src-vec2(dx.x,0)).rgb+
                texture(surface,src+vec2(0,dx.y)).rgb+texture(surface,src-vec2(0,dx.y)).rgb)*.25;
      a=mix(a,avg,min(.9,dt*26.));
      a.gb=mix(a.gb,vec2(128./255.),1.-exp(-dt*3.9));
      a.r=max(0.,a.r*exp(-dt*1.2)-.15/255.);
      vec2 b=(brush.zw-brush.xy)*ar;
      vec2 p=(uv-brush.xy)*ar;
      vec2 d=p-b*clamp(dot(p,b)/max(.000001,dot(b,b)),0.,1.);
      float stamp=exp(-dot(d,d)/(pressure>.5?.008:.0035));
      float weight=min(.95,pressure*dt*5.+length(b)*3.);
      a.r=mix(a.r,.93,stamp*weight);
      a.gb+=stamp*(b*.62+pressure*dt*d*2.);
      result=vec4(a,1.);
    }`);
  const finish=program(`
    uniform sampler2D logo;
    uniform vec2 markSize;

    float bell(float x,float sharp){return exp(-x*x*sharp);}
    // Moving folds in an unbroken reflective sheet.
    float film(vec2 p){
      vec2 q=p;
      q.x+=.23*sin(3.2*p.y+.83*t)+.15*cos(3.*p.x-1.3*p.y-t);
      q.y+=.19*cos(3.3*p.x+.6*t)+.16*sin(2.*p.y-1.1*t);
      float h=sin(4.1*q.y-1.8*q.x+.68*t)+.72*cos(3.2*q.x+3.8*q.y-.5*t);
      h+=.29*sin(8.*q.y+4.4*q.x+1.2*sin(4.*q.x+t)+t);
      h+=.11*cos(11.*q.x-5.*q.y-.7*t);
      return h;
    }
    vec3 chrome(float x){
      float l=.023+.045*bell(x+.13,21.)+.21*bell(x-.38,34.);
      l+=.52*bell(x-.48,570.)+.32*bell(x+.52,240.);
      l+=.78*bell(x+.56,5000.)+.44*bell(x-.57,4800.);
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
      vec3 trail=texture(surface,uv).rgb;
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
      float strip=bell(box-.75,1650.)+.29*bell(box-.69,105.);
      float glow=.018+.085*pow(max(0.,key),5.)+.15*edge;
      vec3 oil=vec3(.78,.85,1.)*glow;
      oil+=vec3(.93,.96,1.)*(strip*(.19+.57*edge)+.6*pow(max(key,0.),110.));
      oil+=vec3(.62,.71,.85)*(.26*bell(r.y+.59,1350.)+.08*bell(r.y+.51,120.))*smoothstep(-.45,.7,r.x);
      oil+=chrome(pool*.56)*(.14+.22*edge);
      oil+=vec3(.55,.65,.91)*bell(pool,2200.)*.37;
      float quiet=smoothstep(.035,.32,abs(p.y)+.14*abs(p.x));
      oil*=.27+.73*quiet;
      oil*=1.-.44*smoothstep(.32,.53,abs(p.y));
      // Keep the exact PNG outline and use its baked reflections to
      // give the lettering a wet chrome finish under moving light.
      vec2 q=(uv-.5)/markSize+.5;
      q.y=1.-q.y;
      vec4 s=texture(logo,clamp(q,0.,1.));
      float contact=textureLod(logo,clamp(q-vec2(.0,.012),0.,1.),5.).a;
      oil*=1.-.79*contact;
      float l=dot(s.rgb,vec3(.30,.46,.24));
      float glint=sin(q.x*9.+q.y*2.+l*2.4+t*1.9);
      vec3 silver=vec3(.94,.97,1.)*(.025+.96*smoothstep(.09,.81,l));
      silver+=.5*pow(max(0.,glint),18.)*(.15+l)+.33*wet;
      silver+=vec3(.025,.05,.095)*sin(3.14159*l)*(.5+.5*glint);
      vec3 color=mix(oil,silver,s.a);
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
    gl.clearColor(0,128/255,128/255,1);gl.clear(gl.COLOR_BUFFER_BIT);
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
  gl.activeTexture(gl.TEXTURE0);
  gl.useProgram(finish);
  gl.uniform1i(gl.getUniformLocation(finish,'logo'),1);
  function uniforms(p,names){return Object.fromEntries(names.split(' ').map(k=>[k,gl.getUniformLocation(p,k)]))}
  const a=uniforms(fluid,'aspect brush dt pressure'),b=uniforms(finish,'aspect markSize t');
  paint=dt=>{
    const aspect=ink.width/ink.height;
    gl.useProgram(fluid);
    gl.bindFramebuffer(gl.FRAMEBUFFER,back.fb);
    gl.viewport(0,0,384,256);
    gl.bindTexture(gl.TEXTURE_2D,front.tx);
    gl.uniform1f(a.aspect,aspect);
    gl.uniform4f(a.brush,pen.oldX,pen.oldY,pen.x,pen.y);
    gl.uniform1f(a.dt,dt);
    gl.uniform1f(a.pressure,pen.down?1:0);
    pen.oldX=pen.x; pen.oldY=pen.y;
    gl.drawArrays(gl.TRIANGLES,0,3);
    [front,back]=[back,front];
    gl.useProgram(finish);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    gl.viewport(0,0,ink.width,ink.height);
    gl.bindTexture(gl.TEXTURE_2D,front.tx);
    gl.uniform1f(b.aspect,aspect);
    gl.uniform2f(b.markSize,artwork.clientWidth/innerWidth,artwork.clientHeight/innerHeight);

    gl.uniform1f(b.t,time*.19);
    gl.drawArrays(gl.TRIANGLES,0,3);
  };
  resize();
  document.body.classList.add('loaded');
  playback();
}
function resize(){
  const ratio=Math.min(devicePixelRatio,1.75,Math.sqrt(2200000/(innerWidth*innerHeight)));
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
