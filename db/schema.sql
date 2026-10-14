-- TeamUp schema. Idempotent: safe to run against an existing database.
--   psql "$DATABASE_URL" -f db/schema.sql     (or: npm run db:push)
--
-- Scope of this pass: accounts, sessions, profiles, and the campus event
-- catalog. Courts, invites, join requests and chat still live in the client
-- store; their tables land in the next pass and are sketched at the bottom so
-- the shape is settled before anything is written against it.

create extension if not exists pgcrypto; -- gen_random_uuid()

-- ---------------------------------------------------------------- accounts

create table if not exists users (
  id             uuid primary key default gen_random_uuid(),
  -- stored lowercased; the app only admits @uci.edu today but the constraint
  -- lives in the API so opening up to other campuses is a one-line change
  email          text        not null,
  name           text        not null,
  photo_url      text        not null default '',
  -- '' means "not set". A blank profile is a supported state: the app shows
  -- all of campus rather than inferring a field. Never default these.
  year           text        not null default '',
  major          text        not null default '',
  major_id       text,
  bio            text        not null default '',
  looking_for    text,
  commitment     smallint    not null default 2 check (commitment between 1 and 4),
  -- 5 working-style axes in 0..1; null = quiz skipped, which EXCLUDES the
  -- style factor from scoring rather than penalizing the user
  style          real[],
  match_on_year  boolean     not null default true,
  open_to_join   boolean     not null default true,
  totp_secret    text,
  totp_enabled   boolean     not null default false,
  last_active_at timestamptz not null default now(),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint users_style_len check (style is null or array_length(style, 1) = 5)
);

create unique index if not exists users_email_key on users (lower(email));

-- Opaque bearer tokens, stored only as a sha-256 hash so a database leak
-- can't be replayed as a login. Rows are deleted on sign-out and expiry.
create table if not exists sessions (
  token_hash   text        primary key,
  user_id      uuid        not null references users (id) on delete cascade,
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at   timestamptz not null,
  user_agent   text
);

create index if not exists sessions_user_idx on sessions (user_id);
create index if not exists sessions_expiry_idx on sessions (expires_at);

-- Sign-in throttling. Kept in Postgres rather than process memory because
-- functions scale out — an in-memory counter only limits whoever happens to
-- land on the same instance, which is no limit at all.
create table if not exists auth_attempts (
  -- 'email:someone@uci.edu' or 'ip:1.2.3.4'
  key         text        not null,
  attempted_at timestamptz not null default now()
);

create index if not exists auth_attempts_key_idx on auth_attempts (key, attempted_at desc);

-- ---------------------------------------------------------------- profile

-- Normalized rather than jsonb: Find filters by skill name, so this needs to
-- be an index, not a scan.
create table if not exists user_skills (
  user_id  uuid     not null references users (id) on delete cascade,
  name     text     not null,
  level    smallint not null check (level between 1 and 3),
  -- one line of "how I've used it"; its ABSENCE is what the matcher's
  -- anti-inflation discount keys off, so null is meaningful here
  evidence text,
  primary key (user_id, name)
);

create index if not exists user_skills_name_idx on user_skills (name);

create table if not exists user_classes (
  user_id uuid    not null references users (id) on delete cascade,
  code    text    not null,
  -- opt-in per class: false means classmates can't see it at all
  visible boolean not null default true,
  primary key (user_id, code)
);

create index if not exists user_classes_code_idx on user_classes (code) where visible;

-- what someone wants to DO on a team (TEAM_ROLES). Normalized so the
-- large-pool filter is an index lookup rather than a scan over json.
create table if not exists user_roles (
  user_id uuid not null references users (id) on delete cascade,
  role    text not null,
  primary key (user_id, role)
);

create index if not exists user_roles_role_idx on user_roles (role);

create table if not exists user_clubs (
  user_id uuid not null references users (id) on delete cascade,
  club    text not null,
  primary key (user_id, club)
);

