-- =====================================================================
-- Live classes: a timetable of YouTube lessons that every student watches
-- at the same moment, with a break in the middle.
-- Paste this whole file into Supabase → SQL Editor → New query → Run.
-- Needs schema.sql (is_staff) to be in place already. Safe to run again.
-- =====================================================================

create table if not exists live_classes (
  id                   uuid primary key default gen_random_uuid(),
  title                text not null,
  subject              text not null check (subject in ('physics','chemistry')),
  teacher              text,
  starts_at            timestamptz not null,
  ended_at             timestamptz,            -- set when staff end a class early
  video_id             text check (video_id ~ '^[A-Za-z0-9_-]{11}$'),
  duration_seconds     int not null default 0 check (duration_seconds >= 0),
  break_times          int[] not null default '{}',   -- where each break starts, in seconds of video
  break_length_seconds int not null default 0 check (break_length_seconds >= 0),
  created_by           uuid references profiles(id) on delete set null,
  created_at           timestamptz default now(),
  constraint live_video_has_length check (video_id is null or duration_seconds > 0)
);
-- Lets students pick their own video speed in this class. Off means everyone stays together.
alter table live_classes add column if not exists allow_speed boolean not null default false;
-- Earlier versions had one break, in break_at_seconds. Move it into the list of breaks.
alter table live_classes add column if not exists break_times int[] not null default '{}';
alter table live_classes drop constraint if exists live_break_inside_video;
do $$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'public'
              and table_name = 'live_classes' and column_name = 'break_at_seconds') then
    execute 'update live_classes set break_times = array[break_at_seconds]
              where break_times = ''{}'' and break_length_seconds > 0 and break_at_seconds > 0';
  end if;
end $$;
alter table live_classes drop constraint if exists live_breaks_inside_video;
alter table live_classes add constraint live_breaks_inside_video
  check (0 < all (break_times) and duration_seconds > all (break_times));
create index if not exists live_classes_starts_at_idx on live_classes (starts_at);

-- Students get no policy on this table at all, the same way as questions.
-- They read it through get_live_classes(), which holds the video back.
alter table live_classes enable row level security;
drop policy if exists "staff manage live classes" on live_classes;
create policy "staff manage live classes" on live_classes for all
  using (is_staff()) with check (is_staff());

-- The timetable for signed-in students. video_id is only filled in from one
-- minute before the start until the class is over, so nobody can open the
-- lesson on YouTube early from here. now_ms lets every page correct its own
-- clock, which is what keeps students at the same place in the video.
create or replace function get_live_classes()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Please sign in.'; end if;
  if exists (select 1 from profiles where id = auth.uid() and is_suspended) then
    raise exception 'Your account is suspended';
  end if;

  return jsonb_build_object(
    'now_ms', (extract(epoch from clock_timestamp()) * 1000)::bigint,
    'classes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'title', c.title, 'subject', c.subject, 'teacher', c.teacher,
        'starts_at', c.starts_at, 'ended_at', c.ended_at,
        'has_video', c.video_id is not null,
        'video_id', case when c.ended_at is null
                          and now() >= c.starts_at - interval '1 minute'
                          and now() <  c.starts_at + make_interval(secs => c.break_length_seconds * cardinality(c.break_times)
                               -- at the slowest speed, 0.75x, the video takes longer to finish
                               + c.duration_seconds / case when c.allow_speed then 0.75 else 1 end)
                         then c.video_id end,
        'duration_seconds', c.duration_seconds,
        'break_times', c.break_times,
        'break_length_seconds', c.break_length_seconds,
        'allow_speed', c.allow_speed
      ) order by c.starts_at)
      from (
        select * from live_classes
         where starts_at > now() - interval '12 hours'
           and starts_at < now() + interval '30 days'
         order by starts_at limit 60
      ) c
    ), '[]'::jsonb)
  );
end;
$$;

-- Start and end use the database's clock, never the teacher's computer clock.
-- These run with the caller's own rights, so the staff policy above decides.
create or replace function start_live_class(p_id uuid)
returns void
language plpgsql security invoker set search_path = public as $$
begin
  update live_classes set starts_at = now(), ended_at = null
   where id = p_id and video_id is not null;
  if not found then raise exception 'Add a video before you start this class.'; end if;
end;
$$;

