const clamp = (n: number) => Math.min(1, Math.max(0, n))

// A single pass draws the backlit smoke, occluding disc and radial motion.
// The original home video continues playing underneath the transparent areas.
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
uniform float clock, loadAmount, impact, pixel;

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
  // Coordinates are in eclipse radii and positive y points up.
  vec2 p = (uv-vec2(.5,bounds.z))*bounds.xy;
  float t = clock*.14;
  float arrive = smoothstep(0.,1.26,clock);
  float charge = smoothstep(.0,.39,impact);
  float rush = smoothstep(.31,1.,impact);
  float tunnel = smoothstep(.30,.59,impact)*(1.-smoothstep(.78,1.,impact));
  float uncover = smoothstep(.54,.94,impact);
  float radius = 1. + .34*(1.-arrive) - .115*charge + rush*rush*max(2.7,.68*length(bounds.xy));
  p -= pointer*.056*(1.-charge);
  float r = max(length(p),.0001);
  vec2 dir = p/r;
  float edge = r-radius;
  float outside = smoothstep(-pixel,pixel,edge);
  float a = .83 + .215*sin(t*1.35) - .3*pointer.x + .14*pointer.y
            + (1.-arrive)*1.55 - .9*charge;
  vec2 sun = vec2(cos(a),sin(a));
  float facing = dot(sun,dir);
  float arc = pow(max(facing,0.),5.);
  float bounce = pow(max(-facing,0.),8.);
  float exposure = (.28+.72*smoothstep(.0,.72,clock))*(.72+.28*loadAmount);

  // A wind-sheared pair of plumes. Three scales of domain warping break
  // the contours into billows, folds and long, torn filaments.
  vec2 q = p - dir*(radius-1.)*.79 - pointer*.135;
  vec2 tangent = vec2(-dir.y,dir.x);
  vec2 wind = vec2(.47,-.89)*t;
  vec2 low = curl(q*1.56 + wind + tangent*(.15+.12*sin(t)));
  vec2 mid = curl(q*3.37 + 1.26*low - .47*wind);
  vec2 fine = curl(q*8.27 + 1.79*mid + 1.51*low + .25*wind);
  float mass = .52*low.x + .32*mid.y + .20*fine.x;
  float folds = .41*low.y + .39*mid.x + .27*fine.y;
  float wisp = smoothstep(-.23,.62,mass+.33*folds);
  float threads = bell((mass-.22+.07*fine.y)*8.);
  float side = bell((q.y-.43*q.x-.34*low.y-.19*mid.x)*1.63);
  float plume = bell((edge-.33*folds-.21)*1.31);
  float cloud = (.075+.65*wisp+.12*threads)*(.53*plume+.67*side);
  cloud += .13*bell((edge+.27*mass-.11)*4.)*(1.+folds);
  float body = cloud*(.6+arc*.77+bounce*.61)*(.7+.34*mid.y);
  float falloff = exp(-.27*max(0.,abs(p.x)-1.4));
  float vapor = max(0.,body)*falloff;

  // The black disc blocks the gas. Wisps break across its rim at grazing angles.
  float light = (.09+.22*arc+.14*bounce)*exp(-max(edge,0.)*3.8);
  light += vapor;
  float crescent = .038+.61*arc+.29*bounce+.07*(.5+.5*dir.y);
  float rim = bell(edge/(.003+pixel+.008*arc));
  float air = exp(-abs(edge)*29.);
  float flare = crescent*(rim*2.25+air*.92);
  flare += (.44*arc+.25*bounce+.025)*exp(-abs(edge)*7.3);
  float darkFace = .008 + .012*mass + (.055*arc+.032*bounce)*pow(min(r/radius,1.),5.);
  float fringe = smoothstep(-.24,.14,edge+.19*mass+.085*fine.y);
  light = mix(max(.0,darkFace),light,outside) + flare + .13*fringe*(1.-outside)*wisp;

  // Diamond at the sun's limb, with a narrow horizontal diffraction streak.
  vec2 glint = p-sun*radius;
  float star = .94*bell(length(glint)*15.)+.36*bell(length(glint)*4.1);
  star += .67*bell(glint.y/(pixel+.004))*exp(-abs(glint.x)*4.);
  star += .22*bell(glint.x/(pixel+.003))*exp(-abs(glint.y)*11.);
  light += star;
  float mask = bell(p.y*3.85)*(1.-smoothstep(1.94,2.96,abs(p.x)));
  light *= 1.-.88*mask*(1.-charge);
  light *= exposure;
  // A soft strip above and below the horizon lets the background show through.
  float alpha = mix(1.,.26+.36*mask,outside);

  if (impact > 0.) {
    // Perspective streaks have independent lengths and speeds. They start
    // behind the limb and overtake the viewer as the camera enters the umbra.
    float lane = atan(p.y,p.x)*46.;
    vec4 speed = texture2D(field,(vec2(floor(lane),92.)+.5)/256.);
    float along = fract(speed.r + impact*(.86+speed.g*.76));
    float travel = .46+along*along*5.7;
    float streak = bell((r-travel)/(.07+along*.6))*bell((fract(lane)-.5)*9.);
    light += tunnel*(streak*(.18+speed.b)+.24*plume+.35*air);
    light += bell((impact-.49)*11.)*(.55*bell(r*1.13)+.11);
    alpha = mix(alpha,1.,tunnel*.72);
    float windowRadius = radius*smoothstep(.54,.95,impact);
    float hole = (1.-smoothstep(-.22,.25,r-windowRadius+mass*.24))*smoothstep(.54,.64,impact);
    light *= 1.-hole;
    alpha *= 1.-max(hole,uncover*.85);
  }

  light = clamp(light,0.,1.);
  gl_FragColor = vec4(vec3(light),max(light,alpha));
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
  const progress = u('loadAmount'), launch = u('impact'), pixel = u('pixel')
  return {
    resize(w:number,h:number,axis:number,radius:number) {
      gl.viewport(0,0,canvas.width,canvas.height)
      gl.uniform3f(bounds,w/radius,h/radius,1-axis/h)
      gl.uniform1f(pixel,w/(canvas.width*radius))
    },
    draw(time:number,x:number,y:number,loaded:number,impact:number) {
      if (gl.isContextLost()) return
      gl.uniform1f(clock,time)
      gl.uniform2f(pointer,x,y)
      gl.uniform1f(progress,loaded)
      gl.uniform1f(launch,impact)
      gl.drawArrays(gl.TRIANGLES,0,3)
    },
    destroy() {
      gl.deleteTexture(texture)
      gl.deleteBuffer(triangle)
      gl.deleteProgram(program)
    },
  }
}

