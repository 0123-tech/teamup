import { useEffect, useRef, useState } from 'react'
import type { ReportReason } from '../api/client'
import { useStore } from '../state/store'
import type { User } from '../types'
import { XIcon } from './Icons'
import { useFocusTrap } from './useFocusTrap'

const REASONS: { id: ReportReason; label: string }[] = [
  { id: 'harassment', label: 'Harassment or bullying' },
  { id: 'inappropriate', label: 'Inappropriate messages or photo' },
  { id: 'spam', label: 'Spam or scam' },
  { id: 'fake', label: 'Fake profile or not a student' },
  { id: 'other', label: 'Something else' },
]

/**
 * Report or block one person. Both live in one sheet because they're one
 * decision for whoever opens it ("I don't want this"), and reporting blocks
 * by default: someone bothered enough to report almost never wants to keep
 * hearing from the person.
 *
 * Opened from a chat, `threadId` sends that conversation's recent messages
 * with the report, so whoever reads it sees what happened, not a summary.
 * The other person is never told about either.
 */
export function ReportSheet({
  user,
  threadId,
  onDone,
  onClose,
}: {
  user: User
  threadId?: string
  /** after a block or a report that blocked: the caller closes what's behind */
  onDone?: (blocked: boolean) => void
  onClose: () => void
}) {
  const { state, setBlocked, report } = useStore()
  const first = user.name.split(' ')[0]
  const isBlocked = state.blocked.includes(user.id)
  const [reason, setReason] = useState<ReportReason | null>(null)
  const [details, setDetails] = useState('')
  const [alsoBlock, setAlsoBlock] = useState(!isBlocked)
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle')
  const [error, setError] = useState('')
  /** the report's result, held until the sheet closes (see store.report) */
  const apply = useRef<(() => void) | null>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  useFocusTrap(dialogRef)

  // This opens OVER another sheet (a profile, group members), so Escape and
  // a tap on the backdrop close this one only: the capture listener runs
  // first and stops the sheet underneath from hearing the same key.
  const closeRef = useRef<() => void>(onClose)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopImmediatePropagation()
      closeRef.current()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
  // a sent report's result lands however the sheet goes away
  useEffect(() => () => apply.current?.(), [])

  const submit = async () => {
    if (!reason) return
    setStatus('sending')
    try {
      apply.current = await report({
        userId: user.id,
        reason,
        details: details.trim() || undefined,
        threadId,
        block: alsoBlock,
      })
      setStatus('sent')
    } catch (err) {
      setError((err as Error).message || 'That didn’t send. Try again.')
      setStatus('failed')
    }
  }

  const finish = () => {
    apply.current?.()
    apply.current = null
    onDone?.(alsoBlock || isBlocked)
    onClose()
  }
  // every way out of the confirmation lands the result, Escape included
  const close = status === 'sent' ? finish : onClose
  useEffect(() => {
    closeRef.current = close
  })

  return (
    <div
      className="sheet-backdrop setup-backdrop report-backdrop"
      onClick={(e) => {
        e.stopPropagation()
        close()
      }}
    >
      <div
        ref={dialogRef}
        className="setup report-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={`Report or block ${first}`}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="setup-head">
          <div>
            <p className="setup-step-label">{user.name}</p>
            <h2>{status === 'sent' ? 'Report sent' : `Report or block ${first}`}</h2>
          </div>
          <button className="sheet-close static" onClick={close} aria-label="Close">
            <XIcon size={14} />
          </button>
        </header>

        <div className="setup-body">
          {status === 'sent' ? (
            <>
              <p className="report-lead">
                Thanks. Someone from TeamUp will look at it.
                {alsoBlock ? ` ${first} is blocked, and won’t be told.` : ''}
              </p>
              <button className="btn primary report-submit" onClick={finish}>
                Done
              </button>
            </>
          ) : (
            <>
              <p className="report-lead">What’s going on?</p>
              <div className="report-reasons" role="radiogroup" aria-label="Reason">
                {REASONS.map((r) => (
                  <button
                    key={r.id}
                    role="radio"
                    aria-checked={reason === r.id}
                    className={`report-reason ${reason === r.id ? 'on' : ''}`}
                    onClick={() => setReason(r.id)}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
              {reason && (
                <textarea
                  className="report-details"
                  value={details}
                  onChange={(e) => setDetails(e.target.value)}
                  maxLength={1000}
                  rows={3}
                  placeholder="Anything we should know? (optional)"
                  aria-label="Details"
                />
              )}
              {threadId && reason && <p className="report-note">Your recent messages with {first} are included.</p>}
              {!isBlocked && (
                <label className="report-block-opt">
                  <input type="checkbox" checked={alsoBlock} onChange={(e) => setAlsoBlock(e.target.checked)} />
                  <span>Also block {first}</span>
                </label>
              )}
              {status === 'failed' && <p className="report-error">{error}</p>}
              <button
                className="btn primary report-submit"
                disabled={!reason || status === 'sending'}
                onClick={() => void submit()}
              >
                {status === 'sending' ? 'Sending…' : 'Send report'}
              </button>

              <div className="report-or">
                {isBlocked ? (
                  <button
                    className="btn ghost"
                    onClick={() => {
                      setBlocked(user.id, false)
                      onClose()
                    }}
                  >
                    Unblock {first}
                  </button>
                ) : (
                  <button
                    className="btn ghost danger-text"
                    onClick={() => {
                      setBlocked(user.id, true)
                      onDone?.(true)
                      onClose()
                    }}
                  >
                    Just block {first}
                  </button>
                )}
                <p className="report-note">
                  {isBlocked
                    ? `Unblocking lets you find and message each other again.`
                    : `Blocking hides you from each other in Find and ends your chat. ${first} isn’t told.`}
                </p>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
