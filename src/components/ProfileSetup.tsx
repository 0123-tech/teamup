import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import { useStore } from '../state/store'
import { fetchCourses, photoSrc, uploadPhoto } from '../api/client'
import { MAJORS, SKILL_CLUSTERS, clusterOf } from '../data/domains'
import { searchClubs } from '../logic/clubs'
import type { ClassRef, Skill, SkillLevel } from '../types'
import { avatarHueFor, AVATAR_HUES, avatarTileLightness } from './Avatar'
import { useTheme } from '../theme'
import './ProfileSetupFigma.css'

type IconName =
  | 'arrow' | 'back' | 'camera' | 'check' | 'chevron' | 'close' | 'search' | 'spark'
  | 'briefcase' | 'building' | 'palette' | 'tool' | 'calendar' | 'heart' | 'users'
  | 'flask' | 'code' | 'rocket' | 'pen' | 'hammer' | 'layout' | 'book' | 'mic'
  | 'chart' | 'clock' | 'sun' | 'moon' | 'message' | 'flag' | 'eye' | 'eyeOff'
  | 'plus' | 'graduation'

const paths: Record<IconName, ReactNode> = {
  arrow: <><path d="M5 12h14"/><path d="m15 8 4 4-4 4"/></>,
  back: <><path d="M19 12H5"/><path d="m9 8-4 4 4 4"/></>,
  camera: <><path d="M14.5 5 13 3h-2L9.5 5H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2Z"/><circle cx="12" cy="12" r="4"/></>,
  check: <path d="m5 12 4 4L19 6"/>,
  chevron: <path d="m9 18 6-6-6-6"/>,
  close: <><path d="m6 6 12 12"/><path d="m18 6-12 12"/></>,
  search: <><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></>,
  spark: <><path d="m12 3 1.2 4.2L17 9l-3.8 1.8L12 15l-1.2-4.2L7 9l3.8-1.8Z"/><path d="m19 15 .6 2.1 1.9.9-1.9.9L19 21l-.6-2.1-1.9-.9 1.9-.9Z"/></>,
  briefcase: <><rect x="3" y="7" width="18" height="12" rx="2"/><path d="M9 7V5h6v2M3 12h18"/></>,
  building: <><path d="M4 21V5l8-3 8 3v16"/><path d="M9 21v-4h6v4M8 8h1M15 8h1M8 12h1M15 12h1"/></>,
  palette: <><path d="M12 3a9 9 0 0 0 0 18h1.5a1.5 1.5 0 0 0 0-3H12a2 2 0 0 1 0-4h3a6 6 0 0 0 6-6c0-3-4-5-9-5Z"/><circle cx="7.5" cy="10" r=".5"/><circle cx="10" cy="6.5" r=".5"/><circle cx="15" cy="7" r=".5"/></>,
  tool: <><path d="M14 6 6 14l4 4 8-8"/><path d="m16 4 4-2 2 2-2 4M4 16l-2 6 6-2"/></>,
  calendar: <><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/></>,
  heart: <path d="M20.8 5.7a5.5 5.5 0 0 0-7.8 0L12 6.8l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 22l8.8-8.5a5.5 5.5 0 0 0 0-7.8Z"/>,
  users: <><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/></>,
  flask: <><path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3"/><path d="M7 16h10"/></>,
  code: <><path d="m8 9-4 3 4 3M16 9l4 3-4 3M14 5l-4 14"/></>,
  rocket: <><path d="M14 5c3-3 6-3 7-3 0 1 0 4-3 7l-5 5-4-4Z"/><path d="M9 10H5l-3 4h5M13 14v4l-4 3v-5M6 18l-2 2"/></>,
  pen: <><path d="m4 20 4-1 11-11-3-3L5 16Z"/><path d="m14 7 3 3"/></>,
  hammer: <><path d="m14 5 5 5M12 7l4-4 5 5-4 4M14 10 5 19M4 18l2 2"/></>,
  layout: <><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 21V9"/></>,
  book: <><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5Z"/><path d="M4 5.5v14"/></>,
  mic: <><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v5"/></>,
  chart: <><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></>,
  clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
  sun: <><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></>,
  moon: <path d="M20 15.4A9 9 0 0 1 8.6 4a9 9 0 1 0 11.4 11.4Z"/>,
  message: <path d="M21 15a4 4 0 0 1-4 4H8l-5 3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4Z"/>,
  flag: <><path d="M5 22V3"/><path d="M5 4h12l-2 4 2 4H5"/></>,
  eye: <><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></>,
  eyeOff: <><path d="m3 3 18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.9 5.2A10 10 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-2 2.8M6.6 6.6C3.8 8.5 2 12 2 12s4 7 10 7a9.8 9.8 0 0 0 3.4-.6"/></>,
  plus: <><path d="M12 5v14M5 12h14"/></>,
  graduation: <><path d="m2 10 10-5 10 5-10 5Z"/><path d="M6 12v5c3 2 9 2 12 0v-5M22 10v6"/></>,
}

