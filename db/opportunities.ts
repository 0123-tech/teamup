import type { Opportunity } from '../src/types.ts'

/** `addedAt` comes from the row's created_at, never curated here */
type CatalogOpportunity = Omit<Opportunity, 'addedAt'>

/**
 * The opportunities catalog: the SOURCE for the `opportunities` table, the
 * way db/events.ts is for `events`. `npm run db:push` upserts these rows and
 * removes any row no longer listed here (nothing references an opportunity,
 * so dropping one takes nothing with it).
 *
 * Every entry is real and was checked against the provider's own page on the
 * date in its comment: who's eligible, what it costs, and the link. This list
 * used to live in the client and was mostly invented, from club nights to
 * prize amounts, behind a "Sample" chip. An honest short list beats a padded
 * one: a student who taps a made-up listing learns to ignore the section.
 *
 * `closesOn` only where the provider publishes a firm date. Past it, the API
 * stops serving the row, and the three days before it the bell says so.
 */
export const OPPORTUNITY_CATALOG: CatalogOpportunity[] = [
  {
    // verified 2026-11-25 against education.github.com/pack
    id: 'o1',
    title: 'GitHub Student Developer Pack',
    type: 'perk',
    org: 'GitHub Education',
    description: 'Free developer tools while you’re a student: Copilot, hosting credits, domains and more.',
    value: 'Free',
    clusters: ['code'],
    url: 'https://education.github.com/pack',
    cta: 'Claim',
  },
  {
    // verified 2026-11-25 against notion.com/students: a free Education Plan
    // for a one-member workspace, school email as the main account email,
    // re-verified yearly
    id: 'o4',
    title: 'Notion Education Plan',
    type: 'perk',
    org: 'Notion',
    description:
      'Notion’s education plan, free with your school email: unlimited pages and blocks, file uploads, 30-day history. Handy for any team’s docs.',
    value: 'Free',
    clusters: [],
    url: 'https://www.notion.com/students',
    cta: 'Claim',
  },
  {
    // verified 2026-11-25 against figma.com/education: Professional tier
    // free for verified students
    id: 'o15',
    title: 'Figma Education Plan',
    type: 'perk',
    org: 'Figma',
    description: 'Figma’s Professional tier free for verified students: Design, FigJam, Dev Mode, Slides and the AI tools.',
    value: 'Free',
    clusters: ['design', 'code', 'comms'],
    url: 'https://www.figma.com/education/',
    cta: 'Claim',
  },
  {
    // verified 2026-11-25 against jetbrains.com/community/education (200)
    id: 'o16',
    title: 'JetBrains Student Pack',
    type: 'perk',
    org: 'JetBrains',
    description: 'Free licences for JetBrains’ professional IDEs while you’re a student.',
    value: 'Free',
    clusters: ['code'],
    url: 'https://www.jetbrains.com/community/education/',
    cta: 'Claim',
  },
  {
    // verified 2026-11-25 against oit.uci.edu (2025-09-18 notice): UCI's free
    // Adobe program ended Oct 14, 2025; the UC student licence replaced it
    id: 'o8',
    title: 'Adobe Creative Cloud Pro, UC student price',
    type: 'perk',
    org: 'UC Student Software',
    description:
      'UCI’s free Adobe licence has ended. The UC-negotiated student price for the full Creative Cloud Pro suite is $49.99 a year.',
    value: '$49.99/yr',
    clusters: ['design', 'comms'],
    url: 'https://ucstudentsoftware.com/',
    cta: 'Claim',
  },
  {
    // verified 2026-11-25 against its.uci.edu/software-catelog
    id: 'o17',
    title: 'Microsoft 365 Apps',
    type: 'perk',
    org: 'UCI OIT',
    description: 'Word, Excel, PowerPoint and the rest, free for every UCI student under the campus licence.',
    value: 'Free',
    clusters: [],
    url: 'https://www.oit.uci.edu/services/end-point-computing/microsoft-365/',
    cta: 'Claim',
  },
  {
    // verified 2026-11-25 against its.uci.edu/software-catelog (MATLAB under
    // the campus licence, through MathWorks' UCI portal)
    id: 'o18',
    title: 'MATLAB, campus licence',
    type: 'perk',
    org: 'MathWorks · UCI',
    description: 'MATLAB and its toolboxes, free for UCI students through the campus-wide licence.',
    value: 'Free',
    clusters: ['science', 'making', 'code'],
    url: 'https://www.mathworks.com/academia/tah-portal/university-of-california-irvine-30980328.html',
    cta: 'Claim',
  },
  {
    // verified 2026-11-25 against its.uci.edu/software-catelog and
    // laptops.eng.uci.edu/engineering-software/autocad-and-autodesk
    id: 'o19',
    title: 'AutoCAD and Autodesk software',
    type: 'perk',
    org: 'Autodesk · UCI Engineering',
    description: 'AutoCAD and other Autodesk products, free for students through UCI’s campus licence.',
    value: 'Free',
    clusters: ['making', 'build', 'design'],
    url: 'https://laptops.eng.uci.edu/engineering-software/autocad-and-autodesk',
    cta: 'Claim',
  },
  {
    // verified 2026-11-25 against urop.uci.edu/on-campus-opportunities (the
    // UROP home page lists it with no deadline)
    id: 'o7',
    title: 'Research openings in UCI labs',
    type: 'info',
    org: 'UROP',
    description: 'UROP’s running list of faculty-mentored research positions open to undergraduates, in every school.',
    when: 'Rolling',
    clusters: ['science', 'health', 'social'],
    url: 'https://urop.uci.edu/on-campus-opportunities/',
    cta: 'Learn more',
  },
  {
    // verified 2026-11-25 against urop.uci.edu/urop-awards: up to $500
    // (typically $250–400) for project supplies, needs-based, for Fall 2026
    // REF recipients; deadline Friday, December 4, 2026
    id: 'o20',
    title: 'UROP Grant for project supplies',
    type: 'competition',
    org: 'UROP',
    description:
      'Up to $500 toward the supplies for your research or creative project. Open to Fall 2026 Research Experience Fellows.',
    value: 'Up to $500',
    when: 'Apply by Dec 4',
    closesOn: '2026-12-04',
    clusters: ['science', 'health', 'social', 'design'],
    url: 'https://urop.uci.edu/urop-awards/',
    cta: 'Apply',
  },
]
