import type { ProjectType } from '../types'

/**
 * Campus-wide skill taxonomy. Clusters keep the picker scannable and let
 * onboarding lead with the cluster that matches someone's major.
 */
export interface SkillCluster {
  id: string
  label: string
  skills: string[]
  /** major keywords that make this cluster someone's likely home turf */
  majors: string[]
}

export const SKILL_CLUSTERS: SkillCluster[] = [
  {
    id: 'code',
    label: 'Engineering & code',
    skills: ['Backend dev', 'Frontend dev', 'Mobile dev', 'Machine learning', 'Data engineering', 'Hardware', 'CAD & 3D modeling', 'Robotics'],
    majors: ['computer', 'informatics', 'software', 'data science', 'electrical', 'mechanical', 'aerospace', 'engineering'],
  },
  {
    id: 'business',
    label: 'Business & finance',
    skills: ['Financial Modeling', 'Accounting', 'Consulting', 'Sales', 'Strategy', 'Operations'],
    majors: ['business', 'finance', 'accounting', 'management', 'econ'],
  },
  {
    id: 'design',
    label: 'Design & arts',
    skills: ['Graphic Design', 'UX Design', 'Illustration', 'Film & Video', 'Photography', 'Music', 'Animation'],
    majors: ['art', 'design', 'film', 'media', 'music', 'dance', 'drama', 'fine arts'],
  },
  {
    id: 'science',
    label: 'Science & research',
    skills: ['Lab Research', 'Data Analysis', 'Statistics', 'Literature Review', 'Field Work'],
    majors: ['bio', 'chem', 'physics', 'neuro', 'earth', 'math', 'ecology'],
  },
  {
    id: 'comms',
    label: 'Writing & comms',
    skills: ['Writing', 'Editing', 'Marketing', 'Public Relations', 'Public Speaking', 'Social Media'],
    majors: ['english', 'literary', 'journalism', 'communication', 'humanities', 'history', 'philosophy'],
  },
  {
    id: 'social',
    label: 'People & policy',
    skills: ['Survey Design', 'Interviewing', 'Policy Analysis', 'Community Research', 'Advocacy', 'Legal Research', 'Debate'],
    majors: ['psych', 'socio', 'political', 'anthro', 'social', 'criminology', 'law', 'international'],
  },
  {
    id: 'health',
    label: 'Health & education',
    skills: ['Patient Care', 'Health Education', 'Tutoring', 'Curriculum Design'],
    majors: ['nursing', 'public health', 'pharm', 'education', 'kinesiology', 'medicine'],
  },
  {
    id: 'build',
    label: 'Construction & built environment',
    skills: ['Project Scheduling', 'Cost Estimating', 'Site Safety', 'BIM & Blueprints', 'Subcontractor Coordination', 'Surveying'],
    majors: ['construction', 'civil', 'architect', 'urban', 'planning'],
  },
  {
    id: 'ops',
    label: 'Events & ops',
    skills: ['Event Planning', 'Logistics', 'Project Management', 'Fundraising', 'Volunteer Coordination'],
    majors: [],
  },
  {
    id: 'venture',
    label: 'Startup & product',
    skills: ['Pitching', 'Product management', 'Growth marketing', 'Customer Research'],
    majors: ['entrepreneur'],
  },
]

export const ALL_SKILLS = SKILL_CLUSTERS.flatMap((c) => c.skills)

/** the cluster most likely home for a major; null when unmapped (callers
 * fall back to a broad general ordering, never the CS set) */
export function clusterForMajor(major: string): SkillCluster | null {
  const m = major.toLowerCase()
  // longest matching keyword wins, so "Construction Management" lands on
  // construction ('construction') rather than business ('management')
  let best: SkillCluster | null = null
  let bestLen = 0
  for (const c of SKILL_CLUSTERS) {
    for (const k of c.majors) {
      if (m.includes(k) && k.length > bestLen) {
        best = c
        bestLen = k.length
      }
    }
  }
  return best
}