function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>
}

function Button({ children, variant = 'primary', icon, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'ghost'; icon?: IconName }) {
  return <button className={`button ${variant}`} {...props}>{children}{icon && <Icon name={icon} size={18}/>}</button>
}

function Field({ label, optional, error, children }: { label: string; optional?: boolean; error?: string; children: ReactNode }) {
  return <div className="field"><label>{label}{optional && <span>Optional</span>}</label>{children}{error && <p className="error">{error}</p>}</div>
}

const majors = MAJORS.map(m => m.name)
function SearchSelect({ items, placeholder, onAdd, exclude = [] }: { items: string[]; placeholder: string; onAdd: (value: string) => void; exclude?: string[] }) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const filtered = items.filter((item) => {
    return item.toLowerCase().includes(query.toLowerCase()) && !exclude.includes(item)
  }).slice(0, 5)
  return <div className="search-select">
    <div className="search-input"><Icon name="search" size={18}/><input value={query} placeholder={placeholder} onFocus={() => setOpen(true)} onChange={(e) => { setQuery(e.target.value); setOpen(true) }}/>{query && <button aria-label="Clear search" onClick={() => setQuery('')}><Icon name="close" size={16}/></button>}</div>
    {open && query && <div className="suggestions">
      {filtered.length ? filtered.map((item) => {
        return <button key={item} onClick={() => { onAdd(item); setQuery(''); setOpen(false) }}>
          <span>{item}</span>
          <Icon name="plus" size={17}/>
        </button>
      }) : <div className="no-results"><Icon name="search"/><span>No matches yet</span><small>Try a different name or code.</small></div>}
    </div>}
  </div>
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: () => void; label: string }) {
  return <button role="switch" aria-checked={checked} aria-label={label} className={`toggle ${checked ? 'on' : ''}`} onClick={onChange}><span/></button>
}

const clusterIcons: IconName[] = ['briefcase','building','palette','tool','calendar','heart','users','flask','code','rocket','pen']
/** one tint per area, so the list reads as eleven different things and not eleven grey rows */
const clusterHues = [212, 28, 320, 262, 158, 350, 190, 92, 232, 12, 44]
const categories = SKILL_CLUSTERS.map((cluster, index) => ({id:cluster.id, name:cluster.label, icon:clusterIcons[index], hue:clusterHues[index], skills:cluster.skills}))
const generalSkills = ['Public Speaking', 'Writing', 'Project Management', 'Social Media', 'Event Planning']
const allSkills = [...new Set([...categories.flatMap(c => c.skills), ...generalSkills])]
/** must stay under PHOTO_DATA_MAX in api/profile.ts */
const PHOTO_MAX = 600_000
/**
 * Px per side. Find shows a photo as a card up to ~260px wide, at 2x on a
 * phone; 512 covers that. It was 96, then stretched across the card.
 */
const PHOTO_SIDE = 512

const roles = [
  ['Builder', 'hammer', 'Makes the thing actually work', 212],
  ['Designer', 'layout', 'Shapes how it looks and feels', 320],
  ['Researcher', 'flask', 'Digs up what’s true', 158],
  ['Writer', 'pen', 'Puts it into words', 28],
  ['Presenter', 'mic', 'Sells it to the room', 350],
  ['Organiser', 'calendar', 'Keeps everyone on track', 92],
  ['Analyst', 'chart', 'Finds the story in the numbers', 262],
] as [string, IconName, string, number][]
const commitments = [
  ['Casual', 'A few hours when I can'], ['Steady', 'A regular weekly rhythm'], ['Serious', 'A high priority this term'], ['All-in', 'Whatever it takes'],
] as [string, string][]
const stages = [
  ['About you', 'The basics your future teammates see first.'],
  ['Your skills', 'Pick what you bring. Teams are built on what’s different, so a short honest list beats a long one.'],
  ['Team style', 'How you like to work, so habits line up.'],
  ['Campus life', 'The classes and clubs you’d team up in.'],
]
const preferences = [
  { q: 'Starting a project', a: ['Plan it first', 'Figure it out'], icons: ['layout', 'rocket'] },
  { q: 'Best working hours', a: ['Mornings', 'Late nights'], icons: ['sun', 'moon'] },
  { q: 'Team leadership', a: ['Take the lead', 'Support the lead'], icons: ['flag', 'users'] },
  { q: 'Communication', a: ['Write it out', 'Talk it through'], icons: ['pen', 'message'] },
  { q: 'Deadlines', a: ['Finish early', 'Keep polishing'], icons: ['check', 'spark'] },
] as { q: string; a: string[]; icons: IconName[] }[]

