import type { Opportunity, ProjectType, User } from '../types'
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


/**
 * SEED opportunities — not fetched from anywhere. Real listings need a
 * curation/admin tool or partnerships with clubs and vendors; perks always
 * fulfill through the vendor's own student verification.
 */
export const OPPORTUNITIES: Opportunity[] = [
  {
    id: 'o1',
    title: 'GitHub Student Developer Pack',
    type: 'perk',
    org: 'GitHub Education',
    description: 'Free pro developer tools while you’re a student: Copilot, hosting credits, domains.',
    value: 'Free',
    clusters: ['code'],
    url: 'https://education.github.com/pack', // verified 200
    real: true,
    cta: 'Claim',
  },
  {
    id: 'o2',
    title: 'UCI AI Club is recruiting',
    type: 'club',
    org: 'UCI AI Club',
    description: 'Project teams for winter: applied ML builds, paper reading groups, and a demo day.',
    when: 'Apps close Oct 24',
    clusters: ['code', 'science'],
    cta: 'Learn more',
  },
  {
    id: 'o4',
    title: 'Notion Pro for students',
    type: 'perk',
    org: 'Notion',
    description: 'The paid plan, free with a school email. Handy for any project team’s docs.',
    value: 'Free',
    clusters: [],
    url: 'https://www.notion.so/students', // verified 200
    real: true,
    cta: 'Claim',
  },
  {
    id: 'o5',
    title: 'Consulting club info night',
    type: 'info',
    org: 'Merage Consulting Group',
    description: 'How case interviews work, plus recruiting timelines for winter project teams.',
    when: 'Oct 28 · 6pm',
    clusters: ['business', 'venture'],
    cta: 'RSVP',
  },
  {
    id: 'o6',
    title: 'Excel modeling bootcamp',
    type: 'workshop',
    org: 'Undergrad Finance Assoc.',
    description: 'Three-evening bootcamp: build a full three-statement model from scratch.',
    when: 'Starts Nov 3',
    value: 'Free',
    clusters: ['business'],
    cta: 'RSVP',
  },
  {
    id: 'o7',
    title: 'Research assistant openings',
    type: 'info',
    org: 'UROP',
    description: 'Labs across bio, chem, and neuro are taking undergrads for winter quarter.',
    when: 'Rolling',
    clusters: ['science', 'health'],
    url: 'https://urop.uci.edu',
    cta: 'Learn more',
  },
  {
    id: 'o8',
    title: 'Adobe CC student discount',
    type: 'perk',
    org: 'Adobe',
    description: 'The full Creative Cloud suite at over half off with student verification.',
    value: '60% off',
    clusters: ['design', 'comms'],
    cta: 'Claim',
  },
  {
    id: 'o9',
    title: 'Design portfolio review night',
    type: 'workshop',
    org: 'Design at UCI',
    description: 'Working designers review student portfolios one-on-one. Bring three projects.',
    when: 'Nov 6 · 7pm',
    clusters: ['design'],
    cta: 'RSVP',
  },
  {
    id: 'o10',
    title: 'Site walk: campus housing project',
    type: 'workshop',
    org: 'Associated General Contractors @ UCI',
    description: 'Hard-hat tour of an active build with the project engineers. Limited spots.',
    when: 'Nov 7 · 9am',
    clusters: ['build'],
    cta: 'RSVP',
  },
  {
    id: 'o11',
    title: 'Free clinic volunteer training',
    type: 'workshop',
    org: 'Health Professions Alliance',
    description: 'Two-hour onboarding for the Saturday free clinic. Counts toward clinical hours.',
    when: 'Oct 26',
    clusters: ['health'],
    cta: 'RSVP',
  },
  {
    id: 'o12',
    title: 'Mock trial open tryouts',
    type: 'competition',
    org: 'UCI Mock Trial',
    description: 'New members for the spring circuit. No experience needed, argue your heart out.',
    when: 'Nov 2',
    clusters: ['social', 'comms'],
    cta: 'Learn more',
  },
  {
    id: 'o13',
    title: 'Anteater pitch competition',
    type: 'competition',
    org: 'ANTrepreneur Center',
    description: 'Five minutes, any idea, real judges. Teams from every school welcome.',
    when: 'Apps close Nov 8',
    value: '$1,000 prize',
    clusters: ['venture', 'business', 'code'],
    url: 'https://antrepreneur.uci.edu', // verified 200
    cta: 'Learn more',
  },
  {
    id: 'o14',
    title: 'Grant-writing crash course',
    type: 'workshop',
    org: 'Undergrad Research Center',
    description: 'Write a fundable one-page proposal for service or research projects.',
    when: 'Nov 12',
    value: 'Free',
    clusters: ['ops', 'comms', 'science'],
    cta: 'RSVP',
  },
]

export const ICEBREAKERS = (name: string, projectName: string): string[] => [
  `Hey ${name.split(' ')[0]}! Down to team up for ${projectName}?`,
  `What's the best team you've been on, and what made it work?`,
  `I'm thinking we scope something small and actually finish it. In?`,
]
