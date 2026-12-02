import type { ProjectType } from '../types.js'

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

/**
 * Campus-wide skill taxonomy. Clusters keep the picker scannable and let
 * onboarding lead with the cluster that matches someone's major.
 *
 * ORDERED ALPHABETICALLY BY LABEL ON PURPOSE. This list used to start with
 * software, which is what the "browse by area" picker shows first to anyone
 * without a major set — a thumb on the scale for one school out of twelve.
 * Alphabetical is arbitrary, and arbitrary is the point.
 */
export const SKILL_CLUSTERS: SkillCluster[] = [
  {
    id: 'business',
    label: 'Business & finance',
    skills: ['Financial Modeling', 'Accounting', 'Consulting', 'Sales', 'Strategy', 'Operations'],
    majors: ['business', 'finance', 'accounting', 'management', 'econ'],
  },
  {
    id: 'build',
    label: 'Construction & built environment',
    skills: ['Project Scheduling', 'Cost Estimating', 'Site Safety', 'BIM & Blueprints', 'Subcontractor Coordination', 'Surveying'],
    majors: ['construction', 'civil', 'architect', 'urban', 'planning'],
  },
  {
    id: 'design',
    label: 'Design & arts',
    skills: ['Graphic Design', 'UX Design', 'Illustration', 'Film & Video', 'Photography', 'Music', 'Animation'],
    majors: ['art', 'design', 'film', 'media', 'music', 'dance', 'drama', 'fine arts'],
  },
  {
    id: 'making',
    label: 'Engineering & making',
    skills: ['Hardware', 'CAD & 3D modeling', 'Robotics', 'Circuits & electronics', 'Prototyping', 'Testing & measurement', 'MATLAB'],
    majors: ['mechanical', 'aerospace', 'materials science', 'biomedical', 'chemical engineering', 'electrical'],
  },
  {
    id: 'ops',
    label: 'Events & ops',
    skills: ['Event Planning', 'Logistics', 'Project Management', 'Fundraising', 'Volunteer Coordination'],
    majors: [],
  },
  {
    id: 'health',
    label: 'Health & education',
    skills: ['Patient Care', 'Health Education', 'Tutoring', 'Curriculum Design'],
    majors: ['nursing', 'public health', 'pharm', 'education', 'kinesiology', 'medicine'],
  },
  {
    id: 'social',
    label: 'People & policy',
    skills: ['Survey Design', 'Interviewing', 'Policy Analysis', 'Community Research', 'Advocacy', 'Legal Research', 'Debate'],
    majors: ['psych', 'socio', 'political', 'anthro', 'social', 'criminology', 'law', 'international'],
  },
  {
    id: 'science',
    label: 'Science & research',
    skills: ['Lab Research', 'Data Analysis', 'Statistics', 'Literature Review', 'Field Work', 'R', 'Python'],
    majors: ['bio', 'chem', 'physics', 'neuro', 'earth', 'math', 'ecology'],
  },
  {
    id: 'code',
    label: 'Software & data',
    // roles first, then the languages and frameworks people actually list on
    // a resume, so "I know React" doesn't have to be typed in by hand
    skills: [
      'Backend dev', 'Frontend dev', 'Mobile dev', 'Machine learning', 'Data engineering',
      'Python', 'Java', 'C++', 'C', 'JavaScript', 'TypeScript', 'React', 'Node.js',
      'SQL', 'HTML & CSS', 'Swift', 'Kotlin', 'C#', 'Go', 'Rust',
    ],
    // NOT a general 'engineering' keyword. This cluster used to swallow every
    // engineering discipline, so a mechanical engineer was offered Backend dev
    // and Machine learning as their home skills — the single biggest piece of
    // "this app is for CS students" left in the data.
    majors: ['computer science', 'informatics', 'software', 'data science', 'computer engineering'],
  },
  {
    id: 'venture',
    label: 'Startup & product',
    skills: ['Pitching', 'Product management', 'Growth marketing', 'Customer Research'],
    majors: ['entrepreneur'],
  },
  {
    id: 'comms',
    label: 'Writing & comms',
    skills: ['Writing', 'Editing', 'Marketing', 'Public Relations', 'Public Speaking', 'Social Media'],
    majors: ['english', 'literary', 'journalism', 'communication', 'humanities', 'history', 'philosophy'],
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
  Prototyping: 'Building rough physical versions to test an idea',
  'Testing & measurement': 'Instruments, tolerances, and whether it actually holds',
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
  'Circuits & electronics': 'e.g. designed and etched a PCB for a lab project',
  Prototyping: 'e.g. machined and iterated three versions of a part',
  'Testing & measurement': 'e.g. ran tensile tests and wrote up the results',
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

// A class project, not a hackathon: it's the one project type every major on
// campus actually has. The old fallback quietly made 'tech' the default shape
// of an unknown project.
export const domainFor = (type: ProjectType): Domain => DOMAINS[type] ?? DOMAINS.class
export const positionsFor = (type: ProjectType): Position[] => domainFor(type).positions
export const typeLabel = (type: ProjectType): string => domainFor(type).label

/**
 * Canonical major list: every UCI undergraduate major in the 2026-27 catalog
 * (Anteater API, /v2/rest/programs/majors, checked 2026-11-24), plus
 * Construction Management for nearby/transfer programs, which UCI itself
 * doesn't offer. Users store the stable `id`, never a raw display string, so
 * everything downstream can key off it. 'other' is the escape hatch and maps
 * to the general cluster order.
 *
 * It was a hand-picked ~50 until then, which left out Computer Science and
 * Engineering among 37 others: a student with no row here can only pick
 * Other, and gets no field-specific events or ranking.
 *
 * NEVER rename an entry. Setup finds a stored major by its display NAME, so a
 * renamed row orphans everyone who picked it. Two predate the catalog's
 * current names: 'Earth System Science' (now "Environmental and Earth System
 * Science") and 'Urban Studies' (now "Urban Studies, Planning, and Policy").
 */
export interface Major {
  id: string
  name: string
  cluster: string
}

const M = (id: string, name: string, cluster: string): Major => ({ id, name, cluster })

export const MAJORS: Major[] = [
  M('aerospace-eng', 'Aerospace Engineering', 'making'),
  M('african-american-studies', 'African-American Studies', 'social'),
  M('anthropology', 'Anthropology', 'social'),
  M('applied-comp-math', 'Applied and Computational Mathematics', 'science'),
  M('applied-physics', 'Applied Physics', 'science'),
  M('art', 'Art', 'design'),
  M('art-history', 'Art History', 'comms'),
  M('asian-american-studies', 'Asian American Studies', 'social'),
  M('biochem', 'Biochemistry and Molecular Biology', 'science'),
  M('bio-sci', 'Biological Sciences', 'science'),
  M('bio-education', 'Biology/Education', 'science'),
  M('biomed-eng', 'Biomedical Engineering', 'making'),
  M('biomed-eng-premed', 'Biomedical Engineering: Premedical', 'making'),
  M('bus-admin', 'Business Administration', 'business'),
  M('bus-econ', 'Business Economics', 'business'),
  M('bim', 'Business Information Management', 'business'),
  M('chem-eng', 'Chemical Engineering', 'making'),
  M('chemistry', 'Chemistry', 'science'),
  M('chicano-latino-studies', 'Chicano/Latino Studies', 'social'),
  M('chinese-studies', 'Chinese Studies', 'comms'),
  M('civil-eng', 'Civil Engineering', 'build'),
  M('classics', 'Classics', 'comms'),
  M('cog-sci', 'Cognitive Sciences', 'social'),
  M('comp-lit', 'Comparative Literature', 'comms'),
  M('comp-eng', 'Computer Engineering', 'code'),
  M('comp-sci', 'Computer Science', 'code'),
  M('cse', 'Computer Science and Engineering', 'code'),
  M('construction-mgmt', 'Construction Management', 'build'),
  M('crim', 'Criminology, Law and Society', 'social'),
  M('dance', 'Dance', 'design'),
  M('dance-choreography', 'Dance Choreography', 'design'),
  M('dance-performance', 'Dance Performance', 'design'),
  M('data-sci', 'Data Science', 'code'),
  M('dev-cell-bio', 'Developmental and Cell Biology', 'science'),
  M('drama', 'Drama', 'design'),
  M('earth-sys', 'Earth System Science', 'science'),
  M('east-asian-cultures', 'East Asian Cultures', 'comms'),
  M('ecology-evo-bio', 'Ecology and Evolutionary Biology', 'science'),
  M('econ', 'Economics', 'business'),
  M('education', 'Education Sciences', 'health'),
  M('electrical-eng', 'Electrical Engineering', 'making'),
  M('english', 'English', 'comms'),
  M('env-eng', 'Environmental Engineering', 'build'),
  M('env-sci', 'Environmental Science and Policy', 'science'),
  M('european-studies', 'European Studies', 'comms'),
  M('exercise-sci', 'Exercise Sciences', 'health'),
  M('film-media', 'Film and Media Studies', 'design'),
  M('french', 'French', 'comms'),
  M('gdim', 'Game Design and Interactive Media', 'design'),
  M('gender-sexuality-studies', 'Gender and Sexuality Studies', 'social'),
  M('genetics', 'Genetics', 'science'),
  M('german-studies', 'German Studies', 'comms'),
  M('global-cultures', 'Global Cultures', 'comms'),
  M('history', 'History', 'comms'),
  M('human-bio', 'Human Biology', 'science'),
  M('informatics', 'Informatics', 'code'),
  M('ics', 'Information and Computer Science', 'code'),
  M('intl-studies', 'International Studies', 'social'),
  M('japanese', 'Japanese Language and Literature', 'comms'),
  M('korean', 'Korean Literature and Culture', 'comms'),
  M('language-sci', 'Language Science', 'social'),
  M('lit-journalism', 'Literary Journalism', 'comms'),
  M('materials-eng', 'Materials Science and Engineering', 'making'),
  M('math', 'Mathematics', 'science'),
  M('mech-eng', 'Mechanical Engineering', 'making'),
  M('micro-immuno', 'Microbiology and Immunology', 'science'),
  M('music', 'Music', 'design'),
  M('music-performance', 'Music Performance', 'design'),
  M('music-theatre', 'Music Theatre', 'design'),
  M('neurobio', 'Neurobiology', 'science'),
  M('nursing', 'Nursing Science', 'health'),
  M('pharm-sci', 'Pharmaceutical Sciences', 'health'),
  M('philosophy', 'Philosophy', 'comms'),
  M('physics', 'Physics', 'science'),
  M('poli-sci', 'Political Science', 'social'),
  M('psych', 'Psychology', 'social'),
  M('pub-health-policy', 'Public Health Policy', 'health'),
  M('pub-health', 'Public Health Sciences', 'health'),
  M('quant-econ', 'Quantitative Economics', 'business'),
  M('religious-studies', 'Religious Studies', 'comms'),
  M('social-ecology', 'Social Ecology', 'social'),
  M('social-policy', 'Social Policy & Public Service', 'social'),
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

/**
 * What someone wants to DO on a team, declared on their own profile.
 *
 * Deliberately domain-neutral and short. The per-spot labels a team picks
 * (Sharpshooter, DP, Analyst) are flavour and differ per project type, so they
 * can't filter a mixed pool — a 300-person lecture needs one vocabulary that
 * means the same thing to a dancer and a civil engineer.
 *
 * Distinct from skills: skills are what you CAN do, this is what you WANT to
 * be. Someone with design skills may still want to be the presenter.
 */
export const TEAM_ROLES = [
  'Builder',
  'Designer',
  'Researcher',
  'Writer',
  'Presenter',
  'Organiser',
  'Analyst',
] as const

export const ROLE_INFO: Record<string, string> = {
  Builder: 'Makes the thing itself: code, hardware, a set, a prototype',
  Designer: 'How it looks and feels',
  Researcher: 'Finds out what\u2019s true before the team commits',
  Writer: 'Words: the report, the script, the pitch copy',
  Presenter: 'Speaks for the team when it counts',
  Organiser: 'Keeps the schedule, the logistics, and everyone moving',
  Analyst: 'Numbers, models, and what the data actually says',
}

/** cross-domain skills almost every team wants — the "popular" row */
export const POPULAR_SKILLS = ['Public Speaking', 'Writing', 'Project Management', 'Social Media', 'Event Planning']
