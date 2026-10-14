import { useEffect, useRef } from 'react'
import { useStore } from '../state/store'
import type { CampusEvent } from '../types'
import { Avatar } from './Avatar'
import { XIcon } from './Icons'

/**
 * Full event view. "Register" deep-links to the event's own registration
 * page (Eventbrite/Devpost/Google Form/UCI portal) — real in-app
 * registration would require integrating each provider's API, so we
 * link out honestly instead. No URL = registration hasn't opened.
 */
export function EventDetail({
  event,
  onFindTeam,
  onClose,
}: {
  event: CampusEvent
  onFindTeam: () => void
  onClose: () => void
}) {
  const closeRef = useRef<HTMLButtonElement>(null)
  const { userById, requestJoin, myRequestFor, requestGate, availableTeams, rosterOf, eventConflict } =
    useStore()
  /**
   * AVAILABLE teams only: public, and with a seat actually free. A full team
   * stays off this list rather than appearing and rejecting people — "listed"
   * and "accepts requests" are separate conditions on purpose.
   */
  const teams = availableTeams({ eventId: event.id })
  /** one team per event: name what joining would cost before they ask */
  const conflict = eventConflict(event.id)

  useEffect(() => {
    closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const facts: [string, string | undefined][] = [
    ['When', event.time ? `${event.date} · ${event.time}` : event.date],
    ['Where', event.location],
    ['Deadline', event.deadline],
    ['Cost', event.cost],
    ['Teams', event.teamRules],
    ['Bring', event.bring],
    ['Prizes', event.prizes],
  ]

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div
        className="sheet event-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={event.name}
        onClick={(e) => e.stopPropagation()}
      >
        <span className="sheet-grabber" aria-hidden="true" />
        <div
          className="event-hero"
          style={event.imageUrl ? { backgroundImage: `url(${event.imageUrl})` } : undefined}
        >
          <div className="event-hero-scrim">
            <span className="event-type light">{event.type}</span>
            <h2>{event.name}</h2>
            <p>
              {event.date}
              {event.time ? ` · ${event.time}` : ''}
            </p>
          </div>
          <button ref={closeRef} className="sheet-close" onClick={onClose} aria-label="Close event">
            <XIcon size={14} />
          </button>
        </div>

        <div className="sheet-body">
          {event.description && <p className="event-desc">{event.description}</p>}

          <dl className="event-facts">
            {facts.map(([label, value]) =>
              value ? (
                <div key={label} className="event-fact">
                  <dt>{label}</dt>
                  <dd>
                    {label === 'Where' && event.mapUrl ? (
                      <a href={event.mapUrl} target="_blank" rel="noreferrer">
                        {value}
                      </a>
                    ) : (
                      value
                    )}
                  </dd>
                </div>
              ) : null,
            )}
            {event.organizer && (
              <div className="event-fact">
                <dt>Organizer</dt>
                <dd>
                  {event.organizer}
                  {event.contact && (
                    <>
                      {' · '}
                      <a href={`mailto:${event.contact}`}>{event.contact}</a>
                    </>
                  )}
                </dd>
              </div>
            )}
          </dl>

          {teams.length > 0 && (
            <section className="event-teams" aria-label="Teams forming at this event">
              <h3 className="event-teams-h">Teams recruiting here</h3>
              <p className="event-teams-sub">
                Ask for an open role. You&apos;re on the team once the owner accepts.
              </p>
              {conflict && (
                <p className="event-teams-warn">
                  You&apos;re already on <strong>{conflict.team.name}</strong> for this event.
                  Joining another means leaving it
                  {conflict.wouldDisband
                    ? ' — and since you\u2019re its only member, it would be disbanded.'
                    : ', and naming a new owner if it\u2019s yours.'}
                </p>
              )}
              {teams.map((t) => {
                const owner = userById(t.ownerId)
                const ask = myRequestFor(t.id)
                const gate = requestGate(t.id)
                const roster = rosterOf(t.id)
                const taken = roster.map((m) => m.roleLabel)
                const openRoles = t.roles.filter((r) => !taken.includes(r))
                return (
                  <article key={t.id} className="team-card">
                    <div className="team-card-top">
                      {owner && <Avatar name={owner.name} photoUrl={owner.photoUrl} size={36} />}
                      <span className="team-card-name">
                        <strong>{t.name}</strong>
                        <span>
                          {owner?.name.split(' ')[0]}&apos;s team · {owner?.major}
                        </span>
                      </span>
                      <span className="team-card-count">
                        {roster.length + 1}/{t.size} on
                      </span>
                    </div>
                    {t.blurb && <p className="team-card-pitch">{t.blurb}</p>}
                    {ask && ask.status !== 'declined' ? (
                      <div className={`team-ask-state ${ask.status}`}>
                        {ask.status === 'pending' &&
                          `Asked to join as ${ask.roleLabel}. Waiting on ${owner?.name.split(' ')[0]}.`}
                        {ask.status === 'accepted' && `You're on this team as ${ask.roleLabel}.`}
                      </div>
                    ) : !gate.allowed ? (
                      <div className="team-ask-state declined">{gate.reason}</div>
                    ) : openRoles.length > 0 ? (
                      <div className="team-roles">
                        {openRoles.map((role) => (
                          <button
                            key={role}
                            className="team-role-btn"
                            onClick={() => requestJoin(t.id, role)}
                          >
                            Ask to join · {role}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <p className="team-full-note">Roster&apos;s full.</p>
                    )}
                  </article>
                )
              })}
            </section>
          )}
        </div>

        <div className="sheet-actions">
          <div className="sheet-buttons">
            {event.registrationUrl ? (
              <a
                className="btn primary"
                href={event.registrationUrl}
                target="_blank"
                rel="noreferrer"
              >
                Register ↗
              </a>
            ) : (
              <button className="btn ghost" disabled>
                Registration opens soon
              </button>
            )}
            <button className="btn ghost" onClick={onFindTeam}>
              Find a team for this
            </button>
          </div>
          {!event.registrationUrl && event.contact && (
            <p className="event-note">
              Until then, questions go to <a href={`mailto:${event.contact}`}>{event.contact}</a>.
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
