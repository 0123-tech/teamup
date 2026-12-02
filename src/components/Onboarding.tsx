import { useEffect, useMemo, useRef, useState } from 'react'

/**
 * First-run tutorial in the Dala register: pure-black void, oversized
 * weight-400 display type with heavy negative tracking, airy light body,
 * one filled accent pill per screen. The signature constellation is
 * TeamUp's own objects — a basketball, the half court, a mutual match,
 * a chat bubble — each assembling from particles as the step's hero.
 * Reduced motion: particles render in place, no drift, no morph.
 */

interface Pt {
  x: number
  y: number
}

/** sample n points along a parametric fn t∈[0,1] */
const sample = (n: number, f: (t: number) => Pt): Pt[] =>
  Array.from({ length: n }, (_, i) => f(i / n))

const circle = (cx: number, cy: number, r: number, n: number, a0 = 0, a1 = Math.PI * 2) =>
  sample(n, (t) => ({ x: cx + r * Math.cos(a0 + (a1 - a0) * t), y: cy + r * Math.sin(a0 + (a1 - a0) * t) }))

const line = (x0: number, y0: number, x1: number, y1: number, n: number) =>
  sample(n, (t) => ({ x: x0 + (x1 - x0) * t, y: y0 + (y1 - y0) * t }))

/** shapes in 0..1 space, ~230 points each so morphs map 1:1 */
function shapePoints(step: number): Pt[] {
  const pts: Pt[] = []
  if (step === 0) {
    // basketball: outline + vertical/horizontal seams + two side seams
    pts.push(...circle(0.5, 0.48, 0.34, 110))
    pts.push(...sample(30, (t) => ({ x: 0.5, y: 0.14 + 0.68 * t })))
    pts.push(...sample(30, (t) => ({ x: 0.16 + 0.68 * t, y: 0.48 })))
    pts.push(...circle(-0.06, 0.48, 0.42, 30, -Math.PI / 3.2, Math.PI / 3.2))
    pts.push(...circle(1.06, 0.48, 0.42, 30, Math.PI - Math.PI / 3.2, Math.PI + Math.PI / 3.2))
  } else if (step === 1) {
    // half court: boundary + center arc + key + rim
    pts.push(...line(0.1, 0.12, 0.9, 0.12, 34))
    pts.push(...line(0.9, 0.12, 0.9, 0.88, 30))
    pts.push(...line(0.9, 0.88, 0.1, 0.88, 34))
    pts.push(...line(0.1, 0.88, 0.1, 0.12, 30))
    pts.push(...circle(0.5, 0.12, 0.16, 26, 0, Math.PI))
    pts.push(...line(0.38, 0.88, 0.38, 0.6, 12))
    pts.push(...line(0.38, 0.6, 0.62, 0.6, 12))
    pts.push(...line(0.62, 0.6, 0.62, 0.88, 12))
    pts.push(...circle(0.5, 0.6, 0.1, 20, Math.PI, Math.PI * 2))
    pts.push(...circle(0.5, 0.84, 0.035, 10))
  } else if (step === 2) {
    // mutual match: two player tokens + gold beam arcing between
    pts.push(...circle(0.24, 0.42, 0.13, 60))
    pts.push(...circle(0.76, 0.42, 0.13, 60))
    pts.push(...circle(0.24, 0.42, 0.055, 24))
    pts.push(...circle(0.76, 0.42, 0.055, 24))
    pts.push(...sample(62, (t) => ({ x: 0.24 + 0.52 * t, y: 0.42 - Math.sin(Math.PI * t) * 0.24 })))
  } else {
    // chat bubble: rounded outline + tail + three dots
    pts.push(...sample(150, (t) => {
      const a = t * Math.PI * 2
      const rx = 0.34
      const ry = 0.24
      return { x: 0.5 + rx * Math.cos(a), y: 0.44 + ry * Math.sin(a) }
    }))
    pts.push(...line(0.38, 0.66, 0.3, 0.8, 18))
    pts.push(...line(0.3, 0.8, 0.46, 0.68, 18))
    pts.push(...circle(0.38, 0.44, 0.02, 8))
    pts.push(...circle(0.5, 0.44, 0.02, 8))
    pts.push(...circle(0.62, 0.44, 0.02, 8))
  }
  return pts
}

const PARTICLE_COLORS = ['#f3b61f', '#f3b61f', '#f3b61f', '#5d7bff', '#ffffff', '#8052ff']

