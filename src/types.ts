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
  /** Previously completed courses, distinct from current classes. */
  completedClasses?: string[]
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
  /**
   * "let others find you without building a court"; default true.
   *
   * It lives on the user, not in UI state, because it is a stored preference
   * like matchOnYear. It used to be a top-level store field initialised to
   * true, which meant the switch always came up ON no matter what the row
   * said — the write worked and the read never happened.
   */
  openToJoin?: boolean
  /** self-serve 2FA for the TeamUp account (TOTP secret, base32) */
  totpSecret?: string
  totpEnabled?: boolean
  lastActiveDaysAgo: number
  /**
   * Already on a team with no seat left — computed from the roster, not
   * stored. A soft availability signal for the matcher's activity factor,
   * never a filter: someone on a full hackathon team may still want a class
   * project.
   */
  onFullTeam: boolean
  interestedEventIds: string[]
  preferredTypes: ProjectType[]
}

export interface CampusEvent {
  id: string
  name: string
  /** photo backdrop for the Home card — swap in real event imagery later */
  imageUrl?: string
  /** ms; when it entered the catalog. The bell's "new event" is measured on this. */
  addedAt?: number
  type: string
  /**
   * Display string as curated ('Oct 17-18', 'Nov 1'), with no year in it.
   *
   * Never compare this to anything. It is prose for the card, and it is why
   * every event on Home was months stale: there was no machine-readable date
   * on an event at all, so nothing COULD filter the past out. `startsOn` is
   * the one to sort and filter by.
   */
  date: string
  /** ISO `YYYY-MM-DD`, the real date the event begins. Sort and filter on this. */
  startsOn?: string
  /** ISO `YYYY-MM-DD` for a multi-day event; absent means it ends on startsOn. */
  endsOn?: string
  /**
   * ISO `YYYY-MM-DD` registration closes, when the `deadline` prose names a
   * firm date. Absent where there is no deadline, or where it is prose a date
   * cannot capture ('walk-ins welcome', 'submissions closed; attendance open')
   * — several of these events let you turn up after signups shut, so this
   * going past does NOT mean the event should disappear.
   */
  registrationClosesOn?: string
  time?: string
  location: string
  /** maps link for the venue */
  mapUrl?: string
  /** counted by the API from real teams at this event, never curated */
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
  /** value tag shown on the card, e.g. "Free" or "Up to $500" */
  value?: string
  /** prose for the card: 'Apply by Dec 4', 'Rolling' */
  when?: string
  /** ISO `YYYY-MM-DD` the deadline falls on, where there is a firm one */
  closesOn?: string
  /** ms; when it entered the catalog. The bell's "new" is measured on this. */
  addedAt?: number
  /** skill-cluster ids this is relevant to; [] = all-campus */
  clusters: string[]
  /** the provider's own page. Every listing has one: nothing here is a sample. */
  url: string
  cta: 'Claim' | 'Learn more' | 'Apply' | 'RSVP'
}

/**
 * ============================ v2 TEAM MODEL ============================
 * See docs/team-model.md. Two layers, deliberately different in weight:
 *
 *   DISCOVERY  casual, reversible. Find → interest → mutual = Match → chat.
 *              A match is a connection between two PEOPLE. It says nothing
 *              about teams.
 *   TEAMS      formal. One owner. Joined only by an explicit request or
 *              invite that the other side accepts. Never by a gesture.
 *
 * v1 modelled "my team" (Project + Court) and "other people's teams"
 * (OpenTeam) as unrelated types, and nothing could create an OpenTeam — they
 * were seeded fiction. That contradiction is what made the bench incoherent:
 * it was half-connect, half-join, so it read as neither.
 * =======================================================================
 */

/** open = listed and accepts requests · invite = unlisted, owner invites only */
export type TeamVisibility = 'open' | 'invite'

/**
 * A team. ONE type for every team on campus, whoever owns it.
 * `roles` are the labels for the non-owner spots — flavour, not commitments.
 */
export interface Team {
  id: string
  ownerId: string
  name: string
  type: ProjectType
  /** total seats including the owner, 2–6 */
  size: number
  /** spot labels for the non-owner seats, in order */
  roles: string[]
  /** the owner's own label */
  ownerRole?: string
  visibility: TeamVisibility
  eventId?: string
  classCode?: string
  deadline?: string
  blurb?: string
}

