import { makeMark } from './chromeMark'

const clamp = (n: number) => Math.min(1, Math.max(0, n))
const smooth = (n: number) => clamp(n)**2 * (3-2*clamp(n))

// A single monochrome layer over the home's real, continuously playing smoke.
// A tiny repeating noise texture supplies the eddies, no extra movie or models.
const vertex = `
attribute vec2 xy;
varying vec2 uv;
void main() {
  uv = xy * .5 + .5;
  gl_Position = vec4(xy,0.,1.);
}`

const fragment = `
precision highp float;
varying vec2 uv;
uniform sampler2D field;
uniform vec3 bounds;
uniform vec2 pointer;
uniform float clock, loadAmount, impact, energy;

vec2 noiseAt(vec2 p) {
  vec2 f = fract(p);
  return texture2D(field, (floor(p)+f*f*(3.-2.*f)+.5)/256.).rg-.5;
}
const mat2 turn = mat2(.8,.6,-.6,.8);
vec2 curl(vec2 p) {
  vec2 a = noiseAt(p);
  p = turn*p*2.07 + 13.1;
  a += .52*noiseAt(p);
  p = turn*p*2.02 + 5.1;
  a += .26*noiseAt(p);
  p = turn*p*2.13;
  return a + .135*noiseAt(p) + .065*noiseAt(turn*p*2.1);
}
float bell(float d) { return exp(-d*d); }

void main() {
  // Coordinates in badge widths keep the ring the same size around JK on phones.
  vec2 p = (uv - vec2(.5,bounds.z)) * bounds.xy;
  float r = max(.0001,length(p));
  vec2 dir = p/r;
  float t = clock*.21;
  float inhale = smoothstep(0.,.38,impact);
  float blow = smoothstep(.32,1.,impact);
  float lift = smoothstep(.0,1.1,clock);
  float radius = .73 + .046*sin(t*2.) + .20*(1.-lift) - .29*inhale
               + blow*max(2.,length(bounds.xy)*.5);
  float sway = .24*sin(p.x*1.65+t*.83) + .09*cos(p.x*3.1-t);

  // Distort the flow twice. Low frequencies roll, fine curls shear across
  // their edges. Advection reverses when the burst travels through the fog.
  vec2 q = p - .085*pointer - dir*blow*1.72;
  q.y -= sway*.64;
  vec2 wind = vec2(.42,-.72)*t;
  vec2 roll = curl(q*1.55 + wind);
  vec2 smoke = curl(3.1*q + 1.15*roll - .45*wind);
  vec2 folds = curl(q*6.7 + 1.9*smoke + 1.75*roll + .3*wind);
  float density = .46*roll.x + .31*smoke.x + .23*folds.y;
  float crest = r - radius + .42*density + .12*roll.y;
  float edge = bell(crest*8.);
  float rim = bell((crest+.035*folds.x)*29.);
  float plume = bell(crest*2.85);
  float plumeLight = clamp(.47+.84*smoke.y+.46*folds.x,0.,1.);
  float rays = .24+.76*pow(abs(dot(dir,vec2(.891,.454))),3.);
  float side = smoothstep(.25,.92,abs(p.x));
  float vapor = bell((q.y-.26*roll.y-.13*smoke.x)*2.2)*side;
  float mist = smoothstep(-.27,.61,density+.21*folds.y);
  float light = (plume*.39+edge*.61+rim*.51)*plumeLight*rays
              + vapor*(mist*.61+.055) + .09*plume*mist;
  // Fine floating ash picks up the same light as the vapour.
  vec2 grid = (p+vec2(-.010,-.028)*clock - pointer*.017-dir*blow*.8)*28.;
  vec4 seed = texture2D(field,(floor(grid)+.5)/256.);
  float mote = bell(length(fract(grid)-.5-(seed.rg-.5)*.72)*9.);
  light += mote*step(.962,seed.a)*(.16+.47*abs(sin(seed.b*34.+t*4.)));
  float dark = smoothstep(-.93,-.31,p.y+.29*abs(p.x));
  float beam = bell(p.y*165.)*exp(-abs(p.x)*1.26)*(.20+.12*sin(t*2.));
  light = (light*dark+beam)*(.58+.42*loadAmount)*energy;
  // Keep moving highlights clear of the wordmark until the text has faded.
  float title = (1.-smoothstep(.53,.96,abs(p.x))) * smoothstep(.23,.45,-p.y);
  light *= 1.-.91*title*(1.-inhale);
  light += (rim*.52+plume*.31+edge*.62)*inhale*(1.-blow)*(.65+mist);
  light += bell(r*1.95)*bell((impact-.42)*12.)*.67;
  float alpha = clamp(light*(.2+.8*lift),0.,1.);
  gl_FragColor = vec4(vec3(alpha),alpha);
}`