export function ProfileSetup({ editMode = false, startStep = 0, onDone }: { editMode?: boolean; startStep?: number; onDone: () => void }) {
  const { state, updateMe, saveProfile } = useStore()
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const me = state.me
  const [stage, setStage] = useState(Math.min(Math.max(startStep, 0), 3))
  const [direction, setDirection] = useState('forward')
  const [name, setName] = useState(me.name)
  const [year, setYear] = useState(({ '1st year':'First year', '2nd year':'Second year', '3rd year':'Third year', '4th year':'Fourth year', Grad:'Graduate' } as Record<string,string>)[me.year] ?? me.year)
  const [major, setMajor] = useState(me.major)
  const [bio, setBio] = useState(me.bio)
  const [matchYear, setMatchYear] = useState(me.matchOnYear !== false)
  const [photo, setPhoto] = useState(me.photoUrl || '')
  /** the chosen image, shown while it uploads */
  const [preview, setPreview] = useState<string | null>(null)
  const [errors, setErrors] = useState<Record<string,string>>({})
  const [skills, setSkills] = useState<Record<string, number>>(Object.fromEntries(me.skills.map(s => [s.name,s.level])))
  const [customSkill, setCustomSkill] = useState('')
  const [selectedRoles, setSelectedRoles] = useState<string[]>(me.desiredRoles ?? [])
  const [commitment, setCommitment] = useState(['','Casual','Steady','Serious','All-in'][me.commitment] || 'Steady')
  const [prefIndex, setPrefIndex] = useState(0)
  const [answers, setAnswers] = useState<Record<number,string>>(() => Object.fromEntries((me.style ?? []).map((v,i) => [i, preferences[i]?.a[v > 0.5 ? 1 : 0]])))
  const [lookingFor, setLookingFor] = useState(me.lookingFor ?? '')
  const [classes, setClasses] = useState<ClassRef[]>(me.classes)
  const [clubs, setClubs] = useState<string[]>(me.clubs ?? [])
  const [classQuery, setClassQuery] = useState('')
  const [clubQuery, setClubQuery] = useState('')
  // ~800 names from ZotSpot: loaded on first use, not shipped in the main bundle
  const [clubList, setClubList] = useState<string[]>([])
  useEffect(() => { if (clubQuery && !clubList.length) import('../data/clubs').then(m => setClubList(m.CLUBS)) }, [clubQuery, clubList.length])
  const [courseHits, setCourseHits] = useState<{code:string;title:string}[]>([])
  const [searching, setSearching] = useState(false)
  const [showCompletion, setShowCompletion] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const [theme, setTheme] = useTheme()
  const shellRef = useRef<HTMLDivElement>(null)
  const initials = useMemo(() => name.trim().split(/\s+/).map(n => n[0]).join('').slice(0,2).toUpperCase() || 'U', [name])
  const selectedSkillEntries = Object.entries(skills)
  /**
   * The colour tile is NOT separate state — it is `photoUrl` in the `gen:<hue>`
   * form `Avatar` has always understood, so picking one persists through the
   * same field as a photo and shows up in the grid, chat and court too.
   *
   * It was a local `avatarColor` string of its own, which meant choosing a
   * colour was forgotten the moment the sheet closed, and the five hexes it
   * offered were not the hues `Avatar` actually draws — so even a saved value
   * would have rendered as a different colour everywhere else.
   */
  const hue = photo.startsWith('gen:')
    ? Number(photo.slice(4)) || avatarHueFor(name)
    : avatarHueFor(name)
  const cssHue = (h: number) => `hsl(${h} 55% ${avatarTileLightness(h)}%)`

  useEffect(() => {
    const q = classQuery.trim()
    if (q.length < 2) {setCourseHits([]);setSearching(false);return}
    const controller = new AbortController()
    setSearching(true)
    const timer = window.setTimeout(async () => {
      try {
        const fetched = await fetchCourses(q, controller.signal)
        if (controller.signal.aborted) return
        setCourseHits(fetched.length ? fetched : [])
      } finally {if (!controller.signal.aborted) setSearching(false)}
    },180)
    return () => {controller.abort();window.clearTimeout(timer)}
  },[classQuery])
  function persist() {
    const mappedYear = ({'First year':'1st year','Second year':'2nd year','Third year':'3rd year','Fourth year':'4th year','Graduate':'Grad','Prefer not to say':''} as Record<string,string>)[year] ?? year
    const majorRecord = MAJORS.find(m => m.name === major)
    const retained = new Map(me.skills.map(s => [s.name,s]))
    const skillList: Skill[] = Object.entries(skills).map(([skill,level]) => ({ name:skill,level:level as SkillLevel,evidence:retained.get(skill)?.evidence }))
    const quizComplete = preferences.every((_,i) => answers[i] !== undefined)
    return saveProfile({
      // An empty major is a CHOICE (they tapped Remove), so it's sent as ''
      // and its id goes with it. `major || me.major` put the old one back.
      name:name.trim() || me.name, year:mappedYear, major,
      majorId:major ? (majorRecord?.id ?? (me.major === major ? me.majorId : undefined)) : undefined,
      bio:bio.trim(),matchOnYear:matchYear,photoUrl:photo,skills:skillList,
      desiredRoles:selectedRoles,commitment: Math.max(1,commitments.findIndex(c => c[0] === commitment)+1) as 1|2|3|4,
      lookingFor:lookingFor.trim() || undefined,
      style: quizComplete ? preferences.map((p,i) => answers[i] === p.a[1] ? 0.8 : 0.2) : me.style,
      // `completedClasses` is deliberately absent. The screen no longer asks
      // for it, and PATCH /api/profile only rewrites that table when the key
      // is present — so sending nothing leaves what people already entered.
      classes,clubs,
    })
  }
  /** save, and only move on once it's stored; a failure keeps the draft open */
  async function finish(after: () => void) {
    if (saving) return
    setSaving(true);setSaveError('')
    try {await persist();after()}
    catch {setSaveError('Your profile didn’t save. Check your connection and try again. Nothing you entered is lost.')}
    finally {setSaving(false)}
  }
  function go(next:number) {
    // All onboarding fields are optional. Students can proceed with a partial profile.
    if (next >= 4) {void finish(() => editMode ? onDone() : setShowCompletion(true));return}
    setDirection(next > stage ? 'forward' : 'backward')
    setStage(Math.max(0,next))
  }
  /**
   * Every step opens at the top. This was a smooth scroll started BEFORE the
   * new step rendered, so when a long step (skills) handed over to a shorter
   * one, the animation was cut off part-way and step 3 opened at its bottom.
   * Jumping after the render, before paint, can't be interrupted.
   */
  useLayoutEffect(() => {
    if (shellRef.current) shellRef.current.scrollTop = 0
  }, [stage])
  function addSkill(skill:string) { setSkills(prev => ({...prev,[skill]:prev[skill] || 1})) }
  function removeSkill(skill:string) { setSkills(prev => {const next = {...prev};delete next[skill];return next}) }
  // "writing" typed by hand is the Writing chip, not a second skill beside it
  function addCustomSkill() {
    const s=customSkill.trim().slice(0,45);if (!s) return
    const same=(x:string)=>x.toLowerCase()===s.toLowerCase()
    addSkill(allSkills.find(same) ?? Object.keys(skills).find(same) ?? s);setCustomSkill('')
  }
  /**
   * Reads the chosen image, crops it square, resizes it to PHOTO_SIDE and
   * uploads it straight away; the profile then points at the stored copy.
   *
   * History: the first version stored the raw file as a data URL inside
   * photo_url, which the API truncated mid-base64, so every photo silently
   * broke. The fix shrank it to 96x96 to fit — which made every photo blurry
   * once Find drew it at card size. Uploading separately removes the squeeze.
   */
  function upload(e:ChangeEvent<HTMLInputElement>) {
    const file=e.target.files?.[0];if (!file) return
    e.target.value='' // choosing the same file again should still fire
    if (!file.type.startsWith('image/') || file.size > 20*1024*1024) {setErrors(x=>({...x,photo:'Choose an image under 20 MB.'}));return}
    const reader=new FileReader()
    reader.onerror=()=>setErrors(x=>({...x,photo:'That image could not be read.'}))
    reader.onload=()=>{
      const img=new Image()
      img.onerror=()=>setErrors(x=>({...x,photo:'That file is not an image we can read.'}))
      img.onload=async ()=>{
        const crop=Math.min(img.width,img.height)
        const side=Math.min(PHOTO_SIDE,crop)
        const canvas=document.createElement('canvas')
        canvas.width=side;canvas.height=side
        const ctx=canvas.getContext('2d')
        if (!ctx) {setErrors(x=>({...x,photo:'That image could not be processed.'}));return}
        ctx.imageSmoothingQuality='high'
        // cover-crop to a square so faces are not squashed by an odd aspect
        ctx.drawImage(img,(img.width-crop)/2,(img.height-crop)/2,crop,crop,0,0,side,side)
        let url=''
        for (const quality of [0.88,0.8,0.7,0.6]) {
          url=canvas.toDataURL('image/jpeg',quality)
          if (url.length<=PHOTO_MAX) break
        }
        if (url.length>PHOTO_MAX) {setErrors(x=>({...x,photo:'That image could not be shrunk enough. Try another.'}));return}
        setPreview(url);setErrors(x=>({...x,photo:''}))
        try {
          const {photoUrl}=await uploadPhoto(url)
          setPhoto(photoUrl)
          updateMe({photoUrl})
        } catch {
          setErrors(x=>({...x,photo:'That photo didn’t upload. Check your connection and try again.'}))
          setPreview(null)
        }
      }
      img.src=String(reader.result)
    }
    reader.readAsDataURL(file)
  }
  if (showCompletion) return <div className="figma-profile setup-overlay" ref={shellRef}><Completion name={name} major={major} year={year} initials={initials} photo={photo} hue={hue} cssHue={cssHue} skills={selectedSkillEntries.map(([s])=>s)} roles={selectedRoles} onEdit={() => {setShowCompletion(false);setStage(0)}} onExplore={onDone}/></div>
  return <div className="figma-profile setup-overlay" ref={shellRef} role="dialog" aria-modal="true" aria-label="Set up your profile">
    <div className="app-shell">
      <header className="topbar">
        {/* Four segments, not four numbered tabs. The tabs sat in a
            three-column grid, so step 4 wrapped onto a row of its own. */}
        <nav className="progress" aria-label="Setup progress">{stages.map(([title],i) => <button key={title} aria-label={`Step ${i+1}: ${title}`} aria-current={i === stage ? 'step' : undefined} className={i <= stage ? 'done' : ''} disabled={!editMode && i >= stage} onClick={() => go(i)}><span/></button>)}</nav>
        <button className="finish-later" disabled={saving} onClick={() => void finish(onDone)}>{saving ? 'Saving…' : editMode ? 'Done' : 'Finish later'}</button>
      </header>
      <main className="onboarding">
        <div className="intro"><span className="section-kicker">Step {stage+1} of 4</span><h1>{stages[stage][0]}</h1><p>{stages[stage][1]}</p></div>
        <div key={stage} className={`stage stage-${direction}`}>
          {stage === 0 && <><AboutStage {...{name,setName,year,setYear,major,setMajor,bio,setBio,matchYear,setMatchYear,initials,hue,cssHue,photo,setPhoto,preview,setPreview,upload,fileRef,errors}}/>{errors.photo && <p className="error">{errors.photo}</p>}</>}
          {stage === 1 && <SkillsStage {...{major,skills,addSkill,removeSkill,setSkills,selectedSkillEntries,customSkill,setCustomSkill,addCustomSkill}}/>}
          {stage === 2 && <TeamStage {...{selectedRoles,setSelectedRoles,commitment,setCommitment,prefIndex,setPrefIndex,answers,setAnswers,lookingFor,setLookingFor}}/>}
          {stage === 3 && <section className="campus-layout">
            <div className="campus-card"><div className="section-heading"><div><span className="section-kicker">This term</span><h2>Current classes</h2></div></div>
              <div className="search-input"><Icon name="search" size={18}/><input value={classQuery} onChange={e=>setClassQuery(e.target.value)} placeholder="Search UCI courses…" aria-label="Search current courses"/></div>
              {searching && <p className="campus-hint">Searching courses…</p>}
              {classQuery.trim().length>=2 && <div className="campus-suggestions">{courseHits.filter(c=>!classes.some(x=>x.code===c.code)).slice(0,6).map(c=><button key={c.code} onClick={()=>{if(classes.length<12)setClasses(prev=>[...prev,{code:c.code,visible:true}]);setClassQuery('')}}><b>{c.code}</b><small>{c.title}</small><Icon name="plus" size={17}/></button>)}<button onClick={()=>{const code=classQuery.trim().toUpperCase().slice(0,20);if(code && classes.length<12 && !classes.some(c=>c.code===code))setClasses(prev=>[...prev,{code,visible:true}]);setClassQuery('')}}>Add "{classQuery.trim().toUpperCase().slice(0,20)}"</button></div>}
              <div className="campus-classes">{classes.map(c=><div className="campus-class" key={c.code}><button className="campus-remove" aria-label={`Remove ${c.code}`} onClick={()=>setClasses(prev=>prev.filter(x=>x.code!==c.code))}><Icon name="close" size={15}/></button><b>{c.code}</b><span>{c.visible?'Visible':'Hidden'}</span><Toggle label={`Visibility for ${c.code}`} checked={c.visible} onChange={()=>setClasses(prev=>prev.map(x=>x.code===c.code?{...x,visible:!x.visible}:x))}/></div>)}{classes.length ? <p className="campus-hint">Switch a class off to keep it private.</p> : <p className="campus-hint">No classes yet. Add the ones you’d want a project partner in.</p>}</div>
            </div>
            <div className="campus-card"><div className="section-heading"><div><span className="section-kicker">Your community</span><h2>Clubs & organizations</h2></div></div>
              <div className="search-input"><Icon name="search" size={18}/><input value={clubQuery} onChange={e=>setClubQuery(e.target.value)} placeholder="Find a club…" aria-label="Search clubs"/></div>
              {clubQuery.trim() && <div className="campus-suggestions">{searchClubs(clubList,clubQuery,clubs).map(c=><button key={c} onClick={()=>{if(clubs.length<8)setClubs(prev=>[...prev,c]);setClubQuery('')}}>{c}<Icon name="plus" size={17}/></button>)}<button onClick={()=>{const club=clubQuery.trim().slice(0,40);if(club && clubs.length<8 && !clubs.includes(club))setClubs(prev=>[...prev,club]);setClubQuery('')}}>Add "{clubQuery.trim().slice(0,40)}"</button></div>}
              <div className="campus-chips">{clubs.map(c=><button key={c} onClick={()=>setClubs(prev=>prev.filter(x=>x!==c))}>{c} ×</button>)}</div>
            </div>
            {/* Asked here so everyone sees it once on the way in, not only the
                people who go looking in Settings. It applies as you tap, so the
                choice is made looking at the real thing. */}
            <div className="campus-card"><div className="section-heading"><div><span className="section-kicker">Appearance</span><h2>Light or dark?</h2></div></div>
              <div className="appearance" role="radiogroup" aria-label="Appearance">{(['light','dark'] as const).map(t=><button key={t} role="radio" aria-checked={theme===t} className={`${t} ${theme===t?'on':''}`} onClick={()=>setTheme(t)}><span className="appearance-preview" aria-hidden="true"><i/><i/><i/></span><b>{t==='light'?'Light':'Dark'}</b><small>{t==='light'?'Campus blue':'The court at night'}</small></button>)}</div>
              <p className="campus-hint">You can switch any time in Settings.</p>
            </div>
          </section>}
        </div>
      </main>
      {saveError && <p className="error save-error" role="alert">{saveError}</p>}
      <footer className="bottom-nav"><Button variant="secondary" icon="back" onClick={()=>go(stage-1)} disabled={stage===0 || saving}>Back</Button><Button icon={stage===3?'spark':'arrow'} disabled={saving} onClick={()=>go(stage+1)}>{saving?'Saving…':stage===3?(editMode?'Save changes':'Finish'):'Continue'}</Button></footer>
    </div>
  </div>
}

