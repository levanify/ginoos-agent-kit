update sent set print = '' where did ->> 'approval' in (select id from approval where asked @? '$.**.password');
update approval set asked = '{}', print = '', decided_at = coalesce(decided_at, now()), state = case state when 'waiting' then 'withdrawn' else state end
  where asked @? '$.**.password';