create table if not exists user_event_interest (
  user_id  uuid not null references users (id) on delete cascade,
  event_id text not null,
  primary key (user_id, event_id)
);

create table if not exists user_preferred_types (
  user_id uuid not null references users (id) on delete cascade,
  type    text not null,
  primary key (user_id, type)
);

-- ---------------------------------------------------------------- campus

-- Curated, not user-generated: seeded from db/seed.ts today, written by an
-- admin tool later. Ids stay the short human ones ('e1') so seeded client
-- state and database rows refer to the same event.
create table if not exists events (
  id               text primary key,
  name             text        not null,
  type             text        not null,
  image_url        text,
  date             text        not null,
  time             text,
  location         text        not null,
  map_url          text,
  teams_forming    integer     not null default 0,
  hot              boolean     not null default false,
  description      text,
  deadline         text,
  cost             text,
  team_rules       text,
  bring            text,
  prizes           text,
  organizer        text,
  contact          text,
  registration_url text,
  -- skill-cluster ids this event is relevant to; {} = all-campus
  domains          text[]      not null default '{}',
  updated_at       timestamptz not null default now()
);

-- Full UCI course catalog, imported from Anteater API (the project formerly
-- known as PeterPortal): `npm run db:courses`. Roughly ten thousand rows, so
-- it lives here and is searched over the wire rather than bundled into the
-- client — shipping the whole catalog to every phone would dwarf the app.
create table if not exists courses (
  -- 'COMPSCI161' — the API's own id, stable across imports
  id         text primary key,
  -- 'COMPSCI 161' — what students actually write, and what user_classes stores
  code       text not null,
  department text not null,
  number     text not null,
  title      text not null,
  school     text,
  units      real,
  -- precomputed lowercase letters-and-digits forms, so a typeahead can match
  -- what students actually type against what the registrar actually calls it:
  -- 'I&C SCI 162' has dept_key 'icsci', which a query of "ics 162" prefixes.
  code_key   text not null default '',
  dept_key   text not null default '',
  updated_at timestamptz not null default now()
);

-- search hits code and title; trigram handles the "162" and "databases" cases
-- that a prefix index can't
create extension if not exists pg_trgm;

create index if not exists courses_code_trgm on courses using gin (code gin_trgm_ops);
create index if not exists courses_title_trgm on courses using gin (title gin_trgm_ops);
create index if not exists courses_dept_idx on courses (department);
-- the code_key / dept_key indexes live in the migrations section at the
-- bottom: they depend on columns added by an alter, so they must run after it

-- ------------------------------------------------------------- migrations
--
-- `create table if not exists` only ever CREATES — it will not add a column to
-- a table that already exists, so a schema change made by editing a create
-- block above silently does nothing on any database that predates it. Columns
-- added after a table first shipped go here instead, as explicit idempotent
-- alters, and stay here.

alter table courses add column if not exists code_key text not null default '';
alter table courses add column if not exists dept_key text not null default '';

-- indexes on the columns just added, so they cannot run before the alters
create index if not exists courses_code_key_idx on courses (code_key text_pattern_ops);
create index if not exists courses_dept_key_idx on courses (dept_key text_pattern_ops);

-- ---------------------------------------------------------------- next pass
--
-- projects(id, owner_id, name, type, team_size, event_id, class_code,
--          deadline, blurb, owner_role)
-- project_roles(project_id, idx, role_label)
-- court_spots(project_id, idx, role_label, occupant_id, status)
-- team_invites(id, project_id, user_id, direction, status)
-- messages(id, thread_id, from_id, body, created_at)
-- groups(id, name, image_hue, created_by) / group_members(group_id, user_id)
--
-- The mutual-accept rule is a database invariant, not just app logic: a spot
-- may only reach status 'confirmed' when a matching invite/request row exists
-- with status 'accepted'. Enforce it with a trigger when these land.
