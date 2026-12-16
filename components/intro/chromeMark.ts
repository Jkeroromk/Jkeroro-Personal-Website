// Outline from /jk-logo.svg. Keep the bevel and the extrusion in logo units.
const outline = [
  [4,4],[98,4],[98,22],[66,22],[66,42],[82,26],[98,26],[98,34],
  [74,58],[98,82],[98,92],[84,92],[66,74],[66,92],[14,92],
  [4,82],[4,54],[22,54],[22,74],[48,74],[48,22],[4,22],
]

const vertex = `
attribute vec3 point;
attribute vec3 normal;
uniform vec2 angle;
varying vec3 vN;
varying vec3 vP;
varying vec3 local;
void main() {
  vec2 c = cos(angle), s = sin(angle);
  mat3 turn = mat3(c.x, 0., -s.x, 0.,1.,0., s.x,0.,c.x);
  mat3 lift = mat3(1.,0.,0., 0.,c.y,s.y, 0.,-s.y,c.y);
  local = point;
  vP = lift * turn * point;
  vN = lift * turn * normal;
  gl_Position = vec4(vP.xy / 64., -vP.z/100., 1.-vP.z/410.);
}`

// A moving studio light rig reflected in the curved faces. No HDR download.
const fragment = `
precision highp float;
varying vec3 vN;
varying vec3 vP;
varying vec3 local;
uniform float light;
float strip(float x, float width, float feather) {
  return 1. - smoothstep(width, width + feather, abs(x));
}
void main() {
  vec3 n = normalize(vN);
  vec2 p = local.xy / 50.;
  n.xy += (p * .092 + vec2(sin(p.y*3.+p.x)*.033, cos(p.x*3.+p.y)*.042)) * abs(n.z);
  vec3 v = normalize(vec3(0.,0.,320.) - vP);
  n = normalize(n);
  vec3 r = reflect(-v, n);
  float h = r.y + .29*r.x + .12*r.x*r.x + light;
  vec3 ice = vec3(.54,.76,1.);
  vec3 metal = vec3(.073,.091,.13) + ice*.13*(.5+.5*r.y);
  metal += vec3(.64,.68,.72) * smoothstep(.04,.33,h);
  metal += vec3(.36) * strip(h-.31,.014,.16);
  metal += ice*.46 * strip(h-.055,.007,.055);
  metal += vec3(.91,.95,1.) * strip(h+.20,.018,.17);
  metal += ice*.42 * strip(h+.38,.0,.10);
  metal += ice*.83 * strip(h+.72,.06,.22);
  metal += vec3(.95,.97,1.) * strip(r.x-.41*r.y-.78,.015,.16);
  metal += vec3(.87,.94,1.) * strip(r.x+.25*r.y+.69,.012,.06);
  metal *= .70 + .30 * abs(n.z);
  metal += vec3(.28,.34,.4) * pow(max(0.,1.-abs(dot(n,v))), 3.);
  metal += .023 * (fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.0671,.00584))))-.5);
  gl_FragColor = vec4(metal,1.);
}`

// Each straight edge sweeps a quarter circle onto the face. Adjacent strips
// meet on the angle bisector, so even the K's inside corners stay sharp.
function makeMesh() {
  const count = outline.length
  const sides = outline.map(([x, y], i) => {
    const [u, v] = outline[(i+1)%count]
    const size = Math.hypot(u-x, v-y)
    return [(v-y)/size, (x-u)/size]
  })
  const ring = (inset: number, z: number) => outline.map(([x, y], i) => {
    const [a,b] = sides[i], [c,d] = sides[(i+count-1)%count]
    const m = inset/(1+a*c+b*d)
    return [x-51-m*(a+c), 48-y+m*(b+d), z]
  })
  const mesh: number[] = []
  const bevel = 1.65, depth = 6.5
  const rim = (a: number, sign: number) =>
    ring(bevel*(1-Math.cos(a)), sign*(depth-bevel+bevel*Math.sin(a)))
  function band(inner: number[][], outer: number[][], a: number, b: number, sign: number) {
    for (let i=0;i<count;i++) {
      const next = (i+1)%count
      const [nx,ny] = sides[i]
      const normal = (t:number) => [nx*Math.cos(t), -ny*Math.cos(t), sign*Math.sin(t)]
      const n = normal(a), m = normal(b)
      mesh.push(...inner[i],...n,...outer[i],...m,...outer[next],...m,
        ...inner[i],...n,...outer[next],...m,...inner[next],...n)
    }
  }
  band(rim(0,1),rim(0,-1),0,0,1)
  for (const sign of [1,-1]) {
    for (let j=0;j<6;j++) {
      const a = j*Math.PI/12, b = (j+1)*Math.PI/12
      band(rim(a,sign),rim(b,sign),a,b,sign)
    }
    const points = ring(bevel,sign*depth)
    // Clip convex ears of the clockwise outline for the two flat faces.
    const cross = (a:number[],b:number[],c:number[]) =>
      (b[0]-a[0])*(c[1]-a[1]) - (b[1]-a[1])*(c[0]-a[0])
    while (points.length >= 3) {
      const k = points.findIndex((b,i) => {
        const a = points[(i+points.length-1)%points.length], c = points[(i+1)%points.length]
        return cross(a,b,c) < 0 && !points.some(p => p!==a && p!==b && p!==c &&
          cross(a,b,p)<=0 && cross(b,c,p)<=0 && cross(c,a,p)<=0)
      })
      if (k < 0) break
      const size = points.length
      for (const i of [(k+size-1)%size,k,(k+1)%size]) mesh.push(...points[i],0,0,sign)
      points.splice(k,1)
    }
  }
  return new Float32Array(mesh)
}

export function makeMark(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl', { alpha: true, antialias: true, powerPreference: 'low-power' })
  if (!gl) return null
  const program = gl.createProgram()
  if (!program) return null
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex],[gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type)
    if (!shader) { gl.deleteProgram(program); return null }
    gl.shaderSource(shader,source)
    gl.compileShader(shader)
    gl.attachShader(program,shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program,gl.LINK_STATUS)) { gl.deleteProgram(program); return null }
  gl.useProgram(program)
  const buffer = gl.createBuffer()
  const mesh = makeMesh()
  gl.bindBuffer(gl.ARRAY_BUFFER,buffer)
  gl.bufferData(gl.ARRAY_BUFFER,mesh,gl.STATIC_DRAW)
  for (const [name,offset] of [['point',0], ['normal',12]] as const) {
    const attr = gl.getAttribLocation(program,name)
    gl.enableVertexAttribArray(attr)
    gl.vertexAttribPointer(attr,3,gl.FLOAT,false,24,offset)
  }
  gl.enable(gl.DEPTH_TEST)
  const angle = gl.getUniformLocation(program,'angle')
  const light = gl.getUniformLocation(program,'light')
  const lost = () => { delete canvas.dataset.rendered }
  canvas.addEventListener('webglcontextlost',lost)
  return {
    draw(yaw:number, pitch:number, sweep:number) {
      if (gl.isContextLost()) return
      gl.viewport(0,0,canvas.width,canvas.height)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      gl.uniform2f(angle,yaw,pitch)
      gl.uniform1f(light,sweep)
      gl.drawArrays(gl.TRIANGLES,0,mesh.length/6)
      if (!canvas.dataset.rendered) canvas.dataset.rendered = 'true'
    },
    destroy() {
      lost()
      canvas.removeEventListener('webglcontextlost',lost)
      gl.deleteBuffer(buffer)
      gl.deleteProgram(program)
    },
  }
}
