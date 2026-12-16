import { makeMark } from './chromeMark'

const clamp = (n: number) => Math.min(1, Math.max(0, n))
const smooth = (n: number) => clamp(n)**2 * (3-2*clamp(n))
const { sin, cos, abs, exp } = Math

/** The ribbons and the mark share the same optical centre and clock. */
export function createSoundscape(canvas: HTMLCanvasElement, badge: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d')
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
  const mark = makeMark(badge)
  const start = performance.now()
  let frame = 0, last = 0, leaving = 0
  let w = 0, h = 0, axis = 0, dpr = 1, amplitude = 0, sparse = false
  let px = 0, py = 0, targetX = 0, targetY = 0, reach = 0, over = false
  let progress = 0, goal = 0, quiet = 0, muted = false
  let lastTick = 0, slow = 0
  const halo = document.createElement('canvas')
  const soft = halo.getContext('2d')
  const dust = Array.from({ length: 460 }, (_,i) => {
    const rand = (k:number) => Math.abs((sin(i*48.117+k*93.261)*6419.63)%1)
    return { x: rand(1), y: rand(2), depth: rand(3), t: rand(4)*6.28 }
  })

  function resize() {
    const box = badge.getBoundingClientRect()
    const side = badge.clientWidth
    axis = box.top + box.height/2 - canvas.getBoundingClientRect().top
    w = canvas.clientWidth
    h = canvas.clientHeight
    if (!w || !h) return
    dpr = Math.min(sparse ? 1 : 2, window.devicePixelRatio || 1, Math.sqrt(3250000/(w*h)))
    canvas.width = Math.round(w*dpr)
    canvas.height = Math.round(h*dpr)
    ctx?.setTransform(dpr,0,0,dpr,0,0)
    halo.width = Math.ceil(w/6)
    halo.height = Math.ceil(h/6)
    soft?.setTransform(1/6,0,0,1/6,0,0)
    badge.width = badge.height = Math.min(900,Math.round(side*Math.max(1.5,dpr)))
    amplitude = Math.min(h*.255, w*.27)
    if (motion.matches) draw(performance.now())
  }

  function draw(now: number) {
    const rest = motion.matches
    const t = rest ? 2 : (now-start)*.001
    const dt = Math.min(.09,(now-last)*.001)
    last = now
    const damp = 1-exp(-dt*5.8)
    px += (targetX-px)*damp
    py += (targetY-py)*damp
    reach += (Number(over)-reach)*damp
    progress += (goal-progress)*damp
    quiet += (Number(muted)-quiet)*damp
    const open = smooth(t/1.16)
    const launch = leaving && !rest ? clamp((now-leaving)/660) : 0
    const charge = smooth(launch/.48)
    const burst = smooth((launch-.41)/.59)
    const a = sin(t*.77)
    const yaw = -.16 + a*.135 + px*.31 - (1-open)*1.55 + burst*1.85
    const pitch = -.10 + cos(t*.62)*.072 - py*.18
    mark?.draw(yaw,pitch, -.11+.12*sin(t*1.17)+.17*px-(1-open)*1.1+charge*.48)
    if (!ctx || !soft || !w || !h) return
    ctx.clearRect(0,0,w,h)
    soft.clearRect(0,0,w,h)
    ctx.globalCompositeOperation = 'lighter'
    const power = (.79+.21*progress-.18*quiet) * (.22+.78*open)
    const time = t*.72+charge*.95
    const amp = amplitude*power*(1-charge*.94+burst*1.7)
    const wide = w>h*2.5 ? 1.35 : 1
    const focus = px*.5+.5

    // Fine dust suspended above the crests. A press sends it out along the wave.
    ctx.fillStyle = '#afd6ff'
    for (const p of dust) {
      const x = .5+(p.x-.5)*(1+burst*2)+.009*sin(time*.4+p.t)+px*.012*p.depth
      const y = axis+(p.y-.5)*h*.98 + sin(p.t+time*.6)*18 + py*14*p.depth
      const fade = Math.max(.04,1-abs(y-axis)/(.52*h))
      const size = .36+1.18*p.depth**4
      ctx.globalAlpha = fade*(.31+.25*sin(p.t+t*1.35))*(.44+.55*open)
      ctx.fillRect(w*x,y,size,size)
    }

    // Several folds of the same point grid. Depth changes both the phase
    // and the pitch, so dots crowd together and brighten at grazing angles.
    const cols = Math.ceil(Math.min(620,w/(sparse ? 5.4 : 3.55)))
    const rows = sparse ? 32 : 55
    for (let layer=0;layer<2;layer++) {
      const main = layer===0
      const n = main ? rows : Math.floor(rows*.62)
      const gradient = ctx.createLinearGradient(0,0,w,0)
      gradient.addColorStop(0,main?'#457fff':'#536aca')
      gradient.addColorStop(.17,main?'#b4c8ff':'#9d77ff')
      gradient.addColorStop(.38,main?'#728cfc':'#84cfff')
      gradient.addColorStop(.55,'#99d2ff')
      gradient.addColorStop(.81,main?'#b9f5ff':'#62a2ff')
      gradient.addColorStop(1,main?'#328fff':'#7778ff')
      ctx.fillStyle = ctx.strokeStyle = soft.strokeStyle = gradient
      for (let row=0;row<n;row++) {
        const z = row/(n-1)
        const phase = time*.46 + 3*z
        const lane = main ? .55+.45*sin(z*3.14) : .47
        const trail = row%3===0
        const haze = row%6===0
        if (trail) ctx.beginPath()
        if (haze) soft.beginPath()
        const size = (main ? .84 : .61)+z*z*.95
        for (let j=-2;j<=cols+2;j++) {
          const u = (j+.6*sin(z*7+time*.63)+.52*z)/cols
          const x = 2*u-1
          const side = abs(x)
          const fan = smooth((side-.035)/.59)
          const b = x*wide
          const swell = main ?
            .46*sin(b*6.2-phase+.64)+.27*sin(b*9.5+phase*.63+time*.22)+
            .33*cos(b*3.7+z*5.2-time*.47)+.76*(z-.48)
            : .53*cos(b*5.7+phase+time*.12)+.39*sin(b*8.4-phase*.62+1.2)+.54*(z-.5)
          const ripple = (u-focus)*8
          const lift = reach*exp(-ripple*ripple)*(.18*sin(ripple*2.9-time*3+z*3)+.44*py)
          const y = axis + amp*((.16+.84*fan)*swell + lift + py*(z-.5)*.14) +
            2.2*sin(27*b-time*1.2+z*9)
          const glow = (.13+.87*smooth((side-.06)/.41))*lane
          const light = .5+.5*cos(x*10-time*1.9+z*4.6+layer)
          const shimmer = 1+.33*sin(j*23.44+row*111.28+time)
          const r = size*(.85+.27*light)
          ctx.globalAlpha = clamp((.25+.45*light+.55*charge)*glow*shimmer*power)
          ctx.fillRect(u*w-r/2,y-r/2,r,r)
          if (trail) ctx.lineTo(u*w,y)
          if (haze) soft.lineTo(u*w,y)
        }
        if (trail) {
          ctx.lineWidth = .65
          ctx.globalAlpha = (.075+.065*sin(z*12+time))*power*lane
          ctx.stroke()
        }
        if (haze) {
          soft.globalAlpha = .12*lane*power
          soft.lineWidth = 15
          soft.stroke()
        }
      }
    }
    ctx.globalAlpha = .72
    ctx.filter = 'blur(12px)'
    ctx.drawImage(halo,0,0,w,h)
    ctx.filter = 'none'
    ctx.globalAlpha = 1
  }

  function tick(now: number) {
    if (document.hidden || motion.matches) return
    if (lastTick && now-lastTick>26) slow++
    else slow = Math.max(0,slow-1)
    lastTick = now
    if (slow>18 && !sparse) { sparse = true; resize() }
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
    over = true
    targetX = (e.clientX/w)*2-1
    targetY = (e.clientY/h)*2-1
  }
  function reset() { targetX = targetY = 0; over = false }
  resize()
  resume()
  window.addEventListener('resize',resize)
  window.addEventListener('pointermove',pointer)
  document.documentElement.addEventListener('pointerleave',reset)
  document.addEventListener('visibilitychange',resume)
  motion.addEventListener('change',resume)
  return {
    progress(value: number) { goal = value },
    mute(value: boolean) { muted = value },
    launch() { leaving = performance.now(); reset() },
    destroy() {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize',resize)
      window.removeEventListener('pointermove',pointer)
      document.documentElement.removeEventListener('pointerleave',reset)
      document.removeEventListener('visibilitychange',resume)
      motion.removeEventListener('change',resume)
      mark?.destroy()
    },
  }
}
