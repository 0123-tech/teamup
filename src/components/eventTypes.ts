import type { ComponentType } from 'react'
import {
  BookIcon,
  BriefcaseIcon,
  FlaskIcon,
  HeartIcon,
  MicIcon,
  PenIcon,
  UsersIcon,
  ZapIcon,
} from './Icons'

/** one icon per event type; Home's pills and the image fallback share it */
export const TYPE_ICONS: Record<string, ComponentType<{ size?: number }>> = {
  Hackathon: ZapIcon,
  'Case competition': BriefcaseIcon,
  'Art & design show': PenIcon,
  'Research symposium': FlaskIcon,
  'Pitch night': MicIcon,
  'Club fair': UsersIcon,
  'Service project': HeartIcon,
  'Engineering expo': BookIcon,
  'Health & nursing': HeartIcon,
}

export const iconForType = (type: string) => TYPE_ICONS[type] ?? ZapIcon

/**
 * A hue per type for the image fallback. All within the navy-to-teal band so
 * a row of fallbacks reads as one family, not a rainbow.
 */
export const TYPE_HUES: Record<string, number> = {
  Hackathon: 222,
  'Case competition': 210,
  'Art & design show': 248,
  'Research symposium': 198,
  'Pitch night': 232,
  'Club fair': 214,
  'Service project': 190,
  'Engineering expo': 205,
  'Health & nursing': 186,
}

/**
 * Stand-in photos for an event whose own picture is missing or won't load.
 * They live in public/event-photos, inside the app, so they can't fail the
 * way a remote link can, and a card never looks like its photo broke.
 *
 * Unsplash photos (free to use under the Unsplash License), chosen to match
 * the ones the catalog already links to: people at an event, not clip art.
 * Two or three per type so neighbouring cards of one type don't repeat;
 * `campus` covers any type not listed.
 */
const STOCK: Record<string, string[]> = {
  Hackathon: ['hackathon-1', 'hackathon-2'],
  'Case competition': ['case-1', 'case-2'],
  'Art & design show': ['art-1', 'art-2'],
  'Research symposium': ['research-1', 'research-2'],
  'Pitch night': ['pitch-1', 'pitch-2'],
  'Club fair': ['fair-1', 'fair-2'],
  // order matters a little: consecutive ids step through it, so the two beach
  // cleanups (e10, e11) get outdoor crews and the food bank shift (e12) the crates
  'Service project': ['service-1', 'service-3', 'service-2'],
  'Engineering expo': ['engineering-1', 'engineering-2'],
  'Health & nursing': ['health-1', 'health-2'],
}
const CAMPUS = ['campus-1', 'campus-2', 'campus-3']

/**
 * The same event always gets the same photo, on every card and on every
 * load: picked by hashing its id, never Math.random(), or the hero, the rail
 * and the sheet would each show a different one. The hash is a plain
 * polynomial, so consecutive ids (e10, e11, e12) land on different photos.
 */
export function stockPhotoFor(seed: string, type: string): string {
  const pool = STOCK[type] ?? CAMPUS
  let h = 0
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return `${import.meta.env.BASE_URL}event-photos/${pool[h % pool.length]}.webp`
}
