export type SkillLevel = 1 | 2 | 3 // 1 familiar · 2 proficient · 3 strong

export interface Skill {
  name: string
  level: SkillLevel
  /** one-line "how I've used it" — unevidenced high levels are discounted in matching */
  evidence?: string
}

export interface ClassRef {
  code: string
  visible: boolean // opt-in: "open to team up in this class"
}

export type ProjectType =
  | 'class'
  | 'hackathon'
  | 'study'
  | 'sideproject'
  | 'case'
  | 'research'
  | 'startup'
  | 'film'
  | 'performance'
  | 'club'
  | 'service'

export interface User {
  id: string
  name: string
  /** the @uci.edu address the account signed in with; only ever set for `me` */
  email?: string
  photoUrl: string
  year: string // "3rd year" — empty until the user sets it
  major: string // display name, derived from majorId when set; empty until set
  /** stable id from MAJORS — the value everything filters on */
  majorId?: string
  bio: string
  lookingFor?: string
  skills: Skill[]
  classes: ClassRef[]
  /** self-reported UCI clubs/orgs — never verified, shown so people can
   * find teammates in their orgs. Opt-in by adding. */
  clubs?: string[]
  /**
   * What they want to DO on a team, from TEAM_ROLES. Domain-neutral on
   * purpose: it's the filter that makes a 300-person lecture browsable, so it
   * has to mean the same thing across every school. Not the same as skills.
   */
  desiredRoles?: string[]
  commitment: 1 | 2 | 3 | 4 // casual … intense
  /**
   * working-style axes, each 0..1:
   * [planner↔improviser, early↔night, lead↔support, async↔sync, ship-fast↔polish]
   * undefined = quiz skipped → style compatibility is excluded from scoring
   */
  style?: number[]
  /** opt-out for the soft year-proximity factor; default true. Never a hard filter. */
  matchOnYear?: boolean
  /** self-serve 2FA for the TeamUp account (TOTP secret, base32) */
  totpSecret?: string
  totpEnabled?: boolean
  lastActiveDaysAgo: number
  onFullTeam: boolean
  interestedEventIds: string[]
  preferredTypes: ProjectType[]
  /** demo-only: drafts you back a few seconds after you draft them */
  willReciprocate?: boolean
  cannedReply: string
}

export interface Project {
  id: string
  ownerId: string
  name: string
  type: ProjectType
  teamSize: number // 2–6, set by creator
  neededRoles: string[]
  eventId?: string
  classCode?: string
  deadline?: string
  blurb?: string
  /** the owner's own position label (they occupy the point) */
  ownerRole?: string
}

export interface CampusEvent {
  id: string
  name: string
  /** photo backdrop for the Home card — swap in real event imagery later */
  imageUrl?: string
  type: string
  date: string
  time?: string
  location: string
  /** maps link for the venue */
  mapUrl?: string
  teamsForming: number
  hot?: boolean
  description?: string
  deadline?: string
  cost?: string
  teamRules?: string
  bring?: string
  prizes?: string
  organizer?: string
  contact?: string
  /**
   * external registration link (Eventbrite/Devpost/Google Form/UCI portal).
   * Real in-app registration would require integrating each provider's API;
   * we deep-link out instead. Absent = registration not open yet.
   */
  registrationUrl?: string
  /** skill-cluster ids this event is most relevant to; [] = all-campus */
  domains?: string[]
}

export type OpportunityType = 'perk' | 'club' | 'workshop' | 'competition' | 'info'

/**
 * A professional/participatory opportunity (club recruiting, claimable perk,
 * workshop, competition, info session). SEED-POPULATED in the tester: this
 * content has no single fetchable source — real perks sit behind vendor
 * verification and club promos live in Discord/Instagram — so real listings
 * arrive later via a curation/admin tool or club partnerships.
 */
export interface Opportunity {
  id: string
  title: string
  type: OpportunityType
  org: string
  description: string
  /** value tag shown on the card, e.g. "Free" or "$1,000 prize" */
  value?: string
  /** expiry or event date, display string */
  when?: string
  /** skill-cluster ids this is relevant to; [] = all-campus */
  clusters: string[]
  /** verified-real destination; sample listings have none or link to a
   * real institutional page for context */
  url?: string
  /** true ONLY for genuinely real, publicly available student offers with a
   * verified link (e.g. GitHub Student Pack). Everything else renders with a
   * SAMPLE chip and no claim action — we never fake a transaction. */
  real?: boolean
  cta: 'Claim' | 'Learn more' | 'RSVP'
}

export type DraftTarget = 'court' | 'bench'

export interface Draft {
  byUserId: string
  targetUserId: string
  target: DraftTarget
}

export type SpotStatus = 'open' | 'pending' | 'confirmed'

/** one position on a court: the role it needs, who's slotted, and whether
 * both sides have agreed (joining is always a mutual accept) */
export interface CourtSpot {
  roleLabel: string
  occupantId: string | null
  status: SpotStatus
}

export interface Court {
  projectId: string
  ownerId: string
  spots: CourtSpot[] // length === teamSize - 1 (the owner holds the point)
  bench: string[] // owner's private shortlist — no consent involved
}

/** the two-sided handshake: owner invites, or candidate requests to join */
export interface TeamInvite {
  id: string
  projectId: string
  userId: string // the candidate
  direction: 'invite' | 'request'
  status: 'pending' | 'accepted' | 'declined'
}

/** another student's team that's recruiting — the target of an outbound
 * join request. Same mutual-accept rule, from the other side: you ask,
 * the owner accepts, THEN you're on. */
export interface OpenTeam {
  id: string
  ownerId: string
  name: string
  type: ProjectType
  eventId?: string
  pitch: string
  size: number
  /** members already on the team, owner included */
  filled: number
  openRoles: string[]
}

/** my outbound ask to join someone else's team */
export interface JoinRequest {
  id: string
  teamId: string
  roleLabel: string
  status: 'pending' | 'accepted' | 'declined'
}

export type MatchStrength = 'starter' | 'mixed' | 'bench'

export interface Match {
  id: string
  userId: string // the other person
  projectId: string
  strength: MatchStrength
}

export interface Message {
  id: string
  matchId: string
  fromId: string
  text: string
  ts: number
}

/** user-created group chat — explicit invitation only, never auto-generated
 * from club fields (club membership is self-reported and unverified) */
export interface GroupChat {
  id: string
  name: string
  /** generated tile hue (reuses the Avatar gen: system) */
  imageHue: number
  memberIds: string[] // excludes the creator (me)
  createdBy: string
}

export interface FindScope {
  kind: 'all' | 'event' | 'class'
  id?: string // eventId or class code
}
