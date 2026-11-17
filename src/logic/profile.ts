import type { User } from '../types'

/**
 * Profile completeness. Setup is skippable by design, so the app has to be
 * able to answer "how far did they get?" — Home uses it to offer a resume
 * card, and ProfileSetup uses it to reopen on the first unfinished step.
 *
 * The four entries mirror the four steps in ProfileSetup, in order.
 */
export interface ProfileCheck {
  /** index of the matching ProfileSetup step */
  step: number
  label: string
  done: boolean
}

export interface ProfileStatus {
  checks: ProfileCheck[]
  /** 0–100, how much of the profile is filled in */
  percent: number
  complete: boolean
  /** the first unfinished step, or 0 when everything is done */
  nextStep: number
  /** short prompt for the resume card */
  nextLabel: string
}

export function profileStatus(me: User): ProfileStatus {
  const checks: ProfileCheck[] = [
    { step: 0, label: 'Year and major', // `major` too: a profile written without the id (the API accepts a bare
    // name) was told to go fill in a major it already had
    done: !!(me.majorId || me.major.trim()) && !!me.year },
    { step: 1, label: 'Your skills', done: me.skills.length > 0 },
    { step: 2, label: 'Working style', done: !!me.style?.length },
    {
      step: 3,
      label: 'Classes and clubs',
      done: me.classes.length > 0 || (me.clubs?.length ?? 0) > 0,
    },
  ]
  const done = checks.filter((c) => c.done).length
  const next = checks.find((c) => !c.done)
  return {
    checks,
    percent: Math.round((done / checks.length) * 100),
    complete: done === checks.length,
    nextStep: next?.step ?? 0,
    nextLabel: next?.label ?? '',
  }
}

/** true when the user hasn't given us anything to personalize with yet */
export const profileIsEmpty = (me: User) =>
  !me.majorId && me.skills.length === 0 && me.classes.length === 0

/** "3rd year · Psychology", skipping whatever isn't filled in */
export const profileLine = (me: User, fallback = 'Profile not set up yet') =>
  [me.year, me.major].filter((s) => s.trim()).join(' · ') || fallback
