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
    uniform highp sampler3D vapor;
    float puff(vec3 p,vec3 c,vec3 radius){
      vec3 d=p-c;
      d.x-=3.2*round(d.x/3.2);
      return (1.-length(d/radius))*radius.y;
    }
    float shape(vec3 p){
      float d=puff(p,vec3(.15,.02,.02),vec3(.78,.25,.27));
      d=max(d,puff(p,vec3(.53,.13,0.),vec3(.33,.31,.24)));
      d=max(d,puff(p,vec3(.81,.12,.06),vec3(.28,.24,.23)));
      d=max(d,puff(p,vec3(1.13,.0,.03),vec3(.32,.22,.2)));
      d=max(d,puff(p,vec3(1.5,-.04,.08),vec3(.7,.17,.19)));
      d=max(d,puff(p,vec3(2.03,.045,-.02),vec3(.41,.26,.22)));
      d=max(d,puff(p,vec3(2.36,.15,.06),vec3(.36,.32,.27)));
      d=max(d,puff(p,vec3(2.61,.2,-.06),vec3(.23,.21,.18)));
      d=max(d,puff(p,vec3(2.95,.055,0.),vec3(.36,.29,.23)));
      d=max(d,puff(p,vec3(.73,.725,.0),vec3(.34,.089,.12)));
      d=max(d,puff(p,vec3(.86,.77,.0),vec3(.16,.11,.12)));
      d=max(d,puff(p,vec3(2.63,.665,.0),vec3(.31,.067,.09)));
      return d;
    }
    float field(vec3 p){
      vec3 v=p/3.2;
      float n=texture(vapor,v).r-.51;
      v+=.034*n;
      n+=.52*(texture(vapor,v*2.+.42).r-.5);
      n+=.28*(texture(vapor,v*4.+.17).r-.5);
      return shape(p)+.166*n;
    }
    void main(){
      vec3 p=vec3(uv.x*3.2,uv.y,-.34);
      float a=0.,l=0.;
      if(shape(vec3(p.xy,0.))>-.2){
        for(int i=0;i<40;i++){
          p.z+=.017;
          float d=field(p);
          if(d<-.024)continue;
          d+=.014*(texture(vapor,p*2.5).r-.5)+.007*(texture(vapor,p*5.).r-.5);
          float da=(1.-a)*smoothstep(-.018,.065,d)*.72;
          vec3 sun=vec3(-.49,.82,.49);
          float shade=max(0.,field(p+sun*.052))+.65*max(0.,field(p+sun*.13));
          float light=.21+.72*exp(-14.*shade)+.065*p.y;
          l+=da*light;
          a+=da;
          if(a>.995) break;
        }
      }
      result=vec4(a,l,0.,1.);
    }`);
  const finish=program(`
    uniform sampler2D logo, rims, sky;
    uniform vec2 light;
    uniform float seconds;
    uniform vec2 markSize;
    vec3 layer(vec3 base,vec2 p,float opacity){
      vec2 cloud=textureLod(sky,p,.28).rg;
      vec3 white=mix(vec3(.676,.77,.93),vec3(1.076,1.061,1.042),clamp(cloud.y/max(.01,cloud.x),0.,1.));
      return mix(base,white,cloud.x*opacity);
    }
    void main(){
      float y=uv.y;
      vec3 skyColor=mix(vec3(.77,.91,1.),vec3(.065,.404,.872),pow(y,.79));
      skyColor+=vec3(.07,.047,.008)*(.5-uv.x);
      float portrait=1.-smoothstep(.48,1.38,aspect);
      float x=(uv.x-.5)*clamp(aspect,.86,2.45)/3.2;
      skyColor=layer(skyColor,vec2(.46+x*1.36-seconds*.00093,y*1.54+.045),.56*(1.-smoothstep(.23,.37,y)));
      float altitude=mix(y,y+.48*(y-.27-.47*smoothstep(.37,.64,y))*smoothstep(.0,.235,y),portrait);
      float opacity=(1.-.69*exp(-pow(abs(y-.52)*6.,2.)))*smoothstep(.0,.065,abs(y-.5))*(1.-smoothstep(.78,.93,y));
      skyColor=layer(skyColor,vec2(.49-.103*portrait+x-seconds*.00185,altitude),opacity);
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
  // A small repeatable 3D noise volume gives depth to the sunlit cloud edges.
  const volume=gl.createTexture(),samples=new Uint8Array(32**3);
  let seed=808;
  for(let i=0;i<samples.length;i++){
    seed=(Math.imul(1664525,seed)+1013904223)>>>0;
    samples[i]=seed>>>24;
  }
  gl.bindTexture(gl.TEXTURE_3D,volume);
  gl.texImage3D(gl.TEXTURE_3D,0,gl.R8,32,32,32,0,gl.RED,gl.UNSIGNED_BYTE,samples);
  gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  const atlas=texture(),fb=gl.createFramebuffer();
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1536,640,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.REPEAT);
  gl.bindFramebuffer(gl.FRAMEBUFFER,fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,atlas,0);
  gl.viewport(0,0,1536,640);
  gl.useProgram(clouds);
  gl.drawArrays(gl.TRIANGLES,0,3);
  gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  gl.deleteFramebuffer(fb);
  gl.deleteProgram(clouds);
  gl.deleteTexture(volume);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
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

    const progress=(time/124+.33)%1;
    plane.style.opacity=Math.min(.81,(1-progress)*18);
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