function ParticleScene({ step }: { step: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const stateRef = useRef<{ x: number; y: number; tx: number; ty: number; c: string; j: number }[]>([])
  const reduced = useMemo(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const size = Math.min(canvas.parentElement?.clientWidth ?? 320, 340)
    const dpr = window.devicePixelRatio || 1
    canvas.width = size * dpr
    canvas.height = size * dpr
    canvas.style.width = `${size}px`
    canvas.style.height = `${size}px`
    const ctx = canvas.getContext('2d')!
    ctx.scale(dpr, dpr)

    const targets = shapePoints(step)
    const parts = stateRef.current
    // grow/shrink the pool to match, spawning newcomers at random positions
    while (parts.length < targets.length)
      parts.push({
        x: Math.random(),
        y: Math.random(),
        tx: 0,
        ty: 0,
        c: PARTICLE_COLORS[Math.floor(Math.random() * PARTICLE_COLORS.length)],
        j: Math.random() * Math.PI * 2,
      })
    parts.length = targets.length
    targets.forEach((t, i) => {
      parts[i].tx = t.x
      parts[i].ty = t.y
    })

    let raf = 0
    const draw = (time: number) => {
      ctx.clearRect(0, 0, size, size)
      for (const p of parts) {
        if (reduced) {
          p.x = p.tx
          p.y = p.ty
        } else {
          p.x += (p.tx - p.x) * 0.07
          p.y += (p.ty - p.y) * 0.07
        }
        const drift = reduced ? 0 : Math.sin(time / 900 + p.j) * 0.004
        const px = (p.x + drift) * size
        const py = (p.y + Math.cos(time / 1100 + p.j) * (reduced ? 0 : 0.004)) * size
        ctx.beginPath()
        // tiny triangles, the reference's particle glyph
        ctx.moveTo(px, py - 2.4)
        ctx.lineTo(px + 2.2, py + 1.8)
        ctx.lineTo(px - 2.2, py + 1.8)
        ctx.closePath()
        ctx.fillStyle = p.c
        ctx.globalAlpha = 0.92
        ctx.fill()
      }
      ctx.globalAlpha = 1
      if (!reduced) raf = requestAnimationFrame(draw)
    }
    if (reduced) draw(0)
    else raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [step, reduced])

  return <canvas ref={canvasRef} className="tour-canvas" aria-hidden="true" />
}

const STEPS = [
  {
    label: 'Step one',
    title: 'Scout the campus.',
    body: 'Browse students by class or event. The ones who’d round out your team come first: skills you don’t have, habits like yours. Tap anyone to see their profile.',
    cta: 'Show me the court',
  },
  {
    label: 'Step two',
    title: 'Build your court.',
    body: 'Your team is a court with open spots. Invite people, or make it public so they can ask to join. Nobody’s on it until both sides say yes.',
    cta: 'How do matches work?',
  },
  {
    label: 'Step three',
    title: 'Match when it’s mutual.',
    body: 'Send a match request to anyone you’d team up with. They’ll see you’re interested, and if they send one back, it’s a match.',
    cta: 'One more thing',
  },
  {
    label: 'Step four',
    title: 'Then talk it out.',
    body: 'Every mutual match opens a chat. Scope the project, pick a meeting time, go build the thing.',
    cta: 'Set up my profile',
  },
]

export function Onboarding({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState(0)
  const last = step === STEPS.length - 1
  const s = STEPS[step]

  return (
    <div className="tour" role="dialog" aria-label="How TeamUp works">
      <header className="tour-nav">
        <span className="tour-logo">TeamUp</span>
        <button className="tour-skip" onClick={onDone}>
          Skip tour
        </button>
      </header>

      <div className="tour-stage">
        <ParticleScene step={step} />
        <div className="tour-copy">
          <p className="tour-label">{s.label}</p>
          <h1>{s.title}</h1>
          <p className="tour-body">{s.body}</p>
          <button
            className="tour-cta"
            onClick={() => (last ? onDone() : setStep(step + 1))}
          >
            {s.cta}
          </button>
        </div>
      </div>

      <div className="tour-dots" aria-hidden="true">
        {STEPS.map((_, i) => (
          <button
            key={i}
            className={i === step ? 'on' : ''}
            onClick={() => setStep(i)}
            aria-label={`Step ${i + 1}`}
          />
        ))}
      </div>
    </div>
  )
}
