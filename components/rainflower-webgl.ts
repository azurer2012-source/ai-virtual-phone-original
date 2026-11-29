// Wet-glass layer adapted from Lavender-z/demo (雨特效 css+js).
// Fixed approved settings: sparse rain, fog 0.6. No external runtime dependencies.
const VERTEX = "attribute vec2 p;varying vec2 uv;void main(){uv=p*.5+.5;gl_Position=vec4(p,0.,1.);}";
const FRAGMENT = "precision highp float;varying vec2 uv;uniform sampler2D tex;uniform sampler2D blurTex;uniform vec2 res;uniform vec2 imageSize;uniform float time;uniform float fog;uniform float heavy;\nfloat hash(vec2 p){p=fract(p*vec2(123.34,345.45));p+=dot(p,p+34.345);return fract(p.x*p.y);}\nfloat fall(float a,float b,float x){return 1.-smoothstep(a,b,x);}\nvec3 layer(vec2 coord,float t){vec2 asp=vec2(2.,1.);vec2 q=coord*3.*asp;q.y+=t*.25;vec2 gv=fract(q)-.5,id=floor(q);float n=hash(id);t+=n*6.28318;float w=coord.y*10.;float x=(n-.5)*.8;x+=(.4-abs(x))*sin(3.*w)*pow(sin(w),6.)*.45;float y=-sin(t+sin(t+sin(t)*.5))*.44;y-=(gv.x-x)*(gv.x-x);vec2 dp=(gv-vec2(x,y))/asp;float drop=fall(.020,.033,length(dp));vec2 tp=(gv-vec2(x,t*.25))/asp;tp.y=(fract(tp.y*8.)-.5)/8.;float trail=fall(.012,.021,length(tp));float clear=smoothstep(-.05,.05,dp.y)*(1.-smoothstep(y,.5,gv.y));trail*=clear;clear*=fall(.015,.032,abs(dp.x));return vec3(drop*dp+trail*tp,clear);}\nvec2 cover(vec2 p){float a=res.x/res.y,b=imageSize.x/imageSize.y;vec2 scale=a>b?vec2(1.,b/a):vec2(a/b,1.);return (p-.5)*scale+.5;}\nvoid main(){vec2 c=(uv-.5)*vec2(res.x/res.y,1.);float t=time*.48;vec3 d=layer(c,t);d+=layer(c*1.31+7.54,t*.87)*(.65+heavy*.35);if(heavy>.5)d+=layer(c*1.57-3.5,t*.93)*.5;float clear=clamp(d.z,0.,1.);vec2 at=cover(uv+d.xy*.72);vec4 crisp=texture2D(tex,at);vec4 soft=texture2D(blurTex,at);float mist=clamp(fog/2.,0.,1.)*(1.-clear);vec3 col=mix(crisp.rgb,soft.rgb,mist);float grain=(hash(gl_FragCoord.xy)-.5)*.006*mist;gl_FragColor=vec4(col+grain,1.);}";

export function startRainGlass(canvas: HTMLCanvasElement, image: HTMLImageElement, softImage: HTMLImageElement): () => void {
  const gl = canvas.getContext("webgl", { alpha: false, antialias: false, powerPreference: "low-power" });
  if (!gl) return () => {};
  let frame = 0, last = 0, stamp = 0, elapsed = 18, stopped = false;
  const shaders: WebGLShader[] = [], textures: WebGLTexture[] = [];
  let program: WebGLProgram | null = null, buffer: WebGLBuffer | null = null;
  const hide = () => { canvas.style.opacity = "0"; };
  const cleanup = () => {
    stopped = true;
    cancelAnimationFrame(frame);
    document.removeEventListener("visibilitychange", visibility);
    canvas.removeEventListener("webglcontextlost", lost);
    textures.forEach(t => gl.deleteTexture(t)); shaders.forEach(s => gl.deleteShader(s));
    if (buffer) gl.deleteBuffer(buffer);
    if (program) gl.deleteProgram(program);
    hide();
  };
  function visibility() { last = 0; if (document.hidden) { cancelAnimationFrame(frame); frame = 0; } else if (!stopped && !frame) frame = requestAnimationFrame(draw); }
  function lost(event: Event) { event.preventDefault(); cleanup(); }
  let resolution: WebGLUniformLocation | null = null, clock: WebGLUniformLocation | null = null;
  function draw(now: number) {
    frame = 0;
    if (stopped || document.hidden) return;
    frame = requestAnimationFrame(draw);
    if (now - stamp < 32) return;
    stamp = now;
    elapsed += last ? Math.min((now - last) / 1000, .1) : 0; last = now;
    const box = canvas.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const width = Math.max(1, Math.round(box.width * dpr)), height = Math.max(1, Math.round(box.height * dpr));
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; gl!.viewport(0, 0, width, height); }
    gl!.uniform2f(resolution, width, height); gl!.uniform1f(clock, elapsed);
    gl!.drawArrays(gl!.TRIANGLES, 0, 6);
    canvas.style.opacity = "1";
  }
  try {
    const compile = (type: number, source: string) => { const s = gl.createShader(type); if (!s) throw new Error("Shader allocation failed"); shaders.push(s); gl.shaderSource(s, source); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error("Rain shader compilation failed"); return s; };
    program = gl.createProgram(); if (!program) throw new Error("Program allocation failed");
    gl.attachShader(program, compile(gl.VERTEX_SHADER, VERTEX)); gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAGMENT)); gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error("Rain program linking failed");
    gl.useProgram(program); buffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,1,-1,-1,1,-1,1,1,-1,1,1]), gl.STATIC_DRAW);
    const attribute = gl.getAttribLocation(program, "p"); gl.enableVertexAttribArray(attribute); gl.vertexAttribPointer(attribute, 2, gl.FLOAT, false, 0, 0);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    [image, softImage].forEach((source, index) => { const t = gl.createTexture(); if (!t) throw new Error("Texture allocation failed"); textures.push(t); gl.activeTexture(gl.TEXTURE0 + index); gl.bindTexture(gl.TEXTURE_2D, t); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source); gl.uniform1i(gl.getUniformLocation(program!, index ? "blurTex" : "tex"), index); });
    gl.uniform2f(gl.getUniformLocation(program, "imageSize"), image.naturalWidth, image.naturalHeight);
    gl.uniform1f(gl.getUniformLocation(program, "fog"), .6); gl.uniform1f(gl.getUniformLocation(program, "heavy"), 0);
    resolution = gl.getUniformLocation(program, "res"); clock = gl.getUniformLocation(program, "time");
    document.addEventListener("visibilitychange", visibility); canvas.addEventListener("webglcontextlost", lost);
    frame = requestAnimationFrame(draw);
  } catch { cleanup(); }
  return cleanup;
}