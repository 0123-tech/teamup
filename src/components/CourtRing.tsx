import type { User } from '../types'
import { Avatar } from './Avatar'
import { XIcon } from './Icons'

export interface SpotView {
  user: User | null
  /** confirmed teammate: both sides accepted — gold pad + beam */
  matched: boolean
  /** invited but not yet accepted — dimmed avatar, waiting state */
  pending?: boolean
  /** the real role this spot needs (the creator's choice); replaces the
   * flavor subtitle while the position CODE stays basketball */
  roleLabel?: string
  rating?: number // fit % shown as a 2K-style overall badge
  /** the viewer's own seat, on a team someone else owns: plate reads YOU */
  isMe?: boolean
}

import { DOMAINS, type Position } from '../data/domains'

/** YOU always hold the point; the spot labels adapt to the project domain. */
export const YOU_XY = { x: 50, y: 20 }
const DEFAULT = DOMAINS.hackathon

/**
 * Top-down half court, broadcast-styled: glossy maple inside the arc, navy
 * paint beyond it, painted key, real markings, LED ticker along the top.
 * YOU hold the point; drafted teammates fill SG → SF → PF → C → 6TH.
 */
export function CourtRing({
  spots,
  you,
  onRemove,
  highlightNextOpen = false,
  hotIndex = null,
  liftedUserId = null,
  activeUserId = null,
  pulseUserIds = [],
  onGrabPlayer,
  positions = DEFAULT.positions,
  youRole = DEFAULT.you,
  youLabel = 'YOU',
  onTapPlayer,
  marquee,
  dim = false,
  setup = false,
  finale = false,
  roleOverrides,
}: {
  spots: SpotView[]
  you: User
  positions?: Position[]
  youRole?: { code: string; role: string }
  /**
   * The point's plate. YOU on your own court; the owner's first name when
   * you're viewing a team someone else owns, where `you` is that owner.
   */
  youLabel?: string
  /** tap a player (or the owner at the point) to see their profile */
  onTapPlayer?: (userId: string) => void
  /** setup mode: override the LED marquee text (project name during creation) */
  marquee?: string
  /** arena lights down (creation flow opening beat) */
  dim?: boolean
  /** creation flow: pads land with a staggered spring as size is chosen */
  setup?: boolean
  /** creation flow closing beat: YOU settles to center with a court glow */
  finale?: boolean
  /** creation flow: chosen roles stamp onto the vacant position labels */
  roleOverrides?: (string | null)[]
  onRemove?: (userId: string) => void
  highlightNextOpen?: boolean
  /** pad currently hovered by a drag — rings gold */
  hotIndex?: number | null
  /** player being dragged — their pad dims */
  liftedUserId?: string | null
  /** player whose node card is open — pad locks focus */
  activeUserId?: string | null
  /** players connected to the active node — pads pulse */
  pulseUserIds?: string[]
  /** start a drag from a filled pad (swap / sub out) */
  onGrabPlayer?: (userId: string, e: React.PointerEvent) => void
}) {
  const nextOpen = spots.findIndex((s) => s.user === null)
  const pos = (i: number) => positions[i] ?? positions[positions.length - 1]
  /** the pad's short code. The template's ("ANA" for Analyst) only fits while
   *  the seat still carries the template's role; a court whose owner named the
   *  seat "Sound" showed ANA over the word SOUND. */
  const codeFor = (i: number, label: string) => {
    const p = pos(i)
    if (label === p.role) return p.code
    const words = label.trim().split(/\s+/).filter(Boolean)
    return (words.length > 1 ? words.map((w) => w[0]).join('').slice(0, 3) : label.slice(0, 3)).toUpperCase()
  }

  return (
    <div className={`arena flat ${dim ? 'lights-down' : ''} ${finale ? 'finale' : ''}`} role="group" aria-label={`Your court: ${spots.length} open positions`}>
      <div className="ticker" aria-hidden="true">
        <div className="led-tape">
          {Array.from({ length: 2 }, (_, k) => (
            <span key={k}>
              {(marquee ?? 'TEAMUP ✦ DRAFT NIGHT ✦ UC IRVINE ✦ ZOT ZOT ZOT') + ' ✦ '}
            </span>
          ))}
        </div>
      </div>

      <div className="court-flat">
        <svg className="court-svg" viewBox="0 0 100 100" aria-hidden="true">
          <defs>
            <filter id="grain" x="0" y="0" width="100%" height="100%">
              <feTurbulence type="fractalNoise" baseFrequency="0.9 0.22" numOctaves="2" result="n" />
              <feColorMatrix
                in="n"
                type="matrix"
                values="0 0 0 0 0.24  0 0 0 0 0.15  0 0 0 0 0.06  0 0 0 0.14 0"
              />
              <feComposite operator="in" in2="SourceGraphic" />
            </filter>
            <filter id="beamGlow" x="-50%" y="-50%" width="200%" height="200%">
              <feGaussianBlur stdDeviation="1.4" result="b" />
              <feMerge>
                <feMergeNode in="b" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            <linearGradient id="paintNavy" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#152c5c" />
              <stop offset="100%" stopColor="#0e2148" />
            </linearGradient>
          </defs>

          {/* wood grain over the CSS plank background */}
          <rect x="0" y="0" width="100" height="100" fill="#fff" filter="url(#grain)" />

          {/* navy paint everywhere outside the three-point arc */}
          <path
            d="M0 0 H100 V100 H0 Z M11.5 100 V83 A38.5 38.5 0 0 1 88.5 83 V100 Z"
            fillRule="evenodd"
            fill="url(#paintNavy)"
            opacity="0.96"
          />
          {/* gold pinstripe tracing the arc */}
          <path
            d="M11.5 100 V83 A38.5 38.5 0 0 1 88.5 83 V100"
            fill="none"
            stroke="#e8b23a"
            strokeWidth="0.35"
            opacity="0.85"
          />
          {/* three-point line */}
          <path
            d="M12.5 100 V83 A37.5 37.5 0 0 1 87.5 83 V100"
            fill="none"
            stroke="#f4f0e6"
            strokeWidth="0.65"
          />

          {/* half-court line + center circle arc, top of frame */}
          <line x1="0" y1="2.5" x2="100" y2="2.5" stroke="#f4f0e6" strokeWidth="0.65" />
          <path d="M39 2.5 A11 11 0 0 0 61 2.5" fill="none" stroke="#f4f0e6" strokeWidth="0.55" />
          <text
            x="50"
            y="8.6"
            textAnchor="middle"
            fontSize="3.4"
            fontWeight="800"
            fontStyle="italic"
            fill="#e8b23a"
            opacity="0.9"
          >
            TU
          </text>

          {/* the key: painted lane + free-throw circle */}
          <rect x="39" y="66" width="22" height="34" fill="url(#paintNavy)" opacity="0.94" />
          <rect x="39" y="66" width="22" height="34" fill="none" stroke="#e8b23a" strokeWidth="0.25" opacity="0.7" />
          <rect x="39" y="66" width="22" height="34" fill="none" stroke="#f4f0e6" strokeWidth="0.6" />
          <circle cx="50" cy="66" r="8.5" fill="none" stroke="#f4f0e6" strokeWidth="0.6" strokeDasharray="0" />
          <path d="M41.5 66 A8.5 8.5 0 0 0 58.5 66" fill="none" stroke="#f4f0e6" strokeWidth="0.5" strokeDasharray="1.7 1.3" />

          {/* lane hash marks */}
          {[74, 79, 84, 89].map((y) => (
            <g key={y} stroke="#f4f0e6" strokeWidth="0.5">
              <line x1="36.6" y1={y} x2="39" y2={y} />
              <line x1="61" y1={y} x2="63.4" y2={y} />
            </g>
          ))}

          {/* backboard, rim, restricted arc */}
          <line x1="44" y1="94.5" x2="56" y2="94.5" stroke="#f4f0e6" strokeWidth="0.9" />
          <circle cx="50" cy="92" r="1.9" fill="none" stroke="#e8703a" strokeWidth="0.7" />
          <path d="M44.5 96 A6 6 0 0 1 55.5 96" fill="none" stroke="#f4f0e6" strokeWidth="0.45" transform="rotate(180 50 93.5)" />

          {/* sideline branding */}
          <text
            x="3.6"
            y="52"
            textAnchor="middle"
            fontSize="2.5"
            fontWeight="700"
            fill="#e8b23a"
            opacity="0.75"
            letterSpacing="1"
            transform="rotate(-90 3.6 52)"
          >
            UC IRVINE
          </text>
          <text
            x="96.4"
            y="52"
            textAnchor="middle"
            fontSize="2.5"
            fontWeight="700"
            fill="#e8b23a"
            opacity="0.75"
            letterSpacing="1"
            transform="rotate(90 96.4 52)"
          >
            TEAMUP
          </text>

          {/* gold beams arcing from the point to mutual matches */}
          {spots.map((s, i) => {
            if (!s.matched) return null
            const p = pos(i)
            const dx = p.x - YOU_XY.x
            const dy = p.y - YOU_XY.y
            const len = Math.hypot(dx, dy) || 1
            const cx = (YOU_XY.x + p.x) / 2 - (dy / len) * 9
            const cy = (YOU_XY.y + p.y) / 2 + (dx / len) * 9
            return (
              <path
                key={i}
                className="floor-beam"
                d={`M ${YOU_XY.x} ${YOU_XY.y} Q ${cx} ${cy} ${p.x} ${p.y}`}
                fill="none"
                stroke="#ffd15e"
                strokeWidth="1.1"
                strokeLinecap="round"
                strokeDasharray="2.4 1.6"
                filter="url(#beamGlow)"
              />
            )
          })}
        </svg>

        <div className="floor-sheen" aria-hidden="true" />

        {/* YOU at the point */}
        <div className="flat-spot" style={{ left: `${YOU_XY.x}%`, top: `${YOU_XY.y}%` }}>
          <div
            className={`flat-pad you ${onTapPlayer && youLabel !== 'YOU' ? 'tappable' : ''}`}
            onClick={onTapPlayer && youLabel !== 'YOU' ? () => onTapPlayer(you.id) : undefined}
          >
            <span className="ping-ring" aria-hidden="true" />
            <span className="ping-ring delay" aria-hidden="true" />
            <Avatar name={you.name} photoUrl={you.photoUrl} size={52} className="flat-photo" />
          </div>
          <span className="plate2k you">
            <b className="plate-rating">{youRole.code}</b>
            <span className="plate-name">
              {youLabel}
              <em>{youRole.role}</em>
            </span>
          </span>
        </div>

        {spots.map((s, i) => {
          const p = pos(i)
          const style = { left: `${p.x}%`, top: `${p.y}%` }
          if (!s.user) {
            const isNext = highlightNextOpen && i === nextOpen
            const roleLabel = roleOverrides?.[i] ?? s.roleLabel ?? p.role
            return (
              <div
                key={i}
                className={`flat-spot ${setup ? 'pad-enter' : ''}`}
                style={{ ...style, ['--i' as string]: i }}
              >
                <div className={`flat-pad vacant ${isNext ? 'next' : ''} ${hotIndex === i ? 'hot' : ''}`}>
                  <span className="pos-code">{codeFor(i, roleLabel)}</span>
                </div>
                <span className={`pos-role ${roleOverrides?.[i] ? 'stamped' : ''}`} key={roleLabel}>
                  {roleLabel}
                </span>
              </div>
            )
          }
          const edge = p.x < 30 ? 'edge-l' : p.x > 70 ? 'edge-r' : ''
          return (
            <div
              key={i}
              className={`flat-spot land ${edge} ${liftedUserId === s.user.id ? 'lifted-src' : ''}`}
              style={style}
            >
              <div
                className={`flat-pad ${s.matched ? 'matched' : 'pending invited'} ${hotIndex === i ? 'hot' : ''} ${onGrabPlayer ? 'grabbable' : ''} ${activeUserId === s.user.id ? 'node-active' : ''} ${pulseUserIds.includes(s.user.id) ? 'node-related' : ''}`}
                onClick={
                  !onGrabPlayer && onTapPlayer && !s.isMe ? () => onTapPlayer(s.user!.id) : undefined
                }
                onPointerDown={
                  onGrabPlayer
                    ? (e) => {
                        if ((e.target as HTMLElement).closest('.player-remove')) return
                        onGrabPlayer(s.user!.id, e)
                      }
                    : undefined
                }
              >
                <Avatar
                  name={s.user.name}
                  photoUrl={s.user.photoUrl}
                  size={48}
                  className="flat-photo"
                />
                {onRemove && (
                  <button
                    className="player-remove"
                    onClick={() => onRemove(s.user!.id)}
                    aria-label={`Remove ${s.user.name} from your court`}
                  >
                    <XIcon size={11} />
                  </button>
                )}
              </div>
              <span className={`plate2k ${s.matched ? 'matched' : 'pending'}`}>
                <b className="plate-rating">{s.rating ?? p.code}</b>
                <span className="plate-name">
                  {s.isMe ? 'YOU' : s.user.name.split(' ')[0]}
                  {/* the role they actually hold. This printed the POSITION's flavour
                      label, so a Designer in the first seat read "Researcher" */}
                  <em>{s.matched ? (s.roleLabel ?? p.role) : 'waiting'}</em>
                </span>
              </span>
            </div>
          )
        })}
      </div>

      <div className="arena-vignette" aria-hidden="true" />
    </div>
  )
}
