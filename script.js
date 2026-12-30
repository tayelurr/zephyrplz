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
    float relief(vec2 p){
      float h=film(p);
      float pool=h+.1;
      return h*.039+.09*sqrt(.5*(pool+sqrt(pool*pool+.003))+.0001);
    }
    void main(){
      vec2 p=(uv-.5)*vec2(aspect,1.);
      float pool=film(p)+.1;
      vec2 ex=vec2(.003,0.),ey=ex.yx;
      vec2 slope=vec2(relief(p+ex)-relief(p-ex),relief(p+ey)-relief(p-ey))/.006;
      vec3 n=normalize(vec3(-slope,1.));
      vec3 r=reflect(vec3(0.,0.,-1.),n);
      float edge=1.-n.z;
      float box=dot(r,normalize(vec3(.37,.9,.28)));
      float key=dot(r,normalize(vec3(-.68,.57,.46)));
      // Narrow platinum and smoked titanium reflections on the black sheet.
      float facet=box-.72;
      float keyline=strip(facet,.009)+.37*strip(facet+.046,.003);
      float lightbox=smoothstep(-.15,.0,facet)*(1.-smoothstep(.0,.007,facet));
      float metal=.009+.045*max(r.y,0.)+.21*edge+.095*lightbox;
      vec3 oil=vec3(.88,.93,1.)*metal;
      oil+=vec3(.91,.96,1.)*(keyline*(.20+.65*edge)+.76*pow(max(key,0.),150.));
      oil+=vec3(.60,.76,.94)*(.41*strip(r.y+.59,.012)+.12*strip(r.y+.54,.004))*smoothstep(-.45,.7,r.x);
      oil+=chrome(pool*.56)*(.26+.31*edge);
      oil+=vec3(.77,.86,1.)*(.56*strip(pool,.009)+.16*strip(pool-.046,.005));
      oil+=vec3(.58,.47,.78)*.21*strip(pool+.019,.006);
      float quiet=smoothstep(.055,.36,abs(p.y)+.10*abs(p.x));
      // Deep black troughs, brighter silver ridges and cool reflected light.
      oil+=vec3(.44,.65,1.)*(.065*bell(pool+.075,38.)+.045*lightbox);
      oil*=.39+1.26*quiet;
      oil*=1.-.38*smoothstep(.31,.51,abs(p.y));
      oil=oil/(1.+.36*oil);

      // The wordmark stays fixed as light follows its contours.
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
      silver+=cold*(peak+.18*pow(rim.b,3.));
      float aura=textureLod(logo,lookup,6.).a;
      oil+=cold*(.45*contact+.28*aura)*(.03+1.2*wake);
      oil+=cold*(.85*flash+.34*wake)*pow(rim.b,2.5);
      vec3 color=mix(oil,silver,s.a);
      vec2 grainUV=gl_FragCoord.xy;
      float grain=hash(grainUV+mod(floor(seconds*14.),4096.)*vec2(.35,.71))-.5;
      color+=vec3(.84,.92,1.)*grain*.033;
      result=vec4(color,1.);
    }`);
  // Project individual motes from the far plane. The nearest grains travel
  // faster and catch more light before fading out and re-entering at depth.
  const dust=program(`
    uniform sampler2D logo;
    uniform vec2 viewport,markSize;
    void main(){
      vec2 q=(gl_FragCoord.xy/viewport-.5)/markSize+.5;
      float mask=texture(logo,vec2(q.x,1.-q.y)).a;
      vec2 d=gl_PointCoord-.5;
      float r2=dot(d,d);
      float fleck=exp(-36.*r2)+.085*exp(-12.*r2);
      result=vec4(vec3(.80,.90,1.)*fleck*uv.x*(1.-mask),0.);
    }`,`#version 300 es
    uniform float seconds,scale;
    out vec2 uv;
    float seed(float x){
      vec3 v=fract(x*vec3(.1031,.1030,.0973));
      v+=dot(v,v.yzx+33.33);
      return fract((v.x+v.y)*v.z);
    }
    void main(){
      float id=float(gl_VertexID)+1.;
      float age=fract(seed(id)+seconds*(.035+.055*seed(id+8123.)));
      float z=1.-.82*age;
      vec2 origin=vec2(seed(id+1751.),seed(id+21737.))*2.-1.;
      float phase=seed(id+34121.)*6.283;
      origin+=.018*vec2(sin(seconds*.43+phase),cos(seconds*.32+phase));
      gl_Position=vec4(origin/z,0.,1.);
      float size=seed(id+5263.);
      gl_PointSize=max(2.,scale*(1.75+1.7*size)/sqrt(z));
      float fade=smoothstep(0.,.09,age)*(1.-smoothstep(.84,1.,age));
      float glint=.8+.2*sin(seconds*(.75+size)+phase);
      uv=vec2(fade*glint*(.19+.43*size+.26*age),0.);
    }`);
  function texture(){
    const tx=gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,tx);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    return tx;
  }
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
  const particles=uniforms(dust,'seconds scale viewport markSize logo');
  gl.useProgram(dust);
  gl.uniform1i(particles.logo,1);
  gl.blendFunc(gl.ONE,gl.ONE);
  paint=()=>{
    gl.useProgram(finish);
    const aspect=ink.width/ink.height;
    gl.viewport(0,0,ink.width,ink.height);
    gl.uniform1f(b.seconds,time);
    gl.uniform1f(b.aspect,aspect);
    gl.uniform2f(b.markSize,artwork.clientWidth/innerWidth,artwork.clientHeight/innerHeight);

    const angle=time*2*Math.PI/6;
    gl.uniform2f(b.light,Math.cos(angle),Math.sin(angle));
    gl.uniform1f(b.t,time*.155);
    gl.drawArrays(gl.TRIANGLES,0,3);

    gl.useProgram(dust);
    gl.uniform1f(particles.seconds,time);
    gl.uniform1f(particles.scale,ink.width/innerWidth);
    gl.uniform2f(particles.viewport,ink.width,ink.height);
    gl.uniform2f(particles.markSize,artwork.clientWidth/innerWidth,artwork.clientHeight/innerHeight);
    const count=Math.min(6500,Math.max(980,Math.round(innerWidth*innerHeight/365)));
    gl.enable(gl.BLEND);
    gl.drawArrays(gl.POINTS,0,count);
    gl.disable(gl.BLEND);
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