function makeFog(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl', { antialias:false, depth:false, powerPreference:'low-power' })
  if (!gl) return null
  const program = gl.createProgram()
  if (!program) return null
  for (const [kind,src] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]] as const) {
    const shader = gl.createShader(kind)
    if (!shader) { gl.deleteProgram(program); return null }
    gl.shaderSource(shader,src)
    gl.compileShader(shader)
    gl.attachShader(program,shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program,gl.LINK_STATUS)) { gl.deleteProgram(program); return null }
  gl.useProgram(program)
  const triangle = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER,triangle)
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW)
  const xy = gl.getAttribLocation(program,'xy')
  gl.enableVertexAttribArray(xy)
  gl.vertexAttribPointer(xy,2,gl.FLOAT,false,0,0)
  const texture = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D,texture)
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR)
  const noise = new Uint8Array(256*256*4)
  let seed = 719
  for(let i=0;i<noise.length;i++) {
    seed = (Math.imul(1664525,seed) + 1013904223) >>> 0
    noise[i] = seed >>> 24
  }
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,256,256,0,gl.RGBA,gl.UNSIGNED_BYTE,noise)
  const u = (name: string) => gl.getUniformLocation(program,name)
  const bounds = u('bounds'), pointer = u('pointer'), clock = u('clock')
  const progress = u('loadAmount'), launch = u('impact'), energy = u('energy')
  return {
    resize(w:number,h:number,axis:number,side:number) {
      gl.viewport(0,0,canvas.width,canvas.height)
      gl.uniform3f(bounds,w/side,h/side,1-axis/h)
    },
    draw(time:number,x:number,y:number,loaded:number,impact:number,power:number) {
      if (gl.isContextLost()) return
      gl.uniform1f(clock,time)
      gl.uniform2f(pointer,x,-y)
      gl.uniform1f(progress,loaded)
      gl.uniform1f(launch,impact)
      gl.uniform1f(energy,power)
      gl.drawArrays(gl.TRIANGLES,0,3)
    },
    destroy() {
      gl.deleteTexture(texture)
      gl.deleteBuffer(triangle)
      gl.deleteProgram(program)
    },
  }
}

export function createSoundscape(canvas: HTMLCanvasElement, badge: HTMLCanvasElement) {
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
  const mark = makeMark(badge)
  const fog = makeFog(canvas)
  const start = performance.now()
  let frame = 0, last = 0, lastFog = 0, leaving = 0
  let w = 0, h = 0, sparse = false
  let px = 0, py = 0, targetX = 0, targetY = 0
  let progress = 0, goal = 0, quiet = 0, muted = false
  let lastTick = 0, slow = 0

  function resize() {
    const box = badge.getBoundingClientRect()
    const side = badge.clientWidth
    const axis = box.top + box.height/2 - canvas.getBoundingClientRect().top
    w = canvas.clientWidth
    h = canvas.clientHeight
    if (!w || !h || !side) return
    const dpr = Math.min(window.devicePixelRatio || 1.0, 2)
    // Fog has a separate, bounded resolution. Text and chrome stay sharp.
    const res = Math.min(dpr, Math.sqrt((sparse ? 290000 : 990000)/(w*h)))
    canvas.width = Math.round(w*res)
    canvas.height = Math.round(h*res)
    fog?.resize(w,h,axis,side)
    badge.width = badge.height = Math.min(900,Math.round(side*Math.max(1.5,dpr)))
    lastFog = 0
    if (motion.matches) draw(performance.now())
  }

  function draw(now: number) {
    const rest = motion.matches
    const t = rest ? 2 : (now-start)*.001
    const damp = 1-Math.exp(-Math.min(.09,(now-last)*.001)*5.8)
    last = now
    px += (targetX-px)*damp
    py += (targetY-py)*damp
    progress += (goal-progress)*damp
    quiet += (Number(muted)-quiet)*damp
    const elapsed = leaving && !rest ? now-leaving : 0
    const open = smooth(t/1.05)
    const charge = smooth(elapsed/310)
    const spin = smooth((elapsed-275)/385)
    const yaw = -.15+Math.sin(t*.77)*.135+px*.31-(1-open)*1.55+spin*1.85
    const pitch = -.10+Math.cos(t*.62)*.072-py*.18
    mark?.draw(yaw,pitch,-.11+.12*Math.sin(t*1.17)+.17*px-(1-open)*1.1+charge*.48)
    if (rest || leaving || !lastFog || now-lastFog >= (sparse ? 48 : 30)) {
      lastFog = now
      fog?.draw(t,px,py,rest ? 1 : progress,clamp(elapsed/1120),1-.10*quiet)
    }
  }

  function tick(now: number) {
    if (document.hidden || motion.matches) return
    if (lastTick && now-lastTick>26) slow++
    else slow = Math.max(0,slow-1)
    lastTick = now
    if (slow>14 && !sparse) { sparse = true; resize() }
    if (now-last >= (sparse ? 30 : 15) || leaving) draw(now)
    frame = requestAnimationFrame(tick)
  }
  function resume() {
    cancelAnimationFrame(frame)
    lastTick = 0
    if (motion.matches) draw(performance.now())
    else if (!document.hidden) frame = requestAnimationFrame(tick)
  }
  function pointer(e: PointerEvent) {
    if (motion.matches || !w || !h || leaving) return
    targetX = (e.clientX/w)*2-1
    targetY = (e.clientY/h)*2-1
  }
  function reset() { targetX = targetY = 0 }
  resize()
  resume()
  window.addEventListener('resize',resize)
  window.addEventListener('pointermove',pointer)
  document.documentElement.addEventListener('pointerleave',reset)
  document.addEventListener('visibilitychange',resume)
  motion.addEventListener('change',resume)
  return {
    progress(value:number) { goal = value },
    mute(value:boolean) { muted = value },
    launch() { leaving = performance.now(); reset() },
    destroy() {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize',resize)
      window.removeEventListener('pointermove',pointer)
      document.documentElement.removeEventListener('pointerleave',reset)
      document.removeEventListener('visibilitychange',resume)
      motion.removeEventListener('change',resume)
      fog?.destroy()
      mark?.destroy()
    },
  }
}
