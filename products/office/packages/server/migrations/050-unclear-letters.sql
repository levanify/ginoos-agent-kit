alter table plan add column letters_unclear integer not null default 0 check (letters_unclear >= 0), add column letter_unclear_at timestamptz;
grant create on schema door to office_gate;
set role office_gate;
create function door.unclear_letters() returns table (letters integer, last_at timestamptz) language sql stable security definer set search_path = '' as $$
  select l.letters_unclear, l.letter_unclear_at from public.plan l where l.organisation_id = (door.context())[1] $$;
create function door.note_unclear(many integer, at timestamptz) returns void language sql security definer set search_path = '' as $$
  update public.plan set letters_unclear = many, letter_unclear_at = at where organisation_id = (door.context())[1] $$;
create or replace function door.note_letter(which text, at timestamptz) returns void language sql security definer set search_path = '' as $$
  update public.plan set first_letter_at = case which when 'first' then at else first_letter_at end, last_letter_at = case which when 'last' then at else last_letter_at end,
    letters_unclear = 0, letter_unclear_at = null where organisation_id = (door.context())[1] $$;
create or replace function door.put_plan(org text, its_name text, its_files integer, its_agent_work integer, its_requests integer, its_waits boolean, its_end timestamptz) returns void language sql security definer set search_path = '' as $$
  insert into public.plan (organisation_id, name, files, agent_work, requests, waits, ends_at) values (org, its_name, its_files, its_agent_work, its_requests, its_waits, its_end)
    on conflict (organisation_id) do update set name = its_name, files = its_files, agent_work = its_agent_work, requests = its_requests, waits = its_waits, ends_at = its_end, first_letter_at = null, last_letter_at = null,
      letters_unclear = 0, letter_unclear_at = null $$;
revoke execute on function door.unclear_letters, door.note_unclear from public;
grant execute on function door.unclear_letters, door.note_unclear to office_work;
reset role;
revoke create on schema door from office_gate;