create or replace function end_live_class(p_id uuid)
returns void
language plpgsql security invoker set search_path = public as $$
begin
  update live_classes set ended_at = now() where id = p_id;
  if not found then raise exception 'That class was not found.'; end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Who watched what. One row for each student each time a class runs.
-- Nobody reads or writes this table directly, only through the two functions.
-- ---------------------------------------------------------------------
create table if not exists live_attendance (
  class_id        uuid not null references live_classes(id) on delete cascade,
  user_id         uuid not null references profiles(id) on delete cascade,
  starts_at       timestamptz not null,
  joined_at       timestamptz not null default now(),
  last_seen_at    timestamptz not null default now(),
  watched_seconds double precision not null default 0,
  primary key (class_id, user_id, starts_at)
);
alter table live_attendance enable row level security;
revoke all on live_attendance from anon, authenticated;

-- The class page calls this every 15 seconds with the seconds of video that played since
-- last time. A student can't be credited faster than the video can really play.
create or replace function record_live_watch(p_class uuid, p_seconds double precision)
returns void
language plpgsql security definer set search_path = public as $$
declare
  c live_classes;
begin
  if auth.uid() is null or is_staff() then return; end if;
  if not exists (select 1 from profiles where id = auth.uid() and not is_suspended) then return; end if;
  select * into c from live_classes where id = p_class;
  if c.id is null or c.video_id is null or now() < c.starts_at
     or now() > 2 * interval '1 minute' + coalesce(c.ended_at, c.starts_at + make_interval(secs =>
          c.break_length_seconds * cardinality(c.break_times) + c.duration_seconds / case when c.allow_speed then 0.75 else 1 end)) then
    return;
  end if;

  insert into live_attendance as a (class_id, user_id, starts_at) values (c.id, auth.uid(), c.starts_at)
  on conflict (class_id, user_id, starts_at) do update set
    watched_seconds = least(c.duration_seconds, a.watched_seconds + least(
      greatest(p_seconds, 0),
      extract(epoch from now() - a.last_seen_at) * case when c.allow_speed then 2.1 else 1.1 end)),
    last_seen_at = now();
end;
$$;

-- The teacher's report: who joined, how much they watched, and their papers in this
-- subject since the class.
create or replace function get_live_report(p_class uuid)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  c live_classes;
begin
  if not is_staff() then raise exception 'Staff only.'; end if;
  select * into c from live_classes where id = p_class;
  if c.id is null then raise exception 'That class was not found.'; end if;

  return jsonb_build_object(
    'joined', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', a.user_id, 'name', coalesce(p.full_name, p.display_name, 'Student'),
        'joined_at', a.joined_at, 'last_seen_at', a.last_seen_at, 'watched_seconds', a.watched_seconds,
        'papers', r.papers, 'average', r.average
      ) order by a.watched_seconds desc, p.full_name)
      from live_attendance a
      join profiles p on p.id = a.user_id
      cross join lateral (
        select count(*) as papers, round(avg(t.percentage)) as average
          from attempts t join papers q on q.id = t.paper_id
         where t.user_id = a.user_id and q.subject = c.subject and t.completed_at >= c.starts_at
      ) r
      where a.class_id = c.id and a.starts_at = c.starts_at
    ), '[]'::jsonb),
    'missed', coalesce((
      select jsonb_agg(m.name order by m.name) from (
        select coalesce(p.full_name, p.display_name, 'Student') as name from profiles p
         where p.role = 'student' and not p.is_suspended and p.created_at <= c.starts_at
           and not exists (select 1 from live_attendance a
                            where a.class_id = c.id and a.user_id = p.id and a.starts_at = c.starts_at)
      ) m
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function record_live_watch(uuid, double precision) from public, anon;
revoke all on function get_live_report(uuid)                     from public, anon;
grant execute on function record_live_watch(uuid, double precision) to authenticated;
grant execute on function get_live_report(uuid)                     to authenticated;

revoke all on function get_live_classes()      from public, anon;
revoke all on function start_live_class(uuid)  from public, anon;
revoke all on function end_live_class(uuid)    from public, anon;
grant execute on function get_live_classes()     to authenticated;
grant execute on function start_live_class(uuid) to authenticated;
grant execute on function end_live_class(uuid)   to authenticated;
grant select, insert, update, delete on live_classes to authenticated;