function Logo() {
  return <div className="logo"><span>T<i>✦</i></span><div><b>TEAMUP</b><small>UC IRVINE</small></div></div>
}

function AboutStage(props: any) {
  const { name, setName, year, setYear, major, setMajor, bio, setBio, matchYear, setMatchYear, initials, hue, cssHue, photo, setPhoto, preview, setPreview, upload, fileRef } = props
  const hasPhoto = !!preview || (!!photo && !photo.startsWith('gen:'))
  const years = ['First year', 'Second year', 'Third year', 'Fourth year', 'Graduate', 'Prefer not to say']
  return <section className="about-grid">
    <div className="profile-card">
      <div className="avatar" style={{ backgroundColor: cssHue(hue) }}>{hasPhoto ? <img src={preview ?? photoSrc(photo)} alt="Profile preview"/> : <span>{initials}</span>}<button aria-label="Upload photo" onClick={() => fileRef.current?.click()}><Icon name="camera" size={17}/></button></div>
      <div className="avatar-copy"><button className="photo-link" onClick={() => fileRef.current?.click()}>{hasPhoto ? 'Change photo' : 'Add a photo'}</button><span>or pick a colour</span><input ref={fileRef} hidden type="file" accept="image/*" onChange={upload}/></div>
      <div className="colors" aria-label="Avatar background color">{AVATAR_HUES.map((h: number) => <button key={h} aria-label={`Use the ${h} degree colour tile`} aria-pressed={!hasPhoto && hue === h} className={!hasPhoto && hue === h ? 'selected' : ''} style={{ backgroundColor: cssHue(h) }} onClick={() => { setPreview(null); setPhoto(`gen:${h}`) }}/>)}</div>
    </div>
    <div className="form-card">
      <Field label="Full name" optional><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name"/></Field>
      <Field label="Academic year" optional><div className="pill-grid">{years.map((item) => <button key={item} className={year === item ? 'selected' : ''} onClick={() => setYear(item)}>{item}{year === item && <Icon name="check" size={14}/>}</button>)}</div></Field>
      <Field label="UCI major" optional>
        {major ? <div className="selected-value"><Icon name="graduation"/><span><b>{major}</b><small>University of California, Irvine</small></span><button aria-label="Remove major" onClick={() => setMajor('')}><Icon name="close" size={16}/></button></div> : <SearchSelect items={majors} placeholder="Search your major…" onAdd={setMajor}/>}
      </Field>
      <Field label="Short bio" optional><textarea maxLength={160} value={bio} onChange={(e) => setBio(e.target.value)} placeholder="What are you passionate about?"/><span className="counter">{bio.length}/160</span></Field>
      <div className="preference-row"><div className="preference-icon"><Icon name="users"/></div><div><b>Match with my year</b><p>Prioritize students at a similar stage.</p></div><Toggle checked={matchYear} onChange={() => setMatchYear(!matchYear)} label="Match with similar academic years"/></div>
    </div>
  </section>
}

