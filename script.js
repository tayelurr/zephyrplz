const $ = selector => document.querySelector(selector);
// Zephyr / blue sky
const ink = $('#ink');
const photo = $('.sky img');
const artwork = $('h1 img');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let paused = reduced.matches, frame, last, time = 0, paint;
// Build a closed, double-sided relief from the PNG's alpha isocontour.
// All coordinates are in sampling pixels until the vertex transform.
function castLogo(image){
  const w=1800,h=Math.round(w*image.naturalHeight/image.naturalWidth);
  const c=document.createElement('canvas');c.width=w;c.height=h;
  const ctx=c.getContext('2d');ctx.drawImage(image,0,0,w,h);
  const rgba=ctx.getImageData(0,0,w,h).data;
  const mask=new Float32Array(w*h);
  for(let i=0;i<mask.length;i++)mask[i]=rgba[i*4+3]/255;
  // Smooth the bevel independently of the actual outline.
  const height=mask.slice(),tmp=new Float32Array(w*h);
  for(const r of [10,8,6]){
    for(let y=0;y<h;y++){
      let sum=0;
      for(let i=y*w+r;i<(y+1)*w-r;i++){
        sum+=height[i+r]-(height[i-r-1]||0);tmp[i]=sum/(2*r+1);
      }
    }
    for(let x=0;x<w;x++){
      let sum=0;
      for(let i=x+r*w;i<(h-r)*w;i+=w){
        sum+=tmp[i+r*w]-(tmp[i-(r+1)*w]||0);height[i]=sum/(2*r+1);
      }
    }
  }
  const vertices=[],faces=[],ids=new Int32Array(w*h).fill(-1),cuts=new Map();
  function vertex(i,j,f,edge){
    const mix=(a,b)=>a+(b-a)*f;
    const x=mix(i%w,j%w)+.5,y=mix(Math.floor(i/w),Math.floor(j/w))+.5;
    const sample=k=>mix(height[i+k],height[j+k]);
    const z=edge?0:14*Math.sqrt(Math.max(.004,2*sample(0)-1));
    const nx=(sample(-1)-sample(1))*10,ny=(sample(w)-sample(-w))*10;
    const id=vertices.length/6;
    for(const side of [1,-1]) vertices.push(x-w/2,h/2-y,side*(z+5),nx,ny,side*(edge?.065:Math.max(.14,z/14)));
    return id;
  }
  function cut(i,j){
    if(i>j)return cut(j,i);
    const key=i*mask.length+j;
    if(!cuts.has(key))cuts.set(key,vertex(i,j,(.5-mask[i])/(mask[j]-mask[i]),true));
    return cuts.get(key);
  }
  function triangle(a,b,c){
    const poly=[],ends=[];
    for(const i of [a,b,c]){
      const j=i===a?b:i===b?c:a;
      if(mask[i]>=.5){
        if(ids[i]<0)ids[i]=vertex(i,i,0,false);
        poly.push(ids[i]);
      }
      if((mask[i]>=.5)!==(mask[j]>=.5)){
        const k=cut(i,j);poly.push(k);ends.push(k);
      }
    }
    for(let t=2;t<poly.length;t++){
      const u=poly[0],v=poly[t-1],k=poly[t];
      faces.push(u,v,k,k+1,v+1,u+1);
    }
    if(ends.length){
      const [u,v]=ends;faces.push(u,v,u+1,v,v+1,u+1);
    }
  }
  for(let i=w;i<mask.length-w-1;i++){
    if(Math.max(mask[i],mask[i+1],mask[i+w],mask[i+w+1])<.5)continue;
    triangle(i,i+1,i+w);triangle(i+1,i+w+1,i+w);
  }
  return {w,h,points:new Float32Array(vertices),indices:new Uint32Array(faces)};
}
let aim=[0,0],tilt=[0,0];
window.addEventListener('pointermove',e=>{aim=[e.clientX/innerWidth-.5,e.clientY/innerHeight-.5]});
document.addEventListener('pointerleave',()=>{aim=[0,0]});
window.addEventListener('pointerup',e=>{if(e.pointerType==='touch')aim=[0,0]});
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
  const gl=ink.getContext('webgl2',{alpha:false,antialias:true,depth:true});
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
  const environment=`
    uniform sampler2D sky;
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
      return mix(vec3(gray),c,1.18);
    }
  `;
  const finish=program(environment+`
    void main(){result=vec4(clouds(uv)+grain()*.066,1.);}
  `);
  const metal=program(environment+`
    in vec3 normal;
    in vec2 decal;
    uniform sampler2D logo,rims;
    uniform vec2 light;
    void main(){
      vec3 n=normalize(normal);
      vec3 view=normalize(vec3((.5-uv)*vec2(.54,.24),1.));
      vec3 r=reflect(-view,n);
      vec2 ray=.5+vec2(r.x*.45,asin(clamp(r.y,-1.,1.))/3.14159);
      vec3 skyLight=clouds(ray+vec2(.18*(uv.x-.5),0.));
      float horizon=r.y+.13*sin(r.x*3.+t)+.06;
      float daylight=smoothstep(-.22,.10,horizon);
      vec3 blue=mix(vec3(.016,.045,.22),vec3(.12,.45,1.04),daylight);
      vec3 color=skyLight*blue;
      color+=vec3(.66,.61,.46)*smoothstep(.55,.97,skyLight.r)*daylight;
      color+=vec3(.08,.21,.72)*smoothstep(.32,.95,-horizon)*max(-r.y,0.);
      float band=r.y+.15*r.x+.1*sin(uv.x*8.+t);
      color*=.31+.69*smoothstep(.06,.38,abs(band-.32));
      color+=vec3(.92,.97,1.)*(.82*exp(-pow(abs(band-.61)*9.,2.))+.65*exp(-pow(abs(band+.68)*14.,2.)));
      float fresnel=pow(1.-abs(dot(n,view)),3.);
      color=mix(color,skyLight*vec3(.82,.96,1.2),fresnel);
      float line=exp(-pow(abs(horizon+.15)*24.,2.));
      float sun=pow(max(0.,dot(r,normalize(vec3(.66*sin(t*2.),.74,.55)))),65.);
      color+=vec3(.78,.94,1.)*(line+.86*sun+.6*pow(abs(r.y),24.));
      // The original brushed highlights stay fixed to the moving metal.
      vec4 original=texture(logo,decal);
      float l=dot(original.rgb,vec3(.30,.46,.24));
      vec3 finishColor=mix(vec3(.008,.045,.26),vec3(.015,.35,.97),smoothstep(.08,.54,l));
      finishColor=mix(finishColor,vec3(.86,.97,1.),smoothstep(.5,.94,l));
      float face=smoothstep(.1,.72,abs(n.z))*original.a;
      color=mix(color,finishColor*(.77+.31*skyLight),.52*face);
      color+=vec3(.28,.39,.52)*smoothstep(.7,.98,l)*face;
      // Use distance along each original PNG contour for a white-hot
      // leading edge and an elongated cool reflection behind it.
      vec4 rim=texture(rims,decal);
      vec2 tangent=rim.rg*2.-1.;
      vec2 delta=tangent-light;
      float along=dot(delta,delta);
      float inset=1.-rim.b;
      float tail=smoothstep(-.22,.22,tangent.x*light.y-tangent.y*light.x);
      float flash=exp(-along*38.);
      float wake=exp(-along*mix(9.,2.8,tail));
      vec3 cold=vec3(.66,.86,1.);
      float peak=(2.6*flash*exp(-inset*3.)+1.16*wake*exp(-inset*2.1))*rim.a;
      color+=cold*(peak+.12*pow(rim.b,3.)+.68*flash*rim.b);
      result=vec4(color,1.);
    }`,`#version 300 es
    layout(location=0) in vec3 position;
    layout(location=1) in vec3 surfaceNormal;
    uniform vec2 angles,scale;
    out vec3 normal;
    out vec2 decal;
    uniform vec2 meshSize;
    out vec2 uv;
    void main(){
      vec2 c=cos(angles),s=sin(angles);
      mat3 rotation=mat3(c.x,0.,-s.x,0.,1.,0.,s.x,0.,c.x)*
                    mat3(1.,0.,0.,0.,c.y,s.y,0.,-s.y,c.y);
      vec3 p=rotation*position;
      decal=position.xy*vec2(1.,-1.)/meshSize+.5;
      normal=rotation*surfaceNormal;
      gl_Position=vec4(p.xy*scale,-p.z/1400.,1.);
      uv=gl_Position.xy*.5+.5;
    }`);
  const mesh=castLogo(artwork),vao=gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER,mesh.points,gl.STATIC_DRAW);
  for(const i of [0,1]){
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i,3,gl.FLOAT,false,24,i*12);
  }
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,mesh.indices,gl.STATIC_DRAW);
  gl.bindVertexArray(null);
  const count=mesh.indices.length;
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
  source.width=Math.min(artwork.naturalWidth,2700,gl.getParameter(gl.MAX_TEXTURE_SIZE));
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

  function uniforms(p){
    return Object.fromEntries('logo rims light meshSize sky angles scale crop drift grainFrame t'.split(' ').map(k=>[k,gl.getUniformLocation(p,k)]));
  }
  const bg=uniforms(finish),front=uniforms(metal);
  function setSky(u){
    const aspect=ink.width/ink.height/photoAspect;
    gl.uniform2f(u.crop,Math.min(.69,.93*aspect),Math.min(.93,.69/aspect));
    gl.uniform1f(u.drift,(time%216)/216);
    gl.uniform1i(u.sky,0);
  }
  paint=()=>{
    gl.viewport(0,0,ink.width,ink.height);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(finish);
    setSky(bg);
    gl.uniform1f(bg.grainFrame,Math.floor(time*14)%4096);
    gl.drawArrays(gl.TRIANGLES,0,3);
    gl.enable(gl.DEPTH_TEST);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.useProgram(metal);
    setSky(front);
    gl.uniform1i(front.logo,1);
    gl.uniform1i(front.rims,2);
    gl.uniform2f(front.meshSize,mesh.w,mesh.h);
    const angle=time*Math.PI/4;
    gl.uniform2f(front.light,Math.cos(angle),Math.sin(angle));
    for(let i=0;i<2;i++)tilt[i]+=(aim[i]-tilt[i])*.12;
    gl.uniform2f(front.angles,paused?0:.065*Math.sin(time*.39)+tilt[0]*.42,
      paused?0:.055*Math.cos(time*.51)+tilt[1]*.35);
    const scale=2*artwork.clientWidth/mesh.w;
    gl.uniform2f(front.scale,scale/innerWidth,scale/innerHeight);
    gl.uniform1f(front.t,time*.29);
    gl.bindVertexArray(vao);
    gl.drawElements(gl.TRIANGLES,count,gl.UNSIGNED_INT,0);
    gl.bindVertexArray(null);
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
Promise.all([artwork.decode(),photo.decode()]).then(init).catch(console.error);
