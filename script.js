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
// Each contact emits a smooth train of waves. Track in screen coordinates
// so circular ripples stay round in both portrait and landscape.
const pen={x:0,y:0,down:false,active:false};
const capacity=40, drops=new Float32Array(capacity*4);
let lastDrop=-Infinity;
function drop(x,y,amplitude){
  drops.copyWithin(4,0,-4);
  drops.set([x,y,time,amplitude]);
  lastDrop=time;
}
function track(e){
  if(paused || !e.isPrimary) return;
  const x=e.clientX/innerWidth, y=1-e.clientY/innerHeight;
  if(pen.active){
    const d=Math.hypot((x-pen.x)*innerWidth,(y-pen.y)*innerHeight)/Math.min(innerWidth,innerHeight);
    if(d>.026 || (time-lastDrop>.08 && d>.006)){
      const steps=Math.min(12,Math.ceil(d/.04));
      for(let i=1;i<=steps;i++){
        drop(pen.x+(x-pen.x)*i/steps,pen.y+(y-pen.y)*i/steps,
          (pen.down?.69:.18)*Math.min(1,d/.024));
      }
    }else return;
  }
  pen.x=x; pen.y=y; pen.active=true;
}
ink.onpointermove=track;
ink.onpointerdown=e=>{
  if(paused || !e.isPrimary) return;
  pen.active=false;track(e);pen.down=true;
  ink.setPointerCapture(e.pointerId);
  drop(pen.x,pen.y,1.45);
};
ink.onpointerup=e=>{
  if(!pen.down || !e.isPrimary) return;
  track(e);pen.down=false;
  if(!paused) drop(pen.x,pen.y,1.1);
};
function release(){pen.down=pen.active=false}
ink.onpointercancel=ink.onpointerleave=release;
window.addEventListener('blur',release);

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
  // Compute the height and analytic radial derivative together. Unlike
  // differentiating a low-res displacement buffer this keeps crests smooth.
  const water=program(`
    uniform vec4 drops[${capacity}];
    void main(){
      vec2 metric=vec2(aspect,1.)/min(aspect,1.);
      float h=0.;
      vec2 slope=vec2(0.);
      for(int i=0;i<${capacity};i++){
        vec4 source=drops[i];
        float age=t-source.z;
        if(source.w<=0. || age>=2.6) break;
        source.w*=1.-smoothstep(26.,39.,float(i));
        vec2 delta=(uv-source.xy)*metric;
        float radius=sqrt(dot(delta,delta)+.00045);
        float x=radius-age*.31;
        if(x>.17 || x<-.36) continue;
        float width=.085+.038*age;
        float v=(x+.044)/width;
        float envelope=source.w*exp(-v*v-1.35*age)*(1.-smoothstep(1.8,2.6,age));
        float phase=x*54.;
        float crest=cos(phase);
        h+=envelope*crest;
        slope-=delta/radius*envelope*(sin(phase)+2.*v*crest/(54.*width));
      }
      vec3 wave=vec3(slope,h);
      wave/=sqrt(1.+wave*wave);
      result=vec4(wave*.48+128./255.,1.);
    }`);
  const finish=program(`
    uniform sampler2D logo, rims;
    uniform vec2 light;
    uniform float seconds;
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
    float hash(vec2 p){
      vec3 v=fract(p.xyx*vec3(.1031,.1030,.0973));
      v+=dot(v,v.yzx+33.33);
      return fract((v.x+v.y)*v.z);
    }
    // Isolated flecks drifting through two depths, with no frame-to-frame
    // random repositioning. The noise grain is much finer than the dust.
    float dust(vec2 p, float z){
      p=p*(22.*z)+vec2(-.16,.27)*seconds*z;
      vec2 id=floor(p);
      vec2 center=.18+.64*vec2(hash(id+51.),hash(id+118.));
      float seed=hash(id);
      float r=length(fract(p)-center);
      float size=.013+.022*seed;
      float visibility=.62+.38*sin(seconds*.84+seed*157.);
      return visibility*smoothstep(.58,1.,seed)*(exp(-r*r/(size*size))+.08*exp(-r*r*90.));
    }
    float relief(vec2 p){
      float h=film(p);
      float pool=h+.1;
      return h*.039+.09*sqrt(.5*(pool+sqrt(pool*pool+.003))+.0001);
    }
    void main(){
      vec2 p=(uv-.5)*vec2(aspect,1.);
      vec3 wave=(texture(surface,uv).rgb-128./255.)/.48;
      vec2 current=wave.xy;
      float wet=wave.z;
      float energy=smoothstep(.0,.85,length(wave));
      vec2 pos=p+.034*min(aspect,1.)*current;
      float pool=film(pos)+.1+.24*wet;
      vec2 ex=vec2(.003,0.),ey=ex.yx;
      vec2 slope=vec2(relief(pos+ex)-relief(pos-ex),relief(pos+ey)-relief(pos-ey))/.006;
      slope+=.39*current;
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
      oil*=.22+.78*quiet+.68*energy;
      // Moving silver caustics ride the wave fronts.
      oil+=vec3(.63,.81,1.)*(.085*energy+.46*bell(wet-.32,180.)*energy);
      oil+=vec3(.77,.87,1.)*.40*bell(dot(current,vec2(-.48,.88))-.31,240.)*energy;
      oil*=1.-.54*smoothstep(.31,.51,abs(p.y));

      // The lettering is a rigid layer above the water.
      vec2 q=(uv-.5)/markSize+.5;
      q.y=1.-q.y;
      vec2 lookup=clamp(q,0.,1.);
      vec4 s=texture(logo,lookup);
      float contact=textureLod(logo,clamp(q-vec2(.0,.012),0.,1.),5.).a;
      oil*=1.-.72*contact;
      float l=dot(s.rgb,vec3(.30,.46,.24));
      float glint=sin(q.x*9.+q.y*2.+l*2.4+t*1.9);
      vec3 silver=vec3(.94,.97,1.)*(.025+.96*smoothstep(.09,.81,l));
      silver+=.5*pow(max(0.,glint),18.)*(.15+l);
      silver+=vec3(.025,.05,.095)*sin(3.14159*l)*(.5+.5*glint);

      // Use distance along each original PNG contour for a white-hot
      // leading edge and an elongated cool reflection behind it.
      vec4 rim=texture(rims,lookup);
      vec2 tangent=rim.rg*2.-1.;
      vec2 delta=tangent-light;
      float along=dot(delta,delta);
      float inset=1.-rim.b;
      float tail=smoothstep(-.22,.22,tangent.x*light.y-tangent.y*light.x);
      float flash=exp(-along*38.);
      float wake=exp(-along*mix(9.,2.8,tail));
      vec3 cold=vec3(.66,.86,1.);
      float peak=(2.6*flash*exp(-inset*3.)+1.16*wake*exp(-inset*2.1))*rim.a;
      silver+=cold*(peak+.18*pow(rim.b,3.)+.14*energy);
      float aura=textureLod(logo,lookup,6.).a;
      oil+=cold*(.45*contact+.28*aura)*(.03+1.2*wake);
      oil+=cold*(.85*flash+.34*wake)*pow(rim.b,2.5);
      vec3 color=mix(oil,silver,s.a);
      vec2 grainUV=gl_FragCoord.xy;
      float grain=hash(grainUV+mod(floor(seconds*14.),4096.)*vec2(.35,.71))-.5;
      float motes=dust(p,1.)*.38+dust(p+vec2(9.,6.),1.86)*.21;
      color+=vec3(.84,.92,1.)*(motes*(1.-s.a)+grain*.033);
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
    gl.texImage2D(gl.TEXTURE_2D,0,half?gl.RGBA16F:gl.RGBA8,768,768,0,gl.RGBA,half?gl.HALF_FLOAT:gl.UNSIGNED_BYTE,null);
    gl.bindFramebuffer(gl.FRAMEBUFFER,fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,tx,0);

    return {tx,fb};
  }
  const field=buffer();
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
  const a=uniforms(water,'aspect drops t'),b=uniforms(finish,'aspect markSize t light seconds');
  paint=()=>{
    const aspect=ink.width/ink.height;
    if(pen.down && time-lastDrop>.38) drop(pen.x,pen.y,.95);
    if(time-lastDrop<2.6 || field.dirty!==false){
      field.dirty=time-lastDrop<2.6;
      gl.useProgram(water);
      gl.bindTexture(gl.TEXTURE_2D,null);
      gl.bindFramebuffer(gl.FRAMEBUFFER,field.fb);
      gl.viewport(0,0,768,768);
      gl.uniform1f(a.aspect,aspect);
      gl.uniform4fv(a.drops,drops);
      gl.uniform1f(a.t,time);
      gl.drawArrays(gl.TRIANGLES,0,3);
    }
    gl.useProgram(finish);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    gl.viewport(0,0,ink.width,ink.height);
    gl.bindTexture(gl.TEXTURE_2D,field.tx);
    gl.uniform1f(b.seconds,time);
    gl.uniform1f(b.aspect,aspect);
    gl.uniform2f(b.markSize,artwork.clientWidth/innerWidth,artwork.clientHeight/innerHeight);

    const angle=time*2*Math.PI/6;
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
  release();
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
