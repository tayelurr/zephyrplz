const $ = selector => document.querySelector(selector);
const dialog = $('dialog');
$('#listen').onclick = () => { dialog.showModal(); playback() };
dialog.onclick = e => {
  if (e.target !== dialog) return;
  const r = dialog.getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close();
};

// Zephyr / blue sky
const ink = $('#ink');
const artwork = $('h1 img');
const motion = $('#motion');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let paused = reduced.matches, frame, last, time = 0, paint;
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
  function program(fragment,vertex){
    const p=gl.createProgram();
    function attach(type,code){
      const s=gl.createShader(type);
      gl.shaderSource(s,code);
      gl.compileShader(s);
      if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));
      gl.attachShader(p,s);
      gl.deleteShader(s);
    }
    attach(gl.VERTEX_SHADER,vertex || `#version 300 es
      out vec2 uv;
      void main(){
        uv=vec2(gl_VertexID==1?2.:0.,gl_VertexID==2?2.:0.);
        gl_Position=vec4(uv*2.-1.,0.,1.);
      }`);
    attach(gl.FRAGMENT_SHADER,`#version 300 es
      precision highp float;
      in vec2 uv;
      uniform float t,aspect;
      out vec4 result;
      `+fragment);
    gl.linkProgram(p);
    if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));
    return p;
  }
  // Bake two seamless banks of cumulus once, then drift them at different speeds.
  const clouds=program(`
    float hash(vec2 p){
      vec3 v=fract(p.xyx*vec3(.1031,.1030,.0973));
      v+=dot(v,v.yzx+33.33);
      return fract((v.x+v.y)*v.z);
    }
    float noise(vec2 p,float period){
      vec2 i=floor(p), f=fract(p);
      f=f*f*(3.-2.*f);
      vec2 j=i+1.;
      i=mod(i,period);j=mod(j,period);
      return mix(mix(hash(i),hash(vec2(j.x,i.y)),f.x),
                 mix(hash(vec2(i.x,j.y)),hash(j),f.x),f.y);
    }
    float mass(vec2 p,vec2 center,vec2 radius){
      vec2 d=p-center;
      d.x-=floor(d.x+.5);
      return 1.-length(d/radius);
    }
    float density(vec2 p){
      float shape=max(mass(p,vec2(.24,.09),vec2(.17,.23)),mass(p,vec2(.10,.18),vec2(.13,.26)));
      shape=max(shape,mass(p,vec2(.71,.14),vec2(.13,.22)));
      shape=max(shape,mass(p,vec2(.82,.24),vec2(.105,.26)));
      shape=max(shape,mass(p,vec2(.97,.03),vec2(.28,.2)));
      shape=max(shape,mass(p,vec2(.52,.015),vec2(.21,.15)));
      shape=max(shape,mass(p,vec2(.19,.715),vec2(.1,.068)));
      shape=max(shape,mass(p,vec2(.24,.745),vec2(.045,.083)));
      shape=max(shape,mass(p,vec2(.84,.67),vec2(.093,.068)));
      vec2 v=p*vec2(20.,8.);
      v+=.66*vec2(noise(v+11.,20.),noise(v+24.,20.));
      float amp=.83,period=20.,billow=0.;
      for(int i=0;i<8;i++){
        float n=noise(v,period);
        billow+=amp*(n-.48);
        v=vec2(-v.y,v.x)*2.+vec2(17.1,3.7)+vec2(n,-n)*.17;
        period*=2.;amp*=.62;
      }
      return shape+billow;
    }
    void main(){
      float d=density(uv);
      float light=d-density(uv+vec2(-.008,.032));
      float a=smoothstep(-.14,.32,d);
      float shade=clamp(.54+.66*light-.3*d,0.,1.);
      result=vec4(a,shade,0.,1.);
    }`);
  const finish=program(`
    uniform sampler2D logo, rims, sky;
    uniform vec2 light;
    uniform float seconds;
    uniform vec2 markSize;
    vec3 layer(vec3 base,vec2 p,float opacity){
      vec2 cloud=texture(sky,p).rg;
      vec3 white=mix(vec3(.69,.82,.975),vec3(1.04,1.035,1.03),smoothstep(.0,.72,cloud.y));
      return mix(base,white,cloud.x*opacity);
    }
    void main(){
      float y=uv.y;
      vec3 skyColor=mix(vec3(.77,.91,1.),vec3(.065,.404,.872),pow(y,.79));
      skyColor+=vec3(.07,.047,.008)*(.5-uv.x);
      float x=(uv.x-.5)*clamp(aspect,1.4,2.4)/3.;
      skyColor=layer(skyColor,vec2(.46+x*1.36-seconds*.0019,y*1.54+.045),.56*(1.-smoothstep(.23,.37,y)));
      float altitude=y+(1.-smoothstep(.52,1.32,aspect))*.083*sin(y*6.283);
      float opacity=(1.-.69*exp(-pow(abs(y-.52)*6.,2.)))*(1.-smoothstep(.78,.93,y));
      skyColor=layer(skyColor,vec2(.49+x-seconds*.0028,altitude),opacity);
      float grain=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.005837))));
      skyColor+=(grain-.5)*.013;
      // A restrained blue shift runs through the original chrome relief.
      vec2 q=(uv-.5)/markSize+.5;
      q.y=1.-q.y;
      vec2 lookup=clamp(q,0.,1.);
      vec4 s=texture(logo,lookup);
      float contact=textureLod(logo,clamp(q-vec2(.0,.012),0.,1.),5.).a;
      skyColor*=1.-.32*contact;
      float l=dot(s.rgb,vec3(.30,.46,.24));
      float glint=.5+.5*sin(q.x*8.+q.y*2.+l*2.4+t*1.9);
      vec3 silver=mix(vec3(.006,.048,.31),vec3(.015,.35,.97),smoothstep(.08,.54,l));
      silver=mix(silver,vec3(.84,.97,1.),smoothstep(.5,.94,l));
      silver+=vec3(.01,.13,.19)*glint*sin(3.14159*l);
      silver+=vec3(.32,.41,.5)*pow(glint,16.)*l;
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
      silver+=cold*(peak+.18*pow(rim.b,3.));
      float aura=textureLod(logo,lookup,6.).a;
      skyColor+=cold*(.45*contact+.28*aura)*(.03+1.2*wake);
      skyColor+=cold*(.85*flash+.34*wake)*pow(rim.b,2.5);
      vec3 color=mix(skyColor,silver,s.a);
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
  const atlas=texture(),fb=gl.createFramebuffer();
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,2048,1024,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.REPEAT);
  gl.bindFramebuffer(gl.FRAMEBUFFER,fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,atlas,0);
  gl.viewport(0,0,2048,1024);
  gl.useProgram(clouds);
  gl.drawArrays(gl.TRIANGLES,0,3);
  gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  gl.deleteFramebuffer(fb);
  gl.deleteProgram(clouds);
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
  const b=uniforms(finish,'aspect markSize t light seconds');
  gl.uniform1i(gl.getUniformLocation(finish,'sky'),0);
  const plane=$('#flight');
  paint=()=>{
    gl.useProgram(finish);
    const aspect=ink.width/ink.height;
    gl.viewport(0,0,ink.width,ink.height);
    gl.uniform1f(b.seconds,time);
    gl.uniform1f(b.aspect,aspect);
    gl.uniform2f(b.markSize,artwork.clientWidth/innerWidth,artwork.clientHeight/innerHeight);

    const angle=time*2*Math.PI/8;
    gl.uniform2f(b.light,Math.cos(angle),Math.sin(angle));
    gl.uniform1f(b.t,time*.155);
    gl.drawArrays(gl.TRIANGLES,0,3);

    const progress=(time/106+.33)%1;
    plane.style.opacity=Math.min(1,(1-progress)*18);
    plane.style.transform='translate('+(-12+progress*169)+'vw,'+(34-progress*28)+'vh) rotate('+Math.atan2(-28*innerHeight,169*innerWidth)+'rad)';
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
  if(dt>.03){time+=dt;paint(dt);last=now}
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