/** one-line clarifications for labels that aren't self-explanatory */
export const SKILL_INFO: Record<string, string> = {
  'Product management': 'Scoping features, coordinating the team, prioritizing work',
  'Growth marketing': 'Getting a product in front of people and measuring what sticks',
  'BIM & Blueprints': 'Reading and modeling construction drawings',
  'Customer Research': 'Talking to users and buyers to find out what they need',
  'Field Work': 'Collecting data or samples outside the lab',
  'Consulting': 'Structuring a problem and recommending a plan for a client',
  Hardware: 'Circuits, sensors, soldering, physical prototypes',
  Surveying: 'Measuring and mapping a site',
}

/** per-skill evidence examples so the prompt matches the skill, not CS */
export const EVIDENCE_HINTS: Record<string, string> = {
  'Backend dev': 'e.g. built the API for our class project',
  'Frontend dev': 'e.g. built the site for a club I run',
  'Mobile dev': 'e.g. shipped a small app to TestFlight',
  'Machine learning': 'e.g. trained a model for a Kaggle competition',
  'Data engineering': 'e.g. cleaned and joined survey data for a lab',
  Hardware: 'e.g. wired the sensor rig for our design project',
  'CAD & 3D modeling': 'e.g. modeled the chassis for our design-build entry',
  Robotics: 'e.g. built the drivetrain for a competition bot',
  'Financial Modeling': 'e.g. built a three-statement model for a case comp',
  Accounting: 'e.g. kept the books for a student org budget',
  Consulting: 'e.g. case-comp semifinals with a market-entry rec',
  Sales: 'e.g. sold sponsorships for our club fair booth',
  Strategy: 'e.g. wrote the go-to-market plan for a case comp',
  Operations: 'e.g. ran the logistics for a 200-person event',
  'Graphic Design': 'e.g. designed the poster series for our spring show',
  'UX Design': 'e.g. prototyped the flows for a student startup',
  Illustration: 'e.g. drew the cover art for the campus magazine',
  'Film & Video': 'e.g. shot and edited a short for a showcase',
  Photography: 'e.g. shot event photos for two student orgs',
  Music: 'e.g. scored a student film or played in the pit',
  Animation: 'e.g. animated a 30-second title sequence',
  'Lab Research': 'e.g. ran assays two quarters in a research lab',
  'Data Analysis': 'e.g. analyzed our survey results in R for class',
  Statistics: 'e.g. ran the stats for a psych study writeup',
  'Literature Review': 'e.g. wrote the lit review for a UROP project',
  'Field Work': 'e.g. collected water samples for an ecology study',
  Writing: 'e.g. published two pieces in the campus paper',
  Editing: 'e.g. edited submissions for the lit journal',
  Marketing: 'e.g. ran the campaign for our club recruitment week',
  'Public Relations': 'e.g. handled press for a student production',
  'Public Speaking': 'e.g. presented our findings at the symposium',
  'Social Media': 'e.g. grew a club account past 1,000 followers',
  'Survey Design': 'e.g. designed the questionnaire for a class study',
  Interviewing: 'e.g. ran 10 user interviews for a capstone',
  'Policy Analysis': 'e.g. wrote a policy brief for a poli sci seminar',
  'Community Research': 'e.g. mapped needs for a neighborhood partner',
  Advocacy: 'e.g. organized a letter campaign for a campus issue',
  'Legal Research': 'e.g. cited case law in a mock-trial brief',
  Debate: 'e.g. competed at mock trial regionals',
  'Patient Care': 'e.g. clinical rotations or free-clinic volunteering',
  'Health Education': 'e.g. ran flu-shot outreach tabling for a quarter',
  Tutoring: 'e.g. tutored chem weekly at the learning center',
  'Curriculum Design': 'e.g. built the lesson plans for a youth program',
  'Project Scheduling': 'e.g. built the schedule for a studio build project',
  'Cost Estimating': 'e.g. estimated materials for a 12-unit build in class',
  'Site Safety': 'e.g. wrote the safety plan for a site visit',
  'BIM & Blueprints': 'e.g. modeled a floor plan in Revit for class',
  'Subcontractor Coordination': 'e.g. coordinated trades for a Habitat build day',
  Surveying: 'e.g. ran the total station for a surveying lab',
  'Event Planning': 'e.g. planned a 100-person club banquet',
  Logistics: 'e.g. handled vans and supplies for a service trip',
  'Project Management': 'e.g. kept a 5-person class project on schedule',
  Fundraising: 'e.g. raised $2k for a club through sponsors',
  'Volunteer Coordination': 'e.g. scheduled 30 volunteers for a beach cleanup',
  Pitching: 'e.g. pitched at a student demo night',
  'Product management': 'e.g. wrote the spec and ran standups for a team',
  'Growth marketing': 'e.g. doubled signups for a student event',
  'Customer Research': 'e.g. interviewed 15 students before we built anything',
}

