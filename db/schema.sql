-- TeamUp schema. Idempotent: safe to re-run against an existing database.
--   npm run db:push        (your own Neon dev branch)
--   npm run db:push:prod   (the `main` branch — deploying does NOT migrate)
--
-- This is the whole app: accounts, sessions, profiles, the campus event
-- catalog, the course catalog, teams and their rosters, the join handshake,
-- swipes, bookmarks, and chat. Nothing about who is on campus lives in the
-- client any more — there is no sample cohort to fall back to, so every table
-- here is the single answer to its question.
--
-- Statements are applied one at a time by db/migrate.ts, which also reports
-- and removes rows orphaned by the sample cohort before the foreign keys in
-- the migrations section go on.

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

-- One pending email code per address, so requesting a new one replaces the
-- old rather than leaving several valid at once.
--
-- The code is stored as a sha-256 hash of 'email:code' and never in the
-- clear. Be honest about what that buys: a 6-digit code has only a million
-- preimages, so a hash alone would not survive an offline attack on a dump.
-- What actually stops guessing is `attempts` (capped at 5), the 10-minute
-- expiry, and single use — the hash just means a dump isn't immediately a
-- list of live codes.
create table if not exists email_codes (
  email      text        primary key,
  code_hash  text        not null,
  expires_at timestamptz not null,
  attempts   smallint    not null default 0,
  sent_at    timestamptz not null default now()
);

create index if not exists email_codes_expiry_idx on email_codes (expires_at);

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

-- Courses a student has already completed (separate from current classes).
create table if not exists user_completed_classes (
  user_id uuid not null references users(id) on delete cascade,
  code text not null,
  primary key (user_id, code)
);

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

-- ------------------------------------------------------------------- teams
--
-- The v2 team model (docs/team-model.md). ONE table for every team on campus,
-- whoever owns it — v1's split between "my project" and "other people's
-- teams" is what made ownership incoherent.
--
-- USER IDS ARE REAL FOREIGN KEYS. They were `text` with no reference while a
-- 14-person sample cohort existed only in the client: those ids had no row in
-- `users`, so an FK would have rejected a bookmark or a swipe involving one.
-- The cohort is gone, every id is a real account, and referential integrity is
-- the database's job again. The conversion runs in the migrations section at
-- the bottom, because these columns shipped as text.

