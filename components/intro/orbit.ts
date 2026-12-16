// A twisted sheet of filaments, projected around the eclipse. Each filament
// is a triangle strip, so line width is independent of WebGL lineWidth support.
const vertex = `
precision highp float;
attribute vec4 samplePoint;
uniform vec3 bounds;
uniform vec4 motion;
uniform vec4 gaze;
uniform vec3 metrics;
varying mediump vec4 ink;
const float TAU = 6.283185307;

vec3 project(float u, float h) {
  float t = motion.x;
  float unfold = motion.y;
  float mode = motion.z;
  float launch = motion.w;
  float quiet = max(0.,-mode);
  float music = max(0.,mode);
  float pull = smoothstep(.0,.31,launch);
  float dive = smoothstep(.29,1.,launch);
  float turn = t*.68 + 1.75*pull + 4.*dive;
  float wave = sin(3.*u - turn + .52*h);
  float twist = 2.*u - 1.42*turn + .26*wave;
  float breadth = (.195+.066*sin(turn + 2.*u) + .13*music)*(1.-quiet*.67);
  float strand = h*breadth;
  float radius = min(bounds.x*.49,2.28) + .16*wave + strand*cos(twist);
  float fold = .105*sin(2.*u-turn)+.066*wave+strand*sin(twist);
  fold += music*(.064*sin(13.*u-6.*turn+h)+.055*cos(8.*u+3.*turn));
  float z = sin(u)*radius;
  float pitch = .322+.09*sin(turn*.76)+.185*gaze.y;
  float lean = -.26+.19*cos(turn*.56)+gaze.x*.235;
  pitch += (1.-unfold)*.78+.82*dive;
  lean += (1.-unfold)*2.3 - pull*.57 - dive*1.74;
  vec2 pt = vec2(cos(u)*radius,fold - z*pitch);
  pt = mat2(cos(lean),sin(lean),-sin(lean),cos(lean))*pt;
  pt *= (1.-.19*pull + 2.55*dive*dive)/(1.-z*.076);
  pt += gaze.xy*.092*(1.-launch);
  // The pointer tugs neighbouring threads, then releases them with inertia.
  vec2 delta = gaze.zw-pt;
  float nearCursor = exp(-dot(delta,delta)*2.25);
  pt += delta*nearCursor*(.41+.13*h)*(1.-launch);
  return vec3(pt,z);
}

void main() {
  float u = samplePoint.x;
  float h = samplePoint.y;
  float side = samplePoint.z;
  float seed = samplePoint.w;
  vec3 p = project(u,h);
  vec2 tangent = project(u+.004,h).xy - p.xy;
  vec2 normal = vec2(-tangent.y,tangent.x)/max(.00001,length(tangent));
  float spin = motion.x + motion.w*4.;
  float shine = .5+.5*cos(3.*u - spin*1.6 - h*1.85);
  float spec = pow(shine,9.);
  float spark = pow(.5+.5*cos(u*2.+spin*2.4+h*.83),52.);
  float broad = step(.98,abs(h));
  float halfWidth = (.52 + .42*seed + .32*spec + broad*.48)*metrics.x;
  vec2 xy = p.xy + normal*side*halfWidth;
  gl_Position = vec4(xy*2./bounds.xy+vec2(0.,bounds.z*2.-1.),0.,1.);

  float fade = smoothstep(0.,.48,motion.x)*(1.-smoothstep(.53,.91,motion.w));
  float behind = smoothstep(-.07,.08,p.z);
  float depth = mix(smoothstep(metrics.y-.005,metrics.y+.008,length(p.xy)),1.,behind);
  float passing = smoothstep(0.,.12,pow(.5+.5*cos(u-spin*1.32+seed*.3),6.));
  float inkStrength = .105+.21*seed+.55*spec+.53*spark+.21*passing+.36*broad;
  float center = smoothstep(.075,.4,abs(p.y));
  float strength = inkStrength*(.32+.68*center)*(.48+.52*behind);
  float trace = smoothstep(.0,.05,metrics.z - (u/TAU)*.95);
  ink = vec4(side,clamp(strength,0.,1.)*depth*fade*trace,.57+.46*spec+.58*spark+.24*broad,seed);
}`

const fragment = `
precision mediump float;
varying vec4 ink;
void main() {
  float coverage = (1.-smoothstep(.18,1.,abs(ink.x)))*ink.y;
  gl_FragColor = vec4(vec3(min(ink.z,1.)*coverage),coverage);
}`

const SEGMENTS = 240
const LANES = 35

function ribbon() {
  const points: number[] = []
  for (let i = 0; i < LANES; i++) {
    const height = 2*i/(LANES-1)-1
    const seed = (i*.618034)%1
    // Two degenerate vertices join neighbouring strips without a diagonal.
    if (i) points.push(0,height,-1,seed)
    for (let k = 0; k <= SEGMENTS; k++) {
      const u = 2*Math.PI*k/SEGMENTS
      points.push(u,height,-1,seed, u,height,1,seed)
    }
    if (i+1 < LANES) points.push(Math.PI*2,height,1,seed)
  }
  return new Float32Array(points)
}

export function makeOrbit(gl: WebGLRenderingContext, compile: (vs: string, fs: string) => WebGLProgram | null) {
  const program = compile(vertex,fragment)
  if (!program) return null
  const buffer = gl.createBuffer()
  if (!buffer) { gl.deleteProgram(program); return null }
  const points = ribbon()
  gl.bindBuffer(gl.ARRAY_BUFFER,buffer)
  gl.bufferData(gl.ARRAY_BUFFER,points,gl.STATIC_DRAW)
  const sample = gl.getAttribLocation(program,'samplePoint')
  const u = (name: string) => gl.getUniformLocation(program,name)
  const bounds = u('bounds'), motion = u('motion'), gaze = u('gaze'), metrics = u('metrics')
  return {
    draw(width:number,height:number,axis:number,unit:number,now:number,px:number,py:number,
      tx:number,ty:number,progress:number,mode:number,launch:number) {
      if (launch > .92) return
      const eased = (n: number) => n*n*(3-2*n)
      const open = eased(Math.min(1,now/1.82))
      const radius = 1+.34*(1-eased(Math.min(1,now/1.26)))-.115*eased(Math.min(1,launch/.39))
      const trace = Math.min(1,now*.76, .38+.62*progress)
      gl.useProgram(program)
      gl.bindBuffer(gl.ARRAY_BUFFER,buffer)
      gl.enableVertexAttribArray(sample)
      gl.vertexAttribPointer(sample,4,gl.FLOAT,false,0,0)
      gl.uniform3f(bounds,width,height,axis)
      gl.uniform4f(motion,now,open,mode,launch)
      gl.uniform4f(gaze,px,py,tx,ty)
      gl.uniform3f(metrics,unit,radius,trace)
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA)
      gl.drawArrays(gl.TRIANGLE_STRIP,0,points.length/4)
      gl.disable(gl.BLEND)
      gl.disableVertexAttribArray(sample)
    },
    destroy() {
      gl.deleteBuffer(buffer)
      gl.deleteProgram(program)
    },
  }
}
