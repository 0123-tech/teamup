import type { ProjectType, User } from '../types'
import { DOMAINS } from './domains'

/**
 * Client-side REFERENCE data: pickers, templates, copy. No people.
 *
 * There is no sample cohort any more. The app shows real accounts only, so
 * everything about who is on campus — profiles, teams, rosters, swipes, chat
 * — comes from Postgres via the API and nothing else. The 14 seeded students
 * that used to live here existed because a two-person pool looked dead, and
 * they cost more than they bought: every write path needed an "is this a
 * fixture?" branch, and a sample was one missing chip away from reading as a
 * classmate.
 *
 * The campus event catalog moved to db/events.ts for the same reason — it is
 * the SOURCE for a database table, not a second answer the client can give
 * when the database is unreachable.
 */

export const ME_ID = 'me'

/**
 * A BLANK account, used only as the shape of `me` before the server answers.
 *
 * Nothing here implies a field of study: no major, no year, no skills, no
 * classes. Skipping profile setup must leave the app field-neutral — every
 * downstream consumer (Home zones, Opportunities, the matcher's shared-field
 * factor) already treats "no cluster" as "show me all of campus", so an empty
 * profile is a supported state, not a broken one. Never seed a major here.
 */
export const BLANK_ME: User = {
  id: ME_ID,
  name: '',
  photoUrl: '', // empty = generated initials avatar; uploads replace it
  year: '',
  major: '',
  majorId: undefined,
  bio: '',
  skills: [],
  classes: [],
  commitment: 2,
  lastActiveDaysAgo: 0,
  onFullTeam: false,
  interestedEventIds: [],
  preferredTypes: [],
}

/** common UCI clubs for the searchable picker — SAMPLE list, self-reported,
 * free-text "other" always allowed */
export const CLUB_LIST = [
  'Hack at UCI',
  'ICS Student Council',
  'WICS',
  'Video Game Development Club',
  'Design at UCI',
  'ACM at UCI',
  'Merage Consulting Group',
  'Undergrad Finance Association',
  'Mock Trial at UCI',
  'Circle K International',
  'Campuswide Honors Collegium',
  'Club Running',
  'KASA',
  'Society of Women Engineers',
  'AMSA Pre-Med',
  'Film & Media Society',
  'A Cappella at UCI',
  'Habitat for Humanity UCI',
]

/**
 * Fallback class chips on Home for a user with no classes of their own.
 * Deliberately one per school so a blank profile sees a cross-campus spread,
 * never a single field's course list. Once the user adds classes, theirs
 * come first and these only backfill.
 */
export const CLASS_CHIPS = [
  'PSYCH 9A',
  'MGMT 30A',
  'BIO SCI 94',
  'WRITING 39B',
  'DRAMA 10',
  'IN4MATX 191A',
]



export interface ProjectTemplate {
  type: ProjectType
  label: string
  icon: string
  defaultName: string
  teamSize: number
  roles: string[]
}

/** templates draw defaults (size, court positions) from DOMAINS */
export const PROJECT_TEMPLATES: ProjectTemplate[] = (
  [
    ['class', 'Class project', 'book', 'Class project', ['Writing', 'Data Analysis', 'Public Speaking']],
    ['hackathon', 'Hackathon', 'zap', 'Hackathon team', ['Backend dev', 'UX Design', 'Machine learning']],
    ['case', 'Case comp', 'briefcase', 'Case comp team', ['Financial Modeling', 'Strategy', 'Public Speaking']],
    ['research', 'Research', 'flask', 'Research team', ['Lab Research', 'Statistics', 'Writing']],
    ['startup', 'Startup', 'rocket', 'Startup', ['Product management', 'Pitching', 'Growth marketing']],
    ['film', 'Film crew', 'film', 'Short film', ['Film & Video', 'Music', 'Writing']],
    ['performance', 'Production', 'mic', 'Production', ['Music', 'Event Planning', 'Marketing']],
    ['club', 'Club team', 'users', 'Club team', ['Event Planning', 'Social Media', 'Fundraising']],
    ['service', 'Service', 'heart', 'Service project', ['Volunteer Coordination', 'Logistics', 'Fundraising']],
    ['study', 'Study group', 'brain', 'Study group', []],
  ] as [ProjectType, string, string, string, string[]][]
).map(([type, label, icon, defaultName, roles]) => ({
  type,
  label,
  icon,
  defaultName,
  teamSize: DOMAINS[type].teamSize,
  roles,
}))


export const ICEBREAKERS = (name: string, projectName: string): string[] => [
  `Hey ${name.split(' ')[0]}! Down to team up for ${projectName}?`,
  `What's the best team you've been on, and what made it work?`,
  `I'm thinking we scope something small and actually finish it. In?`,
]