create table if not exists teams (
  id         text        primary key,
  owner_id   text        not null,
  name       text        not null,
  type       text        not null,
  size       smallint    not null check (size between 2 and 6),
  -- 'open' = listed and takes requests · 'invite' = unlisted, owner invites.
  -- LISTED IS NOT THE SAME AS OPEN: a team is browsable only when it is
  -- 'open' AND has a seat free. That second half is computed, never stored.
  visibility text        not null default 'open' check (visibility in ('open', 'invite')),
  event_id   text,
  class_code text,
  deadline   text,
  blurb      text,
  owner_role text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists teams_owner_idx on teams (owner_id);
create index if not exists teams_event_idx on teams (event_id) where visibility = 'open';
create index if not exists teams_class_idx on teams (class_code) where visibility = 'open';

-- spot labels for the non-owner seats, in order. Ordered rows rather than an
-- array so a label can be reassigned without rewriting the whole column.
create table if not exists team_roles (
  team_id    text     not null references teams (id) on delete cascade,
  idx        smallint not null,
  role_label text     not null,
  primary key (team_id, idx)
);

-- 'pending' = one side agreed, 'confirmed' = both did. The owner is implicit
-- and never stored here.
create table if not exists team_members (
  team_id    text        not null references teams (id) on delete cascade,
  user_id    text        not null,
  role_label text        not null,
  status     text        not null default 'pending' check (status in ('pending', 'confirmed')),
  joined_at  timestamptz not null default now(),
  primary key (team_id, user_id)
);

create index if not exists team_members_user_idx on team_members (user_id);

-- The two-sided handshake. `attempts` backs the throttle: 3 requests, a
-- week's cooldown, one final try, then never again for that team. The cap is
-- on REQUESTS only — an owner can always invite someone who has run out, or
-- three unlucky declines would permanently stop a team recruiting a person it
-- later decides it wants.
create table if not exists join_requests (
  id            text        primary key,
  team_id       text        not null references teams (id) on delete cascade,
  user_id       text        not null,
  role_label    text        not null,
  direction     text        not null check (direction in ('request', 'invite')),
  status        text        not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  attempts      smallint    not null default 1,
  blocked_until timestamptz,
  exhausted     boolean     not null default false,
  created_at    timestamptz not null default now()
);

create index if not exists join_requests_team_idx on join_requests (team_id);
create index if not exists join_requests_user_idx on join_requests (user_id, team_id);

-- A swipe. 'yes' = want to connect, 'later' = send to the back of my grid.
-- 'later' is a DEMOTE and never reaches the other person.
create table if not exists interests (
  from_id    text        not null,
  to_id      text        not null,
  choice     text        not null check (choice in ('yes', 'later')),
  created_at timestamptz not null default now(),
  primary key (from_id, to_id)
);

create index if not exists interests_to_idx on interests (to_id) where choice = 'yes';

-- private bookmarks. Not a signal, not a handshake, visible to nobody else.
create table if not exists saved_people (
  user_id       text not null,
  saved_user_id text not null,
  created_at    timestamptz not null default now(),
  primary key (user_id, saved_user_id)
);

-- ------------------------------------------------------------------- chat
--
-- A thread is a ROW, not a convention. It used to be neither: the client
-- derived a match thread id as `m_<the other person's id>`, which is not
-- symmetric — two people in one conversation computed two different ids, so
-- each wrote into a thread the other never read. It went unnoticed because
-- the only replies were canned ones the client injected locally.
--
-- A match thread's id is still derived rather than random, so both sides can
-- name it without a round trip, but it is derived from BOTH ids in sorted
-- order: m_<lesser uuid>_<greater uuid>. See matchThreadId() in
-- src/logic/team-rules.ts, which the API imports so there is one definition.
create table if not exists threads (
  id         text        primary key,
  kind       text        not null check (kind in ('match', 'group')),
  -- groups only; a match thread is titled by the other person's name
  name       text,
  image_hue  smallint,
  created_by uuid        references users (id) on delete set null,
  created_at timestamptz not null default now()
);

-- Who can read and post. This is the only thing standing between a signed-in
-- student and everyone else's messages, so every read and write checks it.
create table if not exists thread_members (
  thread_id text        not null references threads (id) on delete cascade,
  user_id   uuid        not null references users (id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (thread_id, user_id)
);

create index if not exists thread_members_user_idx on thread_members (user_id);

create table if not exists messages (
  id         text        primary key,
  thread_id  text        not null,
  from_id    text        not null,
  body       text        not null,
  created_at timestamptz not null default now()
);

create index if not exists messages_thread_idx on messages (thread_id, created_at);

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

-- ---------------------------------------------- real ids, real references
--
-- Every user-id column below shipped as `text` with no foreign key, because
-- the sample cohort (u1..u14) and sample teams (t1..t7) were client fixtures
-- with no row in `users`. Supporting real accounts only means that reason is
-- gone, so the columns become `uuid references users (id)`.
--
-- ON DELETE CASCADE throughout: deleting an account takes its swipes,
-- bookmarks, roster seats and messages with it. Note the consequence on
-- `teams.owner_id` — deleting an owner disbands their team rather than
-- orphaning it. There is no account-deletion feature yet; when there is, it
-- should offer to hand each owned team over first.

-- Step 1: remove what the old columns were permitted to hold and the new ones
-- are not — rows pointing at an id that was never an account. db/migrate.ts
-- counts these and prints them BEFORE applying this file, so a destructive
-- migration is never silent. After the first run they match nothing.
delete from team_members
 where not exists (select 1 from users u where u.id::text = team_members.user_id::text);
delete from join_requests
 where not exists (select 1 from users u where u.id::text = join_requests.user_id::text);
delete from interests
 where not exists (select 1 from users u where u.id::text = interests.from_id::text)
    or not exists (select 1 from users u where u.id::text = interests.to_id::text);
delete from saved_people
 where not exists (select 1 from users u where u.id::text = saved_people.user_id::text)
    or not exists (select 1 from users u where u.id::text = saved_people.saved_user_id::text);
delete from messages
 where not exists (select 1 from users u where u.id::text = messages.from_id::text);
-- teams last: it cascades to team_roles, team_members and join_requests
delete from teams
 where not exists (select 1 from users u where u.id::text = teams.owner_id::text);

-- Messages written before threads were rows. Their ids came from the
-- asymmetric `m_<other person>` scheme, so each one sits in a thread only its
-- author could ever read — there is nothing to migrate them to.
delete from messages where not exists (select 1 from threads t where t.id = messages.thread_id);

-- Step 2: the type change. Re-running is a no-op cast on an already-uuid
-- column, which costs a table rewrite on a table this size and buys
-- idempotence without a DO block.
alter table teams         alter column owner_id      type uuid using owner_id::uuid;
alter table team_members  alter column user_id       type uuid using user_id::uuid;
alter table join_requests alter column user_id       type uuid using user_id::uuid;
alter table interests     alter column from_id       type uuid using from_id::uuid;
alter table interests     alter column to_id         type uuid using to_id::uuid;
alter table saved_people  alter column user_id       type uuid using user_id::uuid;
alter table saved_people  alter column saved_user_id type uuid using saved_user_id::uuid;
alter table messages      alter column from_id       type uuid using from_id::uuid;

-- Step 3: the references themselves. drop-then-add rather than a guard block,
-- so the whole file stays single statements with no dollar quoting.
alter table teams drop constraint if exists teams_owner_fk;
alter table teams add constraint teams_owner_fk
  foreign key (owner_id) references users (id) on delete cascade;

alter table team_members drop constraint if exists team_members_user_fk;
alter table team_members add constraint team_members_user_fk
  foreign key (user_id) references users (id) on delete cascade;

alter table join_requests drop constraint if exists join_requests_user_fk;
alter table join_requests add constraint join_requests_user_fk
  foreign key (user_id) references users (id) on delete cascade;

alter table interests drop constraint if exists interests_from_fk;
alter table interests add constraint interests_from_fk
  foreign key (from_id) references users (id) on delete cascade;
alter table interests drop constraint if exists interests_to_fk;
alter table interests add constraint interests_to_fk
  foreign key (to_id) references users (id) on delete cascade;
-- you cannot swipe on yourself; a self-row would read as a match with yourself
alter table interests drop constraint if exists interests_not_self;
alter table interests add constraint interests_not_self check (from_id <> to_id);

alter table saved_people drop constraint if exists saved_people_user_fk;
alter table saved_people add constraint saved_people_user_fk
  foreign key (user_id) references users (id) on delete cascade;
alter table saved_people drop constraint if exists saved_people_saved_fk;
alter table saved_people add constraint saved_people_saved_fk
  foreign key (saved_user_id) references users (id) on delete cascade;

alter table messages drop constraint if exists messages_from_fk;
alter table messages add constraint messages_from_fk
  foreign key (from_id) references users (id) on delete cascade;
alter table messages drop constraint if exists messages_thread_fk;
alter table messages add constraint messages_thread_fk
  foreign key (thread_id) references threads (id) on delete cascade;

-- ------------------------------------------------------- roster invariants
--
-- Two things the API checks on every path that seats someone, enforced here
-- as well because the checks are read-then-write and the Neon HTTP driver
-- sends each statement as its own request: two accepts arriving together can
-- both read the same free seat. The API keeps its checks for the error
-- message; this one is what makes overfilling impossible.
--
-- The owner is not a roster row. Their seat is implicit (filledCount() counts
-- 1 + rows), so an owner row would make the team read as one person fuller
-- than it is.

create or replace function team_members_guard() returns trigger as $guard$
declare
  limit_size smallint;
  owner      uuid;
  others     integer;
  free_role  text;
begin
  -- FOR UPDATE serializes seat-taking per team. Without it two approvals
  -- landing together each counted the roster before the other's row was
  -- committed, both saw a free seat, and a two-person court ended with three
  -- (QA audit H3). The lock makes the second wait; the count below is a new
  -- statement, so it then sees the first one's row.
  select size, owner_id into limit_size, owner from teams where id = new.team_id for update;
  if owner = new.user_id then
    raise exception 'the team owner holds a seat implicitly and is never a roster row';
  end if;
  select count(*) into others
    from team_members
   where team_id = new.team_id and user_id <> new.user_id;
  -- +1 for this row, +1 for the owner
  if others + 2 > limit_size then
    raise exception 'team % has no seat free', new.team_id;
  end if;
  -- The seat, not just the headcount. The API picks the asked-for role if it's
  -- still free, but that pick is read-then-write too: a dozen accepts landing
  -- together all read "Builder is free" and a three-seat court ended up three
  -- Builders (check:crowd's stampede). Under the lock above, a JOIN whose
  -- label is already held as many times as the team has that seat moves to
  -- the first seat with room. Only on insert: a court drag swaps two roles as
  -- two updates, and the first of them is briefly a duplicate on purpose.
  if tg_op = 'INSERT' and exists (
       select 1 from team_roles where team_id = new.team_id and role_label = new.role_label
     ) and (
       select count(*) from team_members
        where team_id = new.team_id and user_id <> new.user_id and role_label = new.role_label
     ) >= (
       select count(*) from team_roles
        where team_id = new.team_id and idx < limit_size - 1 and role_label = new.role_label
     ) then
    select r.role_label into free_role
      from team_roles r
     where r.team_id = new.team_id and r.idx < limit_size - 1
       and (select count(*) from team_members m
             where m.team_id = new.team_id and m.user_id <> new.user_id and m.role_label = r.role_label)
         < (select count(*) from team_roles x
             where x.team_id = new.team_id and x.idx < limit_size - 1 and x.role_label = r.role_label)
     order by r.idx
     limit 1;
    if free_role is not null then
      new.role_label := free_role;
    end if;
  end if;
  return new;
end;
$guard$ language plpgsql;

drop trigger if exists team_members_guard_trg on team_members;
create trigger team_members_guard_trg
  before insert or update on team_members
  for each row execute function team_members_guard();

-- Nobody gets a pending invite or request to a team they're already on. The
-- API checks the roster first, but that's read-then-write: an owner's invite
-- landing while the same person's request was being accepted read the old
-- roster, and the new member was left holding an invite to their own team
-- (check:crowd). This takes the same team-row lock as the roster trigger, so
-- it waits for an accept in flight and then sees its roster row. The accept
-- closes other pending rows AFTER its roster insert, under that lock, which
-- covers the opposite order.
create or replace function join_requests_guard() returns trigger as $jrguard$
begin
  if new.status <> 'pending' then
    return new;
  end if;
  perform 1 from teams where id = new.team_id for update;
  if exists (select 1 from team_members where team_id = new.team_id and user_id = new.user_id) then
    raise exception 'already on team %', new.team_id;
  end if;
  return new;
end;
$jrguard$ language plpgsql;

drop trigger if exists join_requests_guard_trg on join_requests;
create trigger join_requests_guard_trg
  before insert on join_requests
  for each row execute function join_requests_guard();

-- Email ownership is PROVEN now, not asserted. Before this, POST /api/auth
-- took the address on trust: anyone who typed your @uci.edu got a session for
-- your account and could rename it. Null means an account that predates
-- verification — it still has to pass a code at its next sign-in.
alter table users add column if not exists email_verified_at timestamptz;

-- A TOTP secret that has been generated but not yet proven with a code from
-- the authenticator. It is deliberately a SEPARATE column from totp_secret:
-- writing the live secret before the user has a working authenticator is how
-- you lock someone out of their own account.
alter table users add column if not exists totp_pending_secret text;

-- `events.teams_forming` held a hand-written count per event, which Home
-- summed into a campus-wide "teams forming" figure while the database held no
-- teams at all. The API counts real rows now (api/events.ts), so the column is
-- an invented number with nothing reading it.
alter table events drop column if exists teams_forming;

-- A thread needs two people to be a conversation.
--
-- `thread_members` cascades when an account is deleted, but the `threads` row
-- itself does not — it has no single owner to hang off. That left threads
-- with no members and messages nobody could ever reach, which is precisely
-- the orphan the foreign keys above were added to stop.
--
-- Pruning at ONE member rather than zero is the rule, not an optimisation: a
-- match thread whose other side is gone can never continue, and the group
-- rule ("the last person out takes it with them") falls out of the same
-- condition.

-- and the ones already orphaned, from before the trigger existed. Safe to
-- re-run: every thread is created with its members in one transaction, so a
-- committed thread with fewer than two is always wreckage.
delete from threads t
 where (select count(*) from thread_members m where m.thread_id = t.id) < 2;

create or replace function threads_prune() returns trigger as $prune$
begin
  delete from threads t
   where t.id = old.thread_id
     and (select count(*) from thread_members m where m.thread_id = t.id) < 2;
  return null;
end;
$prune$ language plpgsql;

drop trigger if exists threads_prune_trg on thread_members;
create trigger threads_prune_trg
  after delete on thread_members
  for each row execute function threads_prune();

-- Real dates on events, because there were none.
--
-- `events.date` is a curated display string with no year in it ('Oct 17-18',
-- 'Nov 1'), so nothing in the app could tell a past event from an upcoming
-- one. The whole catalog silently went stale: every event on Home had already
-- happened, and Home kept advertising them as things to go and do.
--
-- Nullable on purpose. These are added to a table that already has rows, and
-- an event whose date we do not know must still be VISIBLE — hiding a row
-- because its date is missing would be a worse failure than showing a stale
-- one, since it looks identical to "there is nothing on campus".
alter table events add column if not exists starts_on date;
alter table events add column if not exists ends_on   date;

-- Only set where the `deadline` prose names a firm date. It is not a reason to
-- hide an event: several of these explicitly admit walk-ins after signups
-- close, so registration closing and the event being over are different facts.
alter table events add column if not exists registration_closes_on date;

-- Home and Find ask for upcoming events on every load, ordered by date.
create index if not exists events_upcoming_idx on events (starts_on);

-- A chat message can carry a court invite.
--
-- Inviting someone used to create a join_request and nothing else: the
-- invitee had no screen that showed it and no button that accepted it, so
-- every invite was a dead end. Now an invite is also posted into the 1:1
-- conversation between owner and invitee (created if they never matched),
-- and a message with team_id renders as a card that opens the court.
--
-- `set null`, not cascade: if the team is deleted the message stays as the
-- plain text it was sent with, rather than vanishing from the history.
alter table messages add column if not exists team_id text references teams (id) on delete set null;

-- Profile photos at a size you can actually look at.
--
-- A photo used to live inside photo_url as a data URL, and photo_url goes out
-- with EVERY profile in the people list, so it had to be tiny: 96x96. Find
-- then showed it as a card hundreds of pixels wide. The image now lives here
-- (base64 JPEG, ~512px), served by GET /api/users?photo=<id> with long-lived
-- caching, and photo_url holds only a `photo:<id>:<version>` reference.
alter table users add column if not exists photo_data text;

-- When you last read each conversation.
--
-- This lived in browser memory only, so every reload forgot it: the Chat tab
-- went on counting a message as unread long after you'd read it. Server time
-- on both sides (messages.created_at, read_at) also means a phone with a
-- wrong clock can't make a read message look new.
--
-- thread_id has NO foreign key on purpose. A match's thread id is derived
-- from both user ids (matchThreadId) and its `threads` row only appears with
-- the first message, but an untouched match is still worth one nudge, and
-- opening it has to be able to clear that.
create table if not exists thread_reads (
  user_id   uuid        not null references users (id) on delete cascade,
  thread_id text        not null,
  read_at   timestamptz not null default now(),
  primary key (user_id, thread_id)
);

-- The notification bell on Home.
--
-- Every notice is derived from rows that already exist (requests, interests,
-- rosters, events); these columns only date the moments that had no date.
-- `answered_at`: when an invite or request was accepted or declined, which
-- is when "Ben joined your court" happened, not when it was sent.
alter table join_requests add column if not exists answered_at timestamptz;
-- `created_at`: when an event entered the catalog. updated_at moves on every
-- db:push, so it can't say what's new. Added empty and backfilled to a fixed
-- old date so the events already listed when the bell shipped don't all
-- announce themselves as new; the default then dates every later insert.
-- Safe to re-run: the backfill only touches rows still null.
alter table events add column if not exists created_at timestamptz;
update events set created_at = '2000-01-01' where created_at is null;
alter table events alter column created_at set default now();
alter table events alter column created_at set not null;
-- What the bell's unread count is measured against. Defaulting to now()
-- means existing accounts start with nothing unread rather than every old
-- invite and event lighting up at once.
alter table users add column if not exists notices_seen_at timestamptz not null default now();

-- Notices for things that leave no row behind.
--
-- The bell reads almost everything off rows that already exist (a pending
-- invite IS the notice). These events destroy their row instead: leaving
-- deletes your roster seat, disbanding deletes the team, removing someone
-- from a group deletes their membership. So they are recorded here, in the
-- same transaction as the change, for the people who should hear about it.
--
-- `team_id` / `thread_id` have no foreign key ON PURPOSE: "Ava disbanded
-- Zot n Go" has to outlive Zot n Go. `label` keeps the name for the same
-- reason. `recipients` is who sees it, decided when it happens: the members
-- of a team at the moment it was disbanded, not whoever is around later.
create table if not exists notice_log (
  id          bigserial   primary key,
  kind        text        not null check (kind in (
                'left', 'removed', 'disbanded', 'transferred', 'invite-withdrawn',
                'group-added', 'group-removed', 'role-changed')),
  team_id     text,
  thread_id   text,
  label       text        not null,
  actor_id    uuid        references users (id) on delete set null,
  subject_id  uuid        references users (id) on delete cascade,
  recipients  uuid[]      not null,
  created_at  timestamptz not null default now()
);
create index if not exists notice_log_recipients_idx on notice_log using gin (recipients);

-- Role changes arrived after notice_log shipped to dev: widen the kind check
-- (the create above only applies to a fresh database) and add `detail`, the
-- new role, which the label (the team's name) has no room for.
alter table notice_log drop constraint if exists notice_log_kind_check;
alter table notice_log add constraint notice_log_kind_check check (kind in (
  'left', 'removed', 'disbanded', 'transferred', 'invite-withdrawn',
  'group-added', 'group-removed', 'role-changed'));
alter table notice_log add column if not exists detail text;

-- Opportunities: perks, programs and deadlines worth a student's attention
-- that aren't team events. They used to be a hard-coded array in the client,
-- most of it invented ("Sample" listings with made-up dates), which is the
-- one thing the "no sample data" rule exists to stop. Now a curated catalog
-- like `events`: db/opportunities.ts is the source, `db:push` upserts it, and
-- only real, checked listings go in.
--
-- `closes_on` is the real deadline when there is one; past it the listing is
-- no longer served. `when_text` is the card's prose. `created_at` is when the
-- listing entered the catalog, which is what the bell's "new" is measured on.
create table if not exists opportunities (
  id          text        primary key,
  title       text        not null,
  type        text        not null check (type in ('perk', 'club', 'workshop', 'competition', 'info')),
  org         text        not null,
  description text        not null,
  value       text,
  when_text   text,
  closes_on   date,
  clusters    text[]      not null default '{}',
  url         text        not null,
  cta         text        not null check (cta in ('Claim', 'Learn more', 'Apply', 'RSVP')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Blocks. One row per person you've blocked; the effect is SYMMETRIC (see
-- api/_lib/blocks.ts): neither side sees the other in Find, their 1:1 chat
-- disappears for both, and neither can swipe on, invite, request, message or
-- group-add the other. Shared teams and groups are left alone; leaving is
-- the way out of those, and a blocked person's group messages are hidden
-- from the blocker only. The App Store requires this for an app where
-- strangers message each other (guideline 1.2).
create table if not exists blocks (
  blocker_id uuid        not null references users (id) on delete cascade,
  blocked_id uuid        not null references users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);

create index if not exists blocks_blocked_idx on blocks (blocked_id);

-- Reports, for a person to look at. Both user columns are `set null` rather
-- than cascade: a report has to outlive the account it's about (deleting
-- yourself must not delete the evidence against you), and the name is
-- snapshotted for the same reason. `evidence` is the recent conversation the
-- report was filed from, copied, because the messages themselves can go.
create table if not exists reports (
  id            text        primary key,
  reporter_id   uuid        references users (id) on delete set null,
  reported_id   uuid        references users (id) on delete set null,
  reported_name text        not null,
  reason        text        not null check (reason in ('spam', 'harassment', 'inappropriate', 'fake', 'other')),
  details       text,
  thread_id     text,
  evidence      jsonb       not null default '[]',
  status        text        not null default 'open' check (status in ('open', 'actioned', 'dismissed')),
  created_at    timestamptz not null default now()
);

create index if not exists reports_open_idx on reports (created_at) where status = 'open';

-- Push tokens: one row per device that said yes to notifications. A device
-- belongs to whoever signed in on it last (the upsert moves it), and signing
-- out deletes it, so a shared phone never shows one student another's chats.
-- `env` is which APNs host accepted it: Xcode builds get sandbox tokens,
-- TestFlight and App Store builds production ones, and the sender learns
-- which by trying (api/_lib/push.ts).
create table if not exists push_tokens (
  token        text        primary key,
  user_id      uuid        not null references users (id) on delete cascade,
  platform     text        not null default 'ios' check (platform in ('ios')),
  env          text        not null default 'production' check (env in ('production', 'sandbox')),
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create index if not exists push_tokens_user_idx on push_tokens (user_id);

-- Which campus a person is on. 'campus' is everyone; 'review' is the App
-- Review sandbox (api/_lib/review.ts): Apple's reviewer and the demo students
-- seeded for them by `npm run review:seed`. The two never see each other:
-- discovery, browse and every person-to-person action check it, so the
-- reviewer's credentials, which leave our hands, unlock nobody real.
alter table users add column if not exists cohort text not null default 'campus';
alter table users drop constraint if exists users_cohort_check;
alter table users add constraint users_cohort_check check (cohort in ('campus', 'review', 'test'));
-- 'test': accounts made by the long-running automated checks (check:crowd,
-- check:monkey). Same seal as 'review': they act on each other and never on
-- a real student. Before this, a crowd owner accepted a real account's
-- request to join its team and then handed that team to them (T16-2).
create index if not exists users_cohort_idx on users (cohort) where cohort <> 'campus';

-- A request its sender took back. Kept as a row, not deleted, because the
-- throttle reads `attempts` off these rows: deleting would let someone ask,
-- withdraw and ask again forever, buzzing the owner each time.
alter table join_requests drop constraint if exists join_requests_status_check;
alter table join_requests add constraint join_requests_status_check
  check (status in ('pending', 'accepted', 'declined', 'withdrawn'));

-- The launch waitlist: name and UCI email from the poster's QR code
-- (public/join/index.html). Separate from `users` on purpose: joining the list
-- makes no account and proves nothing about the address; the launch email
-- invites them to sign up properly. `source` is which poster or channel sent
-- them (?src= on the QR link), so placements can be compared.
create table if not exists waitlist (
  email      text        primary key,
  name       text        not null,
  source     text,
  created_at timestamptz not null default now()
);
