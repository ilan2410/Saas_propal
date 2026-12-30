create table if not exists public.landing_audience (
  month_start date not null,
  event_name text not null,
  total bigint not null default 0,
  primary key (month_start, event_name)
);

alter table public.landing_audience enable row level security;
revoke all on public.landing_audience from public, anon, authenticated;
grant select, insert, update, delete on public.landing_audience to service_role;

create or replace function public.count_landing_event(event_name text)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  current_month date := date_trunc('month', now() at time zone 'UTC')::date;
begin
  insert into public.landing_audience as counts (month_start, event_name, total)
  values (current_month, $1, 1)
  on conflict on constraint landing_audience_pkey
  do update set total = counts.total + 1;

  delete from public.landing_audience where month_start < current_month - interval '11 months';
end;
$$;

revoke all on function public.count_landing_event(text) from public, anon, authenticated;
grant execute on function public.count_landing_event(text) to service_role;
