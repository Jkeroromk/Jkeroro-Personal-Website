// Same spelling, typeface and tracking as the home profile heading.
export const letters = 'Jkeroro'

// Screen-space springs give each glyph its own inertia, even on touch. Read
// layout only on resize. Keep the first o as the centre of the camera move.
export function typography(root: HTMLElement) {
  const title = root.querySelector<HTMLElement>('#jk-intro-title')
  const aperture = title?.querySelector<HTMLElement>('[data-aperture]')
  const glyphs = Array.from(root.querySelectorAll<HTMLElement>('[data-glyph]')).map((el,i) =>
    ({el,x:0,y:0,offset:0,velocity:0,k:165+8*i}))
  let reach = 0, cap = 0
  function resize() {
    if (!title || !aperture) return
    const box = title.getBoundingClientRect()
    cap = box.height
    reach = cap*.88
    for (const glyph of glyphs) {
      glyph.x = box.left + glyph.el.offsetLeft + glyph.el.offsetWidth/2
      glyph.y = box.top + cap/2
    }
    // A baseline-aligned 1ex marker measures the actual centre of the lowercase
    // counter, including font swaps. Only read layout on resize or font load.
    const o = aperture.parentElement!
    const tracking = parseFloat(getComputedStyle(title).letterSpacing) || 0
    const cx = o.offsetLeft+(o.offsetWidth-tracking)/2
    const cy = o.offsetTop+aperture.offsetTop+aperture.offsetHeight/2
    title.style.setProperty('--cx', cx+'px')
    title.style.setProperty('--cy', cy+'px')
  }
  function reset() {
    for (const g of glyphs) {
      g.velocity = g.offset = 0
      g.el.style.removeProperty('transform')
      g.el.style.removeProperty('--echo')
    }
  }
  function update(x:number,y:number,dt:number) {
    if (!reach) return
    for (const g of glyphs) {
      const dx = (x-g.x)/reach, dy = (y-g.y)/cap
      const force = Math.exp(-dx*dx*1.6-dy*dy*.32)
      const goal = Math.sin(dy*1.84)*force*.22
      if (force<.002 && Math.abs(g.velocity)+Math.abs(g.offset)<.002) {
        if (g.el.style.transform) {
          g.el.style.removeProperty('transform')
          g.el.style.removeProperty('--echo')
        }
        continue
      }
      g.velocity += ((goal-g.offset)*g.k-g.velocity*14)*dt
      g.offset += g.velocity*dt
      g.el.style.transform = `translate3d(0,${(g.offset*cap).toFixed(2)}px,0) rotate(${(dx*force*5).toFixed(2)}deg) scaleY(${(1+.13*force).toFixed(3)})`
      g.el.style.setProperty('--echo', (force*.78).toFixed(3))
    }
  }
  return {resize,reset,update}
}