const tint = (hue: number) => ({ ['--h' as string]: hue })

/**
 * No "choose a category" step. It asked someone who had just told us their
 * major to then pick an area before a single skill appeared, and the eleven
 * areas scrolled sideways in alphabetical order with Business selected.
 *
 * Now the major does that work: its home area (`clusterOf`, the same lookup
 * Home uses) opens the screen as suggestions, the search box reaches every
 * skill in every area at once, and the other areas are a list you can open
 * if you want to browse. With no major there is nothing to suggest, so the
 * list is all there is — alphabetical, which is the field-neutral order.
 */
function SkillsStage(props: any) {
  const { major, skills, addSkill, removeSkill, setSkills, selectedSkillEntries, customSkill, setCustomSkill, addCustomSkill } = props
  const [openArea, setOpenArea] = useState<string | null>(null)
  const homeId = clusterOf({ major, majorId: MAJORS.find(m => m.name === major)?.id })?.id
  const home = categories.find(c => c.id === homeId)
  const others = categories.filter(c => c !== home)
  const q = customSkill.trim().toLowerCase()
  const hits = q ? allSkills.filter(sk => sk.toLowerCase().includes(q)).slice(0, 12) : []
  const exact = allSkills.some(sk => sk.toLowerCase() === q) || Object.keys(skills).some(sk => sk.toLowerCase() === q)
  // every pick that isn't already on screen: ones you typed, and ones from an
  // area that's folded away under "More areas" (found through search)
  const onScreen = new Set([...(home?.skills ?? []), ...generalSkills])
  const pinned = Object.keys(skills).filter(sk => !onScreen.has(sk))
  const chip = (skill: string) => <button key={skill} className={skills[skill] ? 'selected' : ''} aria-pressed={!!skills[skill]} onClick={() => skills[skill] ? removeSkill(skill) : addSkill(skill)}><Icon name={skills[skill] ? 'check' : 'plus'} size={14}/>{skill}</button>
  return <section className="skills-layout">
    <div className="search-input skill-search"><Icon name="search" size={18}/><input value={customSkill} onChange={(e) => setCustomSkill(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addCustomSkill()} placeholder="Search skills, or type your own" aria-label="Search skills"/>{customSkill && <button aria-label="Clear search" onClick={() => setCustomSkill('')}><Icon name="close" size={16}/></button>}</div>
    {/* A skill you typed belongs to no area, and one found by search usually
        sits in a folded area, so either one only showed in the list at the
        very bottom: off screen, so it looked like nothing happened. This
        panel has every pick that isn't already visible. It once held typed
        skills only, and "Lab Research" (from search) vanished again. */}
    {pinned.length > 0 && <div className="skill-panel own-skills"><span className="section-kicker">Your picks</span><div className="skill-options">{pinned.map(chip)}</div></div>}
    {q ? <div className="skill-panel">
      <div className="skill-options">{hits.map(chip)}{!exact && <button className="add-custom" onClick={addCustomSkill}><Icon name="plus" size={14}/>Add “{customSkill.trim().slice(0, 45)}”</button>}</div>
    </div> : <>
      {home && <div className="skill-panel featured" style={tint(home.hue)}>
        <div className="panel-title"><span className="tile"><Icon name={home.icon}/></span><div><h3>{home.name}</h3><p>Suggested for {major}</p></div></div>
        <div className="skill-options">{home.skills.map(chip)}</div>
      </div>}
      <div className="skill-panel general-skills"><span className="section-kicker">Useful on any team</span><div className="skill-options">{generalSkills.map(chip)}</div></div>
      <div className="area-list"><span className="section-kicker">{home ? 'More areas' : 'Browse by area'}</span>
        <div className="area-card">{others.map(cat => {
          const count = cat.skills.filter(sk => skills[sk]).length
          const open = openArea === cat.id
          return <div key={cat.id} className={`area ${open ? 'open' : ''}`} style={tint(cat.hue)}>
            <button className="area-row" aria-expanded={open} onClick={() => setOpenArea(open ? null : cat.id)}><span className="tile"><Icon name={cat.icon} size={18}/></span><b>{cat.name}</b>{count > 0 && <em>{count}</em>}<Icon name="chevron" size={16}/></button>
            {open && <div className="skill-options">{cat.skills.map(chip)}</div>}
          </div>
        })}</div>
      </div>
    </>}
    {selectedSkillEntries.length > 0 && <div className="selected-skills"><div className="section-heading"><div><span className="section-kicker">Your toolkit · {selectedSkillEntries.length}</span><h2>How well do you know each?</h2></div></div>
      <div className="skill-list">{selectedSkillEntries.map(([skill, level]: [string, number]) => <div className="skill-row" key={skill}><div><b>{skill}</b><small>{['', 'Beginner', 'Experienced', 'Expert'][level]}</small></div><div className="levels" aria-label={`${skill} proficiency`}>{[1, 2, 3].map((n) => <button key={n} aria-label={['', 'Beginner', 'Experienced', 'Expert'][n]} className={level >= n ? 'filled' : ''} onClick={() => setSkills((prev: any) => ({ ...prev, [skill]: n }))}/>)}</div><button className="remove" aria-label={`Remove ${skill}`} onClick={() => removeSkill(skill)}><Icon name="close" size={16}/></button></div>)}</div>
    </div>}
  </section>
}

function TeamStage(props: any) {
  const { selectedRoles, setSelectedRoles, commitment, setCommitment, prefIndex, setPrefIndex, answers, setAnswers, lookingFor, setLookingFor } = props
  const preference = preferences[prefIndex]
  const toggleRole = (role: string) => setSelectedRoles((prev: string[]) => prev.includes(role) ? prev.filter((r) => r !== role) : [...prev, role])
  const advance = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(advance.current), [])
  // answering moves on by itself; the dots and arrows are still there to go back
  const answer = (value: string) => {
    setAnswers((prev: any) => ({ ...prev, [prefIndex]: value }))
    window.clearTimeout(advance.current)
    if (prefIndex < preferences.length - 1) advance.current = window.setTimeout(() => setPrefIndex(prefIndex + 1), 380)
  }
  return <section className="team-layout">
    <div className="section-heading"><div><span className="section-kicker">Pick any that fit</span><h2>Roles you like to play</h2></div></div>
    <div className="role-grid">{roles.map(([role, icon, blurb, hue]) => <button key={role} style={tint(hue)} aria-pressed={selectedRoles.includes(role)} className={selectedRoles.includes(role) ? 'selected' : ''} onClick={() => toggleRole(role)}><span className="tile"><Icon name={icon}/></span><span className="role-text"><b>{role}</b><small>{blurb}</small></span><i>{selectedRoles.includes(role) && <Icon name="check" size={13}/>}</i></button>)}</div>
    <div className="commitment">
      <div className="section-heading"><div><span className="section-kicker">Your pace</span><h2>How much time can you give?</h2></div></div>
      <div className="commitment-grid">{commitments.map(([title], n) => <button key={title} aria-pressed={commitment === title} className={commitment === title ? 'selected' : ''} onClick={() => setCommitment(title)}><span className="bars" aria-hidden="true">{[0, 1, 2, 3].map((k) => <i key={k} className={k <= n ? 'on' : ''}/>)}</span><b>{title}</b></button>)}</div>
      <p className="commitment-caption">{commitments.find(([title]) => title === commitment)?.[1]}</p>
    </div>
    <div className="preference-card">
      <div className="quiz-top"><span className="section-kicker">Quick picks</span><span>{prefIndex + 1} of {preferences.length}</span></div>
      <h2>{preference.q}</h2><p>Which feels more like you?</p>
      <div className="choice-grid" key={prefIndex}>{preference.a.map((ans, index) => <button key={ans} className={answers[prefIndex] === ans ? 'selected' : ''} onClick={() => answer(ans)}><Icon name={preference.icons[index]} size={24}/><b>{ans}</b></button>)}</div>
      <div className="quiz-nav"><button onClick={() => setPrefIndex(Math.max(0, prefIndex - 1))} disabled={prefIndex === 0} aria-label="Previous question"><Icon name="back" size={18}/></button><div>{preferences.map((_, i) => <button key={i} aria-label={`Question ${i + 1}`} onClick={() => setPrefIndex(i)} className={`${i === prefIndex ? 'active' : ''} ${answers[i] ? 'answered' : ''}`}/>)}</div><button onClick={() => setPrefIndex(Math.min(preferences.length - 1, prefIndex + 1))} disabled={prefIndex === preferences.length - 1} aria-label="Next question"><Icon name="arrow" size={18}/></button></div>
    </div>
    <div className="form-card"><Field label="What are you looking for?" optional><input value={lookingFor} onChange={(e) => setLookingFor(e.target.value)} placeholder="e.g. a hackathon crew"/></Field></div>
  </section>
}