/** court position labels per project domain — the court flexes, the metaphor stays */
export interface Position {
  code: string
  role: string
  x: number
  y: number
}

const SPOT_XY = [
  { x: 19, y: 40 },
  { x: 81, y: 40 },
  { x: 27, y: 75 },
  { x: 73, y: 75 },
  { x: 50, y: 56 },
]

const withXY = (labels: [string, string][]): Position[] =>
  labels.map(([code, role], i) => ({ code, role, ...SPOT_XY[i] }))

interface Domain {
  label: string
  you: { code: string; role: string }
  positions: Position[]
  teamSize: number
  suggestedRoles: string[]
}

export const DOMAINS: Record<ProjectType, Domain> = {
  hackathon: {
    label: 'hackathon',
    you: { code: 'PG', role: 'Floor General' },
    positions: withXY([
      ['SG', 'Sharpshooter'],
      ['SF', 'Wildcard'],
      ['PF', 'Workhorse'],
      ['C', 'Anchor'],
      ['6TH', 'Spark Plug'],
    ]),
    teamSize: 4,
    suggestedRoles: ['Backend dev', 'Frontend dev', 'Machine learning', 'Data engineering', 'UX Design', 'Graphic Design', 'Pitching', 'Hardware'],
  },
  sideproject: {
    label: 'side project',
    you: { code: 'PG', role: 'Floor General' },
    positions: withXY([
      ['SG', 'Sharpshooter'],
      ['SF', 'Wildcard'],
      ['PF', 'Workhorse'],
      ['C', 'Anchor'],
      ['6TH', 'Spark Plug'],
    ]),
    teamSize: 3,
    suggestedRoles: ['Frontend dev', 'Mobile dev', 'Backend dev', 'UX Design', 'Graphic Design', 'Marketing', 'Product management'],
  },
  study: {
    label: 'study group',
    you: { code: 'PG', role: 'Floor General' },
    positions: withXY([
      ['SG', 'Sharpshooter'],
      ['SF', 'Wildcard'],
      ['PF', 'Workhorse'],
      ['C', 'Anchor'],
      ['6TH', 'Spark Plug'],
    ]),
    teamSize: 3,
    suggestedRoles: ['Tutoring', 'Writing', 'Statistics', 'Public Speaking'],
  },
  class: {
    label: 'class project',
    you: { code: 'LEAD', role: 'Project Lead' },
    positions: withXY([
      ['RES', 'Researcher'],
      ['WRT', 'Writer'],
      ['ANA', 'Analyst'],
      ['PRE', 'Presenter'],
      ['ORG', 'Coordinator'],
    ]),
    teamSize: 4,
    suggestedRoles: ['Writing', 'Data Analysis', 'Public Speaking', 'Graphic Design', 'Project Management', 'Statistics', 'Editing'],
  },
  case: {
    label: 'case competition',
    you: { code: 'CAP', role: 'Team Captain' },
    positions: withXY([
      ['ANA', 'Analyst'],
      ['FIN', 'Finance'],
      ['STR', 'Strategy'],
      ['PRE', 'Presenter'],
      ['RES', 'Researcher'],
    ]),
    teamSize: 4,
    suggestedRoles: ['Financial Modeling', 'Consulting', 'Strategy', 'Public Speaking', 'Graphic Design', 'Data Analysis', 'Accounting'],
  },
  research: {
    label: 'research team',
    you: { code: 'PI', role: 'Lead' },
    positions: withXY([
      ['MTH', 'Methods'],
      ['DAT', 'Data'],
      ['LIT', 'Lit Review'],
      ['LAB', 'Lab'],
      ['WRT', 'Writing'],
    ]),
    teamSize: 4,
    suggestedRoles: ['Lab Research', 'Statistics', 'Data Analysis', 'Literature Review', 'Survey Design', 'Writing', 'Field Work'],
  },
  startup: {
    label: 'startup',
    you: { code: 'CEO', role: 'Founder' },
    positions: withXY([
      ['TECH', 'Builder'],
      ['DSN', 'Design'],
      ['GTM', 'Marketing'],
      ['FIN', 'Finance'],
      ['OPS', 'Operations'],
    ]),
    teamSize: 4,
    suggestedRoles: ['Product management', 'Pitching', 'Growth marketing', 'Backend dev', 'UX Design', 'Financial Modeling', 'Customer Research', 'Sales'],
  },
  film: {
    label: 'film crew',
    you: { code: 'DIR', role: 'Director' },
    positions: withXY([
      ['DP', 'Camera'],
      ['EDT', 'Editor'],
      ['SND', 'Sound'],
      ['PRD', 'Producer'],
      ['ART', 'Art Dept'],
    ]),
    teamSize: 5,
    suggestedRoles: ['Film & Video', 'Photography', 'Music', 'Writing', 'Illustration', 'Animation', 'Event Planning'],
  },
  performance: {
    label: 'production',
    you: { code: 'DIR', role: 'Director' },
    positions: withXY([
      ['PERF', 'Performer'],
      ['MUS', 'Music'],
      ['CHOR', 'Choreo'],
      ['STG', 'Stage Mgmt'],
      ['CST', 'Costume & Set'],
    ]),
    teamSize: 5,
    suggestedRoles: ['Music', 'Illustration', 'Event Planning', 'Marketing', 'Graphic Design', 'Fundraising'],
  },
  club: {
    label: 'club team',
    you: { code: 'PRES', role: 'President' },
    positions: withXY([
      ['VP', 'Vice President'],
      ['TRE', 'Treasurer'],
      ['EVT', 'Events'],
      ['COM', 'Comms'],
      ['OUT', 'Outreach'],
    ]),
    teamSize: 5,
    suggestedRoles: ['Event Planning', 'Social Media', 'Fundraising', 'Marketing', 'Accounting', 'Public Speaking', 'Volunteer Coordination'],
  },
  service: {
    label: 'service project',
    you: { code: 'ORG', role: 'Organizer' },
    positions: withXY([
      ['VOL', 'Volunteer Lead'],
      ['LOG', 'Logistics'],
      ['FND', 'Fundraising'],
      ['COM', 'Outreach'],
      ['DOC', 'Docs & Photos'],
    ]),
    teamSize: 5,
    suggestedRoles: ['Volunteer Coordination', 'Logistics', 'Fundraising', 'Social Media', 'Photography', 'Event Planning'],
  },
}

