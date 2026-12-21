-- 스토리 수사 보드 · Supabase 설정
-- Supabase 대시보드 → SQL Editor → New query 에 이 파일 전체를 붙여 넣고 Run.
-- 여러 번 실행해도 안전하도록 작성했습니다.

-- ───────── 프로필 (멤버 목록에 이메일을 보여 주기 위함) ─────────
create table if not exists public.profiles (
  id uuid primary key references auth.users on delete cascade,
  email text,
  created_at timestamptz not null default now()
);

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email) values (new.id, new.email)
  on conflict (id) do update set email = excluded.email;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 이미 가입한 사람이 있으면 프로필 채우기
insert into public.profiles (id, email)
select id, email from auth.users
on conflict (id) do nothing;

-- ───────── 스토리(보드) ─────────
create table if not exists public.boards (
  id uuid primary key default gen_random_uuid(),
  name text not null default '내 스토리',
  owner uuid not null default auth.uid() references auth.users on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.board_members (
  board_id uuid not null references public.boards on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  role text not null check (role in ('owner', 'editor', 'viewer')),
  created_at timestamptz not null default now(),
  primary key (board_id, user_id)
);
create index if not exists board_members_user_idx on public.board_members (user_id);

-- 초대 코드는 소유자만 볼 수 있게 따로 보관
create table if not exists public.board_invites (
  board_id uuid primary key references public.boards on delete cascade,
  edit_code text not null default replace(gen_random_uuid()::text, '-', ''),
  view_code text not null default replace(gen_random_uuid()::text, '-', '')
);

-- 카드와 연결(실). 카드 내용은 data(jsonb)에 통째로 저장
create table if not exists public.cards (
  id text primary key,
  board_id uuid not null references public.boards on delete cascade,
  data jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);
create index if not exists cards_board_idx on public.cards (board_id);

create table if not exists public.links (
  id text primary key,
  board_id uuid not null references public.boards on delete cascade,
  data jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);
create index if not exists links_board_idx on public.links (board_id);

create or replace function public.touch_updated()
returns trigger language plpgsql as $$
begin new.updated_at = now(); new.updated_by = auth.uid(); return new; end $$;
drop trigger if exists cards_touch on public.cards;
create trigger cards_touch before update on public.cards for each row execute function public.touch_updated();
drop trigger if exists links_touch on public.links;
create trigger links_touch before update on public.links for each row execute function public.touch_updated();

-- ───────── 권한 도우미 ─────────
-- 지금 로그인한 사람의 이 보드 역할: 'owner' | 'editor' | 'viewer' | null
create or replace function public.board_role(b uuid)
returns text language sql stable security definer set search_path = public as $$
  select role from public.board_members where board_id = b and user_id = auth.uid()
$$;

-- 보드를 만들면 만든 사람을 소유자로 등록하고 초대 코드 생성
create or replace function public.on_board_created()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.board_members (board_id, user_id, role) values (new.id, new.owner, 'owner')
  on conflict do nothing;
  insert into public.board_invites (board_id) values (new.id) on conflict do nothing;
  return new;
end $$;
drop trigger if exists boards_created on public.boards;
create trigger boards_created after insert on public.boards
  for each row execute function public.on_board_created();

-- 초대 링크로 참여
create or replace function public.join_board(code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare b uuid; r text;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select board_id, case when edit_code = code then 'editor' else 'viewer' end
    into b, r
    from public.board_invites
   where edit_code = code or view_code = code;
  if b is null then raise exception 'invalid invite'; end if;
  insert into public.board_members (board_id, user_id, role) values (b, auth.uid(), r)
  on conflict (board_id, user_id) do update
    set role = case
      when public.board_members.role = 'owner' then 'owner'
      when excluded.role = 'editor' then 'editor'
      else public.board_members.role end;
  return b;
end $$;

-- 초대 링크 새로 만들기 (예전 링크는 더 이상 쓸 수 없음)
create or replace function public.reset_invites(b uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if public.board_role(b) is distinct from 'owner' then raise exception 'owner only'; end if;
  update public.board_invites
     set edit_code = replace(gen_random_uuid()::text, '-', ''),
         view_code = replace(gen_random_uuid()::text, '-', '')
   where board_id = b;
end $$;

revoke all on function public.join_board(text) from public, anon;
revoke all on function public.reset_invites(uuid) from public, anon;
grant execute on function public.join_board(text) to authenticated;
grant execute on function public.reset_invites(uuid) to authenticated;
grant execute on function public.board_role(uuid) to authenticated;

-- ───────── API 접근 권한 ─────────
-- 새 Supabase 프로젝트는 테이블을 API에 자동으로 열지 않으므로 직접 허용합니다.
-- 실제로 누가 무엇을 볼 수 있는지는 아래 RLS 규칙이 정합니다.
grant usage on schema public to anon, authenticated;
grant select on public.profiles, public.board_invites to authenticated;
grant select, insert, update, delete on public.boards, public.board_members, public.cards, public.links to authenticated;

-- ───────── 행 단위 보안 (RLS) ─────────
alter table public.profiles enable row level security;
alter table public.boards enable row level security;
alter table public.board_members enable row level security;
alter table public.board_invites enable row level security;
alter table public.cards enable row level security;
alter table public.links enable row level security;

drop policy if exists "profiles: me and teammates" on public.profiles;
create policy "profiles: me and teammates" on public.profiles for select to authenticated using (
  id = auth.uid() or exists (
    select 1 from public.board_members m1
    join public.board_members m2 on m1.board_id = m2.board_id
    where m1.user_id = auth.uid() and m2.user_id = profiles.id)
);

drop policy if exists "boards: members read" on public.boards;
create policy "boards: members read" on public.boards for select to authenticated
  using (public.board_role(id) is not null or owner = auth.uid());
drop policy if exists "boards: create own" on public.boards;
create policy "boards: create own" on public.boards for insert to authenticated
  with check (owner = auth.uid());
drop policy if exists "boards: owner edits" on public.boards;
create policy "boards: owner edits" on public.boards for update to authenticated
  using (public.board_role(id) = 'owner') with check (owner = auth.uid());
drop policy if exists "boards: owner deletes" on public.boards;
create policy "boards: owner deletes" on public.boards for delete to authenticated
  using (public.board_role(id) = 'owner');

drop policy if exists "members: members read" on public.board_members;
create policy "members: members read" on public.board_members for select to authenticated
  using (public.board_role(board_id) is not null);
drop policy if exists "members: owner changes role" on public.board_members;
create policy "members: owner changes role" on public.board_members for update to authenticated
  using (public.board_role(board_id) = 'owner' and role <> 'owner')
  with check (role in ('editor', 'viewer'));
drop policy if exists "members: owner removes or self leaves" on public.board_members;
create policy "members: owner removes or self leaves" on public.board_members for delete to authenticated
  using (role <> 'owner' and (public.board_role(board_id) = 'owner' or user_id = auth.uid()));

drop policy if exists "invites: owner reads" on public.board_invites;
create policy "invites: owner reads" on public.board_invites for select to authenticated
  using (public.board_role(board_id) = 'owner');

drop policy if exists "cards: members read" on public.cards;
create policy "cards: members read" on public.cards for select to authenticated
  using (public.board_role(board_id) is not null);
drop policy if exists "cards: editors insert" on public.cards;
create policy "cards: editors insert" on public.cards for insert to authenticated
  with check (public.board_role(board_id) in ('owner', 'editor'));
drop policy if exists "cards: editors update" on public.cards;
create policy "cards: editors update" on public.cards for update to authenticated
  using (public.board_role(board_id) in ('owner', 'editor'))
  with check (public.board_role(board_id) in ('owner', 'editor'));
drop policy if exists "cards: editors delete" on public.cards;
create policy "cards: editors delete" on public.cards for delete to authenticated
  using (public.board_role(board_id) in ('owner', 'editor'));

drop policy if exists "links: members read" on public.links;
create policy "links: members read" on public.links for select to authenticated
  using (public.board_role(board_id) is not null);
drop policy if exists "links: editors insert" on public.links;
create policy "links: editors insert" on public.links for insert to authenticated
  with check (public.board_role(board_id) in ('owner', 'editor'));
drop policy if exists "links: editors update" on public.links;
create policy "links: editors update" on public.links for update to authenticated
  using (public.board_role(board_id) in ('owner', 'editor'))
  with check (public.board_role(board_id) in ('owner', 'editor'));
drop policy if exists "links: editors delete" on public.links;
create policy "links: editors delete" on public.links for delete to authenticated
  using (public.board_role(board_id) in ('owner', 'editor'));

-- ───────── 실시간 반영 ─────────
alter table public.cards replica identity full;
alter table public.links replica identity full;
do $$ begin
  begin alter publication supabase_realtime add table public.cards; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.links; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.board_members; exception when duplicate_object then null; end;
end $$;

-- ───────── 사진 저장소 ─────────
-- 사진 주소는 추측할 수 없는 긴 이름이지만, 주소를 아는 사람은 볼 수 있습니다(공개 버킷).
insert into storage.buckets (id, name, public)
values ('photos', 'photos', true)
on conflict (id) do update set public = true;

drop policy if exists "photos: editors upload" on storage.objects;
create policy "photos: editors upload" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'photos'
    and public.board_role(((storage.foldername(name))[1])::uuid) in ('owner', 'editor')
  );