export function createSoundscape(canvas: HTMLCanvasElement, disc: HTMLDivElement) {
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
  const fog = makeFog(canvas)
  if (!fog) return { progress() {}, launch() {}, destroy() {} }
  let unavailable = false
  const start = performance.now()
  let frame = 0, last = 0, leaving = 0
  let w = 0, h = 0, sparse = false
  let px = 0, py = 0, targetX = 0, targetY = 0
  let progress = 0, goal = 0
  let lastTick = 0, slow = 0

  function resize() {
    const radius = disc.clientWidth/2
    const axis = disc.offsetTop + disc.offsetHeight/2
    w = canvas.clientWidth
    h = canvas.clientHeight
    if (!w || !h || !radius || unavailable || !fog) return
    const res = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt((sparse ? 470000 : 1460000)/(w*h)))
    canvas.width = Math.round(w*res)
    canvas.height = Math.round(h*res)
    fog.resize(w,h,axis,radius)
    draw(performance.now())
  }

  function draw(now: number) {
    if (unavailable || !fog) return
    const rest = motion.matches
    const damp = 1-Math.exp(-Math.min(.09,Math.max(0,(now-last)*.001))*5.8)
    last = now
    px += (targetX-px)*damp
    py += (targetY-py)*damp
    progress += (goal-progress)*damp
    const elapsed = leaving && !rest ? now-leaving : 0
    fog.draw(rest ? 2 : (now-start)*.001,rest ? 0 : px,rest ? 0 : py,rest ? 1 : progress,clamp(elapsed/1180))
    if (!disc.dataset.rendered) disc.dataset.rendered = 'true'
  }

  function tick(now: number) {
    if (document.hidden || motion.matches) return
    if (lastTick && now-lastTick>26) slow++
    else slow = Math.max(0,slow-1)
    lastTick = now
    if (slow>14 && !sparse) { sparse = true; resize() }
    if (now-last >= (sparse ? 48 : 30) || leaving) draw(now)
    frame = requestAnimationFrame(tick)
  }
  function resume() {
    cancelAnimationFrame(frame)
    lastTick = 0
    if (unavailable || document.hidden) return
    if (motion.matches) draw(performance.now())
    else frame = requestAnimationFrame(tick)
  }
  function pointer(e: PointerEvent) {
    if (motion.matches || !w || !h || leaving) return
    targetX = (e.clientX/w)*2-1
    targetY = 1-(e.clientY/h)*2
  }
  function reset() { targetX = targetY = 0 }
  function lost() {
    unavailable = true
    cancelAnimationFrame(frame)
    delete disc.dataset.rendered
  }
  resize()
  resume()
  window.addEventListener('resize',resize)
  window.addEventListener('pointermove',pointer)
  document.documentElement.addEventListener('pointerleave',reset)
  document.addEventListener('visibilitychange',resume)
  motion.addEventListener('change',resume)
  canvas.addEventListener('webglcontextlost',lost)
  return {
    progress(value:number) { goal = value },
    launch() { leaving = performance.now(); reset() },
    destroy() {
      lost()
      window.removeEventListener('resize',resize)
      window.removeEventListener('pointermove',pointer)
      document.documentElement.removeEventListener('pointerleave',reset)
      document.removeEventListener('visibilitychange',resume)
      motion.removeEventListener('change',resume)
      canvas.removeEventListener('webglcontextlost',lost)
      fog?.destroy()
    },
  }
}
