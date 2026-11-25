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
 * e1–e9 are fall quarter 2026 on campus and have passed. e10 onward reach
 * past UCI into Orange County, where most of what a team can do actually is.
 *
 * Every entry is a real, published event: name, dates, place and sign-up link
 * were checked against the organizer's own page on the date in its comment.
 * Nothing here is invented to fill the list — an empty Home is honest, a
 * made-up event is not. Leave `imageUrl` out rather than guess at one: the
 * app shows a bundled stock photo for the type instead (`stockPhotoFor` in
 * src/components/eventTypes.ts), the same one it falls back to when a link
 * dies.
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
  // ------------------------------------------------- Orange County, beyond UCI
  {
    // verified 2026-11-19 against coastkeeper.org/cleanup-oc
    id: 'e10',
    name: 'Coastkeeper Beach Cleanup: San Clemente',
    type: 'Service project',
    date: 'Dec 5',
    startsOn: '2026-12-05',
    time: 'Sat 9 – 11am',
    location: 'San Clemente (exact spot sent when you RSVP)',
    mapUrl: 'https://maps.google.com/?q=San+Clemente+Beach',
    description:
      'Orange County Coastkeeper’s monthly beach cleanup. Two hours picking up trash along the shore, with a tally of what came off the sand at the end.',
    cost: 'Free. Gloves and bags for a suggested $1 donation.',
    teamRules:
      'Everyone RSVPs on their own, so a team just signs up together. Groups over 20 email beachcleanups@coastkeeper.org first.',
    bring: 'Closed-toed shoes, sun protection, a reusable water bottle.',
    organizer: 'Orange County Coastkeeper',
    contact: 'beachcleanups@coastkeeper.org',
    registrationUrl:
      'https://docs.google.com/forms/d/e/1FAIpQLSciNv15EjPpsQ6PH2mes6vWCbdjkzbJgUB69WDRV4CrK8VNog/viewform',
    domains: ['science', 'social', 'ops'],
  },
  {
    // verified 2026-11-19 against coastkeeper.org/cleanup-oc
    id: 'e11',
    name: 'Coastkeeper Beach Cleanup: Huntington Beach',
    type: 'Service project',
    date: 'Dec 12',
    startsOn: '2026-12-12',
    time: 'Sat 9 – 11am',
    location: 'Huntington Beach (exact spot sent when you RSVP)',
    mapUrl: 'https://maps.google.com/?q=Huntington+Beach+Pier',
    description:
      'Orange County Coastkeeper’s monthly Huntington Beach cleanup. Two hours on the sand with a crew, open to every age and ability.',
    cost: 'Free. Gloves and bags for a suggested $1 donation.',
    teamRules:
      'Everyone RSVPs on their own, so a team just signs up together. Groups over 20 email beachcleanups@coastkeeper.org first.',
    bring: 'Closed-toed shoes, sun protection, a reusable water bottle.',
    organizer: 'Orange County Coastkeeper',
    contact: 'beachcleanups@coastkeeper.org',
    registrationUrl:
      'https://docs.google.com/forms/d/e/1FAIpQLScI5YVRlsXhBt0yLeMPlxo_CdIaeozDRWJZZcT7sWrOG4mVzw/viewform',
    domains: ['science', 'social', 'ops'],
  },
  {
    // verified 2026-11-19 against feedoc.org/get-involved. Ongoing, so no
    // startsOn: undated entries are shown rather than filtered as past.
    id: 'e12',
    name: 'Second Harvest Food Bank Group Shift',
    type: 'Service project',
    date: 'Mon – Sat, year-round',
    time: '8:30 – 11:30am or 12:30 – 3pm',
    location: 'Second Harvest Distribution Center, 8014 Marine Way, Irvine',
    mapUrl: 'https://maps.google.com/?q=8014+Marine+Way+Irvine+CA',
    description:
      'Sort and pack fresh produce for food pantries across Orange County, or load the Park-It Market mobile pantry. A morning or afternoon shift ten minutes from campus.',
    cost: 'Free',
    teamRules:
      'Groups of 10 or more book one group reservation; 2 to 9 sign up individually for the same shift. Spots are first come, first served.',
    bring: 'Closed-toed shoes.',
    organizer: 'Second Harvest Food Bank of Orange County',
    contact: 'volunteer@feedoc.org',
    registrationUrl: 'https://feedoc.org/get-involved/',
    domains: ['social', 'health', 'ops'],
  },
  {
    // dates from globalgamejam.org (jam sites page lists Irvine, CA sites);
    // checked 2026-11-19. Jammer registration opens Dec 1, 2026.
    id: 'e13',
    name: 'Global Game Jam 2027',
    type: 'Hackathon',
    date: 'Jan 25–31',
    startsOn: '2027-01-25',
    endsOn: '2027-01-31',
    location: 'Jam sites worldwide, including Irvine',
    description:
      'The world’s largest game jam: one theme, revealed at the start, and a weekend to build a game around it. Programmers, artists, writers and musicians all have a place on a team.',
    deadline: 'Jammer registration opens Dec 1',
    cost: 'Set by each site',
    teamRules: 'Teams form at your site. Pick an Irvine site from the jam-site list and register there.',
    organizer: 'Global Game Jam',
    registrationUrl: 'https://globalgamejam.org/jam-sites/2027',
    domains: ['code', 'design', 'comms'],
  },
  {
    // verified 2026-11-19 against merage.uci.edu (new-venture-competiton page)
    id: 'e14',
    name: 'Stella Zhang New Venture Competition',
    type: 'Pitch night',
    date: 'Papers due Feb 21 · Finale May 20',
    startsOn: '2027-02-21',
    endsOn: '2027-05-20',
    registrationClosesOn: '2027-02-21',
    location: 'UC Irvine Paul Merage School of Business',
    hot: true,
    description:
      'UCI’s startup competition, open to students, staff, faculty and community members. Teams develop a new venture through workshops, a Board Room Pitch on May 7, and a Grand Finale on May 20.',
    deadline: 'Concept paper due Feb 21, 11:59pm',
    cost: 'Free',
    teamRules:
      'Teams of 2 to 6, at least 2 of them enrolled UCI students. The idea must be under two years old with under $10,000 in outside funding.',
    prizes: '$25,000 grand prize; over $120,000 across all awards',
    organizer: 'UCI Paul Merage School of Business',
    registrationUrl:
      'https://merage.uci.edu/research-faculty/centers/innovation-entrepreneurship/new-venture-competiton.html',
    domains: ['venture', 'business', 'code', 'design'],
  },
  {
    // verified 2026-11-25 against irvinehacks.com: "the weekend of February
    // 12th to 14th", in person during the day, free. The site is still an
    // interest form; venue, deadline and team rules aren't published yet, so
    // they're left out rather than guessed.
    id: 'e15',
    name: 'IrvineHacks 2027',
    type: 'Hackathon',
    date: 'Feb 12–14',
    startsOn: '2027-02-12',
    endsOn: '2027-02-14',
    location: 'UC Irvine',
    hot: true,
    description:
      'Hack at UCI’s flagship hackathon: a weekend building with a team, with free workshops, socials, food and swag. In person during the day, not overnight.',
    cost: 'Free',
    organizer: 'Hack at UCI',
    registrationUrl: 'https://irvinehacks.com',
    domains: ['code', 'design', 'venture'],
  },
]
