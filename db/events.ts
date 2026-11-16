import type { CampusEvent } from '../src/types.ts'

/** `teamsForming` is counted from real teams by the API, never curated here */
type CatalogEvent = Omit<CampusEvent, 'teamsForming'>

/**
 * The campus event catalog — the SOURCE for the `events` table, not client
 * state. `npm run db:push` upserts these rows; the app only ever reads the
 * catalog back from `GET /api/events`.
 *
 * It lives under db/ rather than src/data/ for that reason: it used to double
 * as the client's offline copy, which meant the app could show events while
 * failing to reach the database, so "what's on campus" had two answers that
 * could disagree. Curated by hand today; written by an admin tool later.
 *
 * Ids stay short and human ('e1') because teams reference them.
 *
 * `date` is prose for the card and has no year in it. `startsOn` is the real
 * one — the app filters and sorts on it, and WITHOUT it every event here went
 * on being advertised on Home months after it happened. A new entry needs
 * `startsOn` or it will be treated as undated and shown regardless.
 *
 * Everything below is fall quarter 2026 and has now passed, so Home shows its
 * empty state until this list gains future events.
 */
export const EVENT_CATALOG: CatalogEvent[] = [
  {
    id: 'e1',
    name: 'ZotHacks',
    imageUrl: 'https://images.unsplash.com/photo-1504384308090-c894fdcc538d?auto=format&fit=crop&w=800&q=60',
    type: 'Hackathon',
    date: 'Oct 17–18',
    startsOn: '2026-10-17',
    endsOn: '2026-10-18',
    registrationClosesOn: '2026-10-10',
    time: 'Sat 9am – Sun 5pm',
    location: 'Donald Bren Hall',
    mapUrl: 'https://maps.google.com/?q=Donald+Bren+Hall+UCI',
    hot: true,
    description:
      'A 36-hour beginner-friendly hackathon. Build anything: an app, a game, hardware. Mentors and workshops all weekend, no experience required.',
    deadline: 'Register by Oct 10',
    cost: 'Free, meals included',
    teamRules: 'Teams of 2 to 4. Solo signups get matched at kickoff.',
    bring: 'Laptop, charger, student ID. Sleeping bag optional but wise.',
    prizes: 'Top 3 overall, best beginner, best design',
    organizer: 'Hack at UCI',
    contact: 'team@hackuci.com',
    registrationUrl: 'https://zothacks.com', // verified 200 (/register 404s)
    domains: ['code', 'design', 'venture'],
  },
  {
    id: 'e2',
    name: 'Merage Case Classic',
    imageUrl: 'https://images.unsplash.com/photo-1556761175-b413da4baf72?auto=format&fit=crop&w=800&q=60',
    type: 'Case competition',
    date: 'Oct 25',
    startsOn: '2026-10-25',
    registrationClosesOn: '2026-10-20',
    time: '10am – 6pm',
    location: 'Merage School',
    mapUrl: 'https://maps.google.com/?q=Merage+School+of+Business+UCI',
    hot: true,
    description:
      'A one-day business case competition. Teams get the case at 10am and present to a judge panel of alumni and local executives by 4pm.',
    deadline: 'Register by Oct 20',
    cost: 'Free for UCI students',
    teamRules: 'Teams of 3 to 4, any major welcome.',
    bring: 'Business casual, laptop for slides.',
    prizes: '$1,500 first place, $500 runner-up',
    organizer: 'Merage Undergraduate Council',
    contact: 'caseclassic@merage.uci.edu',
    domains: ['business', 'venture', 'social'],
  },
  {
    id: 'e3',
    name: 'Open Studio Night',
    imageUrl: 'https://images.unsplash.com/photo-1513364776144-60967b0f800f?auto=format&fit=crop&w=800&q=60',
    type: 'Art & design show',
    date: 'Nov 1',
    startsOn: '2026-11-01',
    registrationClosesOn: '2026-10-25',
    time: '6pm – 10pm',
    location: 'Claire Trevor School',
    mapUrl: 'https://maps.google.com/?q=Claire+Trevor+School+of+the+Arts+UCI',
    description:
      'Studios across the arts school open their doors. Show work, find collaborators for winter productions, or join a crew forming for spring.',
    deadline: 'Exhibitor signup by Oct 25; walk-ins welcome to attend',
    cost: 'Free',
    teamRules: 'Crews form on the spot; exhibit solo or as a group.',
    bring: 'Portfolio or reel on your phone is plenty.',
    organizer: 'Claire Trevor Student Council',
    contact: 'ctsa-events@uci.edu',
    domains: ['design', 'comms'],
  },
  {
    id: 'e4',
    name: 'UROP Research Symposium',
    imageUrl: 'https://images.unsplash.com/photo-1532094349884-543bc11b234d?auto=format&fit=crop&w=800&q=60',
    type: 'Research symposium',
    date: 'Nov 8',
    startsOn: '2026-11-08',
    time: '11am – 4pm',
    location: 'Student Center',
    mapUrl: 'https://maps.google.com/?q=UCI+Student+Center',
    description:
      'Undergraduate research from every school. Browse posters, meet lab groups recruiting for winter, and find co-authors for spring projects.',
    deadline: 'Poster submissions closed; attendance open',
    cost: 'Free',
    teamRules: 'Lab groups typically take 1 to 3 undergrads.',
    bring: 'Questions. Faculty mentors are around all afternoon.',
    organizer: 'UROP',
    contact: 'urop@uci.edu',
    registrationUrl: 'https://urop.uci.edu/symposium', // verified 200
    domains: ['science', 'social', 'health'],
  },
  {
    id: 'e5',
    name: 'ANTrepreneur Pitch Night',
    imageUrl: 'https://images.unsplash.com/photo-1475721027785-f74eccf877e2?auto=format&fit=crop&w=800&q=60',
    type: 'Pitch night',
    date: 'Nov 13',
    startsOn: '2026-11-13',
    registrationClosesOn: '2026-11-06',
    time: '6pm – 9pm',
    location: 'The Cove',
    mapUrl: 'https://maps.google.com/?q=The+Cove+UCI',
    description:
      'Student founders pitch to a panel and a room full of potential teammates. Come to pitch, or come to get recruited.',
    deadline: 'Pitch slots by Nov 6; audience walk-in',
    cost: 'Free, pizza after',
    teamRules: 'Pitch solo or as a team of up to 4.',
    prizes: '$1,000 grant for the crowd favorite',
    organizer: 'ANTrepreneur Center',
    contact: 'antrepreneur@uci.edu',
    registrationUrl: 'https://antrepreneur.uci.edu', // verified 200 (/pitch-night 404s)
    domains: ['venture', 'business', 'code'],
  },
  {
    id: 'e6',
    name: 'Fall Club Fair',
    imageUrl: 'https://images.unsplash.com/photo-1523580494863-6f3031224c94?auto=format&fit=crop&w=800&q=60',
    type: 'Club fair',
    date: 'Oct 21',
    startsOn: '2026-10-21',
    time: '10am – 3pm',
    location: 'Aldrich Park',
    mapUrl: 'https://maps.google.com/?q=Aldrich+Park+UCI',
    description:
      'Hundreds of orgs tabling in the park. The fastest way to find a team that already exists, or the people to start one with.',
    cost: 'Free',
    teamRules: 'No rules. Wander.',
    organizer: 'Campus Organizations',
    contact: 'clubs@uci.edu',
    domains: [],
  },
  {
    id: 'e7',
    name: 'Anteater Service Day',
    imageUrl: 'https://images.unsplash.com/photo-1559027615-cd4628902d4a?auto=format&fit=crop&w=800&q=60',
    type: 'Service project',
    date: 'Nov 15',
    startsOn: '2026-11-15',
    registrationClosesOn: '2026-11-12',
    time: '8am – 2pm',
    location: 'Meet at Ring Road',
    description:
      'A morning of service across Orange County: park restoration, food bank sorting, and a Habitat build site. Crews of six with a lead.',
    deadline: 'Sign up by Nov 12 so we can plan vans',
    cost: 'Free, lunch provided',
    teamRules: 'Crews of 6. Friends can request the same site.',
    bring: 'Closed-toe shoes, water bottle, sunscreen.',
    organizer: 'Volunteer Programs',
    contact: 'service@uci.edu',
    domains: ['ops', 'health'],
  },
  {
    id: 'e8',
    name: 'Engineering & Construction Expo',
    imageUrl: 'https://images.unsplash.com/photo-1541888946425-d81bb19240f5?auto=format&fit=crop&w=800&q=60',
    type: 'Engineering expo',
    date: 'Nov 5',
    startsOn: '2026-11-05',
    registrationClosesOn: '2026-10-30',
    time: '12pm – 5pm',
    location: 'Engineering Plaza',
    mapUrl: 'https://maps.google.com/?q=Engineering+Plaza+UCI',
    description:
      'Design teams, build competitions, and firms recruiting project teams. Concrete canoe, steel bridge, solar decathlon, and student startups all recruit here.',
    deadline: 'Team signups by Oct 30',
    cost: 'Free',
    teamRules: 'Project teams of 4 to 8 depending on the competition.',
    bring: 'Resume if you want firm swag; sketches welcome.',
    organizer: 'Engineering Student Council',
    contact: 'esc@uci.edu',
    domains: ['build', 'making'],
  },
  {
    id: 'e9',
    name: 'Health Professions Mixer',
    imageUrl: 'https://images.unsplash.com/photo-1576091160399-112ba8d25d1d?auto=format&fit=crop&w=800&q=60',
    type: 'Health & nursing',
    date: 'Oct 29',
    startsOn: '2026-10-29',
    registrationClosesOn: '2026-10-27',
    time: '5pm – 8pm',
    location: 'Sue & Bill Gross Hall',
    mapUrl: 'https://maps.google.com/?q=Sue+and+Bill+Gross+Hall+UCI',
    description:
      'Nursing, public health, and pre-med students form project and volunteer teams: clinic support, health-ed campaigns, and research assists.',
    deadline: 'RSVP by Oct 27',
    cost: 'Free',
    teamRules: 'Project teams of 3 to 5.',
    organizer: 'Health Professions Alliance',
    contact: 'hpa@uci.edu',
    domains: ['health', 'science'],
  },
]