/** `pending` = one side has agreed, `confirmed` = both have */
export type MemberStatus = 'pending' | 'confirmed'

export interface TeamMember {
  teamId: string
  userId: string
  roleLabel: string
  status: MemberStatus
  /** ms; when they took the seat. Dates "joined your court" on the bell. */
  joinedAt?: number
}

/**
 * The two-sided handshake. `request` = they asked to join; `invite` = the
 * owner asked them. Either way the OTHER side has to accept.
 *
 * `attempts` backs the throttle: 3 requests, a week's cooldown, one final
 * try, then never again for that team. The cap applies to requests only —
 * an owner can always invite someone who has run out of requests, or three
 * unlucky declines would permanently block a team from recruiting someone
 * it later decides it wants.
 */
export interface JoinRequest {
  id: string
  teamId: string
  userId: string
  roleLabel: string
  direction: 'request' | 'invite'
  /** 'withdrawn': the sender took their request back (it still counts toward the throttle) */
  status: 'pending' | 'accepted' | 'declined' | 'withdrawn'
  /** requests this person has made to this team, declines included */
  attempts: number
  /** epoch ms; set when a cooldown starts */
  blockedUntil?: number
  /** no further requests ever, for this team */
  exhausted?: boolean
  /** ms; when it was sent. Dates the bell's "invited you" / "asked to join". */
  createdAt?: number
  /** ms; when it was accepted or declined. Absent while pending. */
  answeredAt?: number
}

/**
 * A swipe. `yes` = want to connect, `later` = send to the back of the grid.
 * `later` is a DEMOTE, never a block: in a 30-person class, passing on
 * someone before they've written a bio must not remove them from the only
 * pool there is.
 */
export interface Interest {
  fromId: string
  toId: string
  choice: 'yes' | 'later'
  /** ms; when this swipe was last made. Dates matches on the bell. */
  ts?: number
}

/**
 * Mutual `yes`. A connection between two people — NOT a roster seat.
 * (v1's Match carried projectId and strength; both are gone.)
 */
export interface Match {
  id: string
  /** the other person, from the viewer's perspective */
  userId: string
}

export interface Message {
  id: string
  matchId: string
  fromId: string
  text: string
  ts: number
  /** set on a court invite: renders as a card that opens that court */
  teamId?: string
  /**
   * Client-only, on your own message before the server has it. Absent means
   * stored. A failed send used to look exactly like a sent one: the bubble
   * stayed, the composer cleared, and nothing reached anyone (QA audit H2).
   */
  status?: 'sending' | 'failed'
}

/** user-created group chat — explicit invitation only, never auto-generated
 * from club fields (club membership is self-reported and unverified) */
/**
 * A group thread, as the client sees it. Projected from the server's
 * `threads` rows (kind 'group'), not client state — group chats used to exist
 * only in memory and vanished on reload.
 */
export interface GroupChat {
  id: string
  name: string
  /** generated tile hue (reuses the Avatar gen: system) */
  imageHue: number
  memberIds: string[] // excludes me
  createdBy: string
}

/**
 * A chat thread exactly as the API returns it. A match thread's id is derived
 * from both member ids (matchThreadId), so both sides name it identically.
 */
export interface Thread {
  id: string
  kind: 'match' | 'group'
  name?: string
  imageHue?: number
  createdBy?: string
  memberIds: string[]
}

/**
 * A notice for something that left no row behind: someone left or was
 * removed, a team was disbanded or handed over, an invite withdrawn, a group
 * membership changed. Stored server-side in `notice_log`; the bell merges
 * these with the notices it reads off live rows.
 */
export interface LoggedNotice {
  id: string
  kind:
    | 'left'
    | 'removed'
    | 'disbanded'
    | 'transferred'
    | 'invite-withdrawn'
    | 'group-added'
    | 'group-removed'
    | 'role-changed'
  /** the team or group name AT THE TIME: the team itself may be gone */
  label: string
  /** extra words for the notice: a role change's new role */
  detail?: string
  /** who did it; absent if their account has since been deleted */
  actorId?: string
  /** who it was done to: the person who left, was removed, or now owns it */
  subjectId?: string
  teamId?: string
  threadId?: string
  ts: number
}

export interface FindScope {
  kind: 'all' | 'event' | 'class'
  id?: string // eventId or class code
}