export const domainFor = (type: ProjectType): Domain => DOMAINS[type] ?? DOMAINS.hackathon
export const positionsFor = (type: ProjectType): Position[] => domainFor(type).positions
export const typeLabel = (type: ProjectType): string => domainFor(type).label

/**
 * Canonical major list (real UCI majors; Construction Management kept for
 * nearby/transfer programs — UCI itself doesn't offer it). Users store the
 * stable `id`, never a raw display string, so everything downstream can key
 * off it. 'other' is the escape hatch and maps to the general cluster order.
 */
export interface Major {
  id: string
  name: string
  cluster: string
}

const M = (id: string, name: string, cluster: string): Major => ({ id, name, cluster })

export const MAJORS: Major[] = [
  M('aerospace-eng', 'Aerospace Engineering', 'code'),
  M('anthropology', 'Anthropology', 'social'),
  M('art', 'Art', 'design'),
  M('bio-sci', 'Biological Sciences', 'science'),
  M('biochem', 'Biochemistry and Molecular Biology', 'science'),
  M('biomed-eng', 'Biomedical Engineering', 'code'),
  M('bus-admin', 'Business Administration', 'business'),
  M('bus-econ', 'Business Economics', 'business'),
  M('chem-eng', 'Chemical Engineering', 'code'),
  M('chemistry', 'Chemistry', 'science'),
  M('civil-eng', 'Civil Engineering', 'build'),
  M('cog-sci', 'Cognitive Sciences', 'social'),
  M('comp-eng', 'Computer Engineering', 'code'),
  M('comp-sci', 'Computer Science', 'code'),
  M('construction-mgmt', 'Construction Management', 'build'),
  M('crim', 'Criminology, Law and Society', 'social'),
  M('dance', 'Dance', 'design'),
  M('data-sci', 'Data Science', 'code'),
  M('drama', 'Drama', 'design'),
  M('earth-sys', 'Earth System Science', 'science'),
  M('econ', 'Economics', 'business'),
  M('education', 'Education Sciences', 'health'),
  M('electrical-eng', 'Electrical Engineering', 'code'),
  M('english', 'English', 'comms'),
  M('env-sci', 'Environmental Science and Policy', 'science'),
  M('film-media', 'Film and Media Studies', 'design'),
  M('gdim', 'Game Design and Interactive Media', 'design'),
  M('history', 'History', 'comms'),
  M('informatics', 'Informatics', 'code'),
  M('intl-studies', 'International Studies', 'social'),
  M('lit-journalism', 'Literary Journalism', 'comms'),
  M('materials-eng', 'Materials Science and Engineering', 'code'),
  M('math', 'Mathematics', 'science'),
  M('mech-eng', 'Mechanical Engineering', 'code'),
  M('music', 'Music', 'design'),
  M('neurobio', 'Neurobiology', 'science'),
  M('nursing', 'Nursing Science', 'health'),
  M('pharm-sci', 'Pharmaceutical Sciences', 'health'),
  M('philosophy', 'Philosophy', 'comms'),
  M('physics', 'Physics', 'science'),
  M('poli-sci', 'Political Science', 'social'),
  M('psych', 'Psychology', 'social'),
  M('pub-health', 'Public Health Sciences', 'health'),
  M('social-ecology', 'Social Ecology', 'social'),
  M('sociology', 'Sociology', 'social'),
  M('software-eng', 'Software Engineering', 'code'),
  M('spanish', 'Spanish', 'comms'),
  M('urban-studies', 'Urban Studies', 'build'),
  M('undeclared', 'Undeclared', 'other'),
  M('other', 'Other', 'other'),
]

export const majorById = (id?: string): Major | undefined =>
  id ? MAJORS.find((m) => m.id === id) : undefined

/** the user's home cluster: stable majorId first, keyword fallback for legacy strings */
export function clusterOf(user: { majorId?: string; major: string }): SkillCluster | null {
  const byId = majorById(user.majorId)
  if (byId) return SKILL_CLUSTERS.find((c) => c.id === byId.cluster) ?? null
  return clusterForMajor(user.major)
}

/** cross-domain skills almost every team wants — the "popular" row */
export const POPULAR_SKILLS = ['Public Speaking', 'Writing', 'Project Management', 'Social Media', 'Event Planning']