function Completion({ name, major, year, initials, photo, hue, cssHue, skills, roles, onEdit, onExplore }: any) {
  const hasPhoto = !!photo && !photo.startsWith('gen:')
  return <div className="completion">
    <div className="confetti" aria-hidden="true">{Array.from({ length: 14 }).map((_, i) => <i key={i}/>)}</div>
    <Logo/>
    <div className="complete-copy"><div className="success-mark"><Icon name="check" size={28}/></div><span className="eyebrow">Profile complete</span><h1>You’re all set, {name.split(' ')[0] || 'Anteater'}!</h1><p>Your people, projects, and possibilities are waiting.</p></div>
    <div className="profile-preview">
      <div className="preview-cover"><span>TEAMUP <b>✦</b></span></div>
      <div className="preview-main">
        <div className="avatar large" style={{ backgroundColor: cssHue(hue) }}>{hasPhoto ? <img src={photoSrc(photo)} alt="Profile"/> : initials}</div>
        <div className="preview-name"><h2>{name || 'New Anteater'}</h2><p><Icon name="graduation" size={16}/>{major || 'UCI Student'} · {year || 'Academic year'}</p></div>
        <div className="preview-block"><span className="section-kicker">Top skills</span><div className="preview-tags">{skills.length ? skills.slice(0, 4).map((s: string) => <span key={s}>{s}</span>) : <small>Add skills anytime from your profile.</small>}</div></div>
        <div className="preview-block"><span className="section-kicker">Team roles</span><div className="preview-tags gold">{roles.length ? roles.slice(0, 4).map((r: string) => <span key={r}>{r}</span>) : <small>Ready to discover your role.</small>}</div></div>
      </div>
    </div>
    <div className="complete-actions"><Button variant="secondary" onClick={onEdit}>Edit profile</Button><Button icon="arrow" onClick={onExplore}>Explore TeamUp</Button></div>
  </div>
}
