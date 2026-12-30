const $ = selector => document.querySelector(selector);
// Zephyr / blue sky
const ink = $('#ink');
const photo = $('.sky img');
const mist = new Image();
mist.src = 'assets/overhead.jpg';
const artwork = $('h1 img');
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
  const gl=ink.getContext('webgl2',{alpha:true,antialias:false,depth:false});
  if(!gl) return;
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
      uniform float t;
      out vec4 result;
      `+fragment);
    gl.linkProgram(p);
    if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));
    return p;
  }
  const finish=program(`
    uniform sampler2D logo, rims, sky;
    uniform vec2 crop;
    uniform float drift, grainFrame;
    // Monochrome static on the sky only, before the logo is composited.
    float grain(){
      vec3 v=fract(vec3(gl_FragCoord.xy,grainFrame)*vec3(.1031,.1030,.0973));
      v+=dot(v,v.yzx+33.33);
      return fract((v.x+v.y)*v.z)-.5;
    }
    // Keep the tiny dark fleck out of both sides of the moving landscape seam.
    vec3 sampleSky(vec2 p){
      vec2 size=vec2(textureSize(sky,0));
      vec3 c=textureLod(sky,p,0.).rgb;
      if(size.x>size.y){
        vec2 delta=p*size-vec2(1806.,985.);
        float radius=length(delta);
        if(radius<10.){
          vec2 dx=vec2(14./size.x,0.);
          vec3 nearby=.5*(textureLod(sky,p-dx,0.).rgb+textureLod(sky,p+dx,0.).rgb);
          c=mix(nearby,c,smoothstep(4.,10.,radius));
        }
      }
      return c;
    }
    // Overlap the outer fifths of the photo. At the wrap both sides
    // sample the same interior column, including its local slope.
    vec3 clouds(vec2 screen){
      vec2 p=(vec2(screen.x,1.-screen.y)-.5)*crop+.5;
      float phase=6.2831853*drift;
      float x=(p.x-.5)-.78*drift;
      float y=p.y;
      // A light shear and vertical currents let different heights move
      // independently. Horizontal speed always remains positive.
      x+=.023*sin(phase+4.*y)+.009*sin(2.*phase-6.*y);
      float wind=6.2831853*x/.78;
      y+=.012*sin(wind+phase*2.+3.*y)+.005*sin(2.*wind-phase+9.*y);
      x=fract(x/.78+.64)*.78;
      vec3 c=sampleSky(vec2(x,y));
      if(x<.22){
        vec3 other=sampleSky(vec2(x+.78,y));
        float edge=smoothstep(.0,.22,x);
        float feather=edge*(1.-edge);
        float weight=edge+feather*(.27*sin(14.*y)+.68*(c.r-other.r));
        c=mix(other,c,weight);
      }
      float gray=dot(c,vec3(.2126,.7152,.0722));
      return mix(vec3(gray),c,1.18)+grain()*.066;
    }
    // Isolate the pale wisps from the portrait photo. Blend the seam
    // and advance this layer independently of the distant clouds.
    uniform sampler2D foreground;
    uniform float breeze;
    float veil(vec2 p){
      float x=fract(p.x/.76-breeze+.72)*.76;
      float y=.34+p.y*.667+.034*sin(6.2831853*(x/.76+breeze*2.));
      vec3 c=textureLod(foreground,vec2(x,y),1.).rgb;
      if(x<.24)c=mix(textureLod(foreground,vec2(x+.76,y),1.).rgb,c,smoothstep(0.,.24,x));
      float white=smoothstep(.57,.97,c.r)*smoothstep(.65,.94,c.b);
      return white*(1.-smoothstep(.09,.38,abs(p.y)));
    }
    uniform vec2 light;
    uniform vec2 markSize;
    void main(){
      vec3 skyColor=vec3(0.);
      // A restrained blue shift runs through the original chrome relief.
      vec2 q=(uv-.5)/markSize+.5;
      q.y=1.-q.y;
      vec2 lookup=clamp(q,0.,1.);
      vec4 s=texture(logo,lookup);
      float contact=textureLod(logo,clamp(q-vec2(.0,.012),0.,1.),5.).a;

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
      float alpha=mix(clamp(.115*contact+max(skyColor.r,skyColor.b),0.,1.),1.,s.a);
      vec3 scene=min(color,vec3(alpha))+clouds(uv)*(1.-alpha);
      vec2 p=vec2(q.x-.5,(q.y-.5)*.269);
      if(abs(p.y)<.44){
        float opacity=.31*veil(p*.88);
        scene=mix(scene,vec3(.96,.985,1.),opacity);
      }
      result=vec4(scene,1.);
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
  gl.activeTexture(gl.TEXTURE3);
  texture();
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,mist);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.activeTexture(gl.TEXTURE0);
  const skyTexture=texture();
  let photoAspect;
  function uploadSky(){
    if(!photo.naturalWidth) return;
    photoAspect=photo.naturalWidth/photo.naturalHeight;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D,skyTexture);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,photo);
  }
  uploadSky();
  photo.onload=()=>{uploadSky();paint?.()};

  gl.useProgram(finish);
  gl.uniform1i(gl.getUniformLocation(finish,'logo'),1);
  gl.uniform1i(gl.getUniformLocation(finish,'rims'),2);
  function uniforms(p,names){return Object.fromEntries(names.split(' ').map(k=>[k,gl.getUniformLocation(p,k)]))}
  gl.uniform1i(gl.getUniformLocation(finish,'sky'),0);
  gl.uniform1i(gl.getUniformLocation(finish,'foreground'),3);
  const b=uniforms(finish,'breeze markSize t light crop drift grainFrame');
  paint=()=>{
    gl.useProgram(finish);
    gl.viewport(0,0,ink.width,ink.height);
    const aspect=ink.width/ink.height/photoAspect;
    gl.uniform2f(b.crop,Math.min(.69,.93*aspect),Math.min(.93,.69/aspect));
    const cycle=216;
    gl.uniform1f(b.breeze,(time%128)/128);
    gl.uniform1f(b.grainFrame,Math.floor(time*14)%4096);
    gl.uniform1f(b.drift,(time%cycle)/cycle);
    gl.uniform2f(b.markSize,artwork.clientWidth/innerWidth,artwork.clientHeight/innerHeight);

    const angle=time*2*Math.PI/8;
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
  if(dt>.03){time+=dt;paint(dt);last=now}
  frame=requestAnimationFrame(tick);
}
function playback(){
  cancelAnimationFrame(frame);
  if(paint&&!paused&&!document.hidden){last=performance.now();frame=requestAnimationFrame(tick)}
}
reduced.onchange=()=>{paused=reduced.matches;playback()};
document.addEventListener('visibilitychange',playback);
window.addEventListener('resize',resize);
ink.onwebglcontextlost=e=>{photo.onload=null;e.preventDefault();cancelAnimationFrame(frame);paint=null;document.body.classList.remove('loaded')};
ink.onwebglcontextrestored=init;
Promise.all([artwork.decode(),photo.decode(),mist.decode()]).then(init).catch(console.error);
