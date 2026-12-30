begin;
alter table public.templates add column editor_content jsonb, add column revision integer not null default 0;
alter table public.campaigns add column source_template_name text;
alter table public.templates add constraint template_content_object check (
  editor_content is null or jsonb_typeof(editor_content) = 'object'
);
grant update (editor_content, revision, category_slug) on public.templates to bulkmailer_app;
grant select on public.template_categories to bulkmailer_app;
create policy categories_read on public.template_categories for select to bulkmailer_app using (true);
create policy templates_published on public.templates for select to bulkmailer_app
  using (user_id is null and published_at is not null and retired_at is null);
grant select, insert, delete on public.template_variables to bulkmailer_app;
create policy variable_read on public.template_variables for select to bulkmailer_app using (
  exists (select from public.templates t where t.id = template_id)
);
create policy variable_insert on public.template_variables for insert to bulkmailer_app with check (
  exists (select from public.templates t where t.id = template_id and t.user_id = auth.uid())
);
create policy variable_delete on public.template_variables for delete to bulkmailer_app using (
  exists (select from public.templates t where t.id = template_id and t.user_id = auth.uid())
);
grant select, insert, delete on public.template_favourites to bulkmailer_app;
create policy favourites_owner on public.template_favourites to bulkmailer_app
  using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, delete on public.signatures to bulkmailer_app;
grant update (name, body_html) on public.signatures to bulkmailer_app;
create policy signatures_owner on public.signatures to bulkmailer_app
  using (user_id = auth.uid()) with check (user_id = auth.uid());
grant update (variable_definitions, source_template_name) on public.campaigns to bulkmailer_app;

create table public.image_assets (
  id uuid primary key,
  user_id uuid references auth.users(id) on delete set null,
  extension text not null check (extension in ('png', 'jpg')),
  size_bytes int not null check (size_bytes between 1 and 5242880),
  state text not null default 'pending' check (state in ('pending', 'ready', 'deleting')),
  unreferenced_at timestamptz default now()
);
create index image_assets_owner on public.image_assets(user_id);
alter table public.image_assets enable row level security;
revoke all on public.image_assets from public, anon, authenticated, service_role;
grant select, insert on public.image_assets to bulkmailer_app;
grant update (state) on public.image_assets to bulkmailer_app;
create policy image_owner on public.image_assets to bulkmailer_app
  using (user_id = auth.uid()) with check (user_id = auth.uid() and user_id is not null);

create table public.image_references (
  image_id uuid not null references public.image_assets(id) on delete restrict,
  template_id uuid references public.templates(id) on delete cascade,
  signature_id uuid references public.signatures(id) on delete cascade,
  campaign_id uuid references public.campaigns(id) on delete cascade,
  check (num_nonnulls(template_id, signature_id, campaign_id) = 1),
  unique(image_id, template_id),
  unique(image_id, signature_id),
  unique(image_id, campaign_id)
);
create index image_refs_template on public.image_references(template_id);
create index image_refs_signature on public.image_references(signature_id);
create index image_refs_campaign on public.image_references(campaign_id);
alter table public.image_references enable row level security;
revoke all on public.image_references from public, anon, authenticated, service_role;
grant select, insert, delete on public.image_references to bulkmailer_app;
create policy image_refs_read on public.image_references for select to bulkmailer_app using (
  exists(select from public.templates t where t.id = template_id)
  or exists(select from public.signatures s where s.id = signature_id)
  or exists(select from public.campaigns c where c.id = campaign_id)
);
create function public.can_reference_shared_image(asset uuid, suffix text default null)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select from public.image_assets a
      join public.image_references r on r.image_id = a.id
      left join public.templates t on t.id = r.template_id
      left join public.campaigns c on c.id = r.campaign_id
      left join public.signatures s on s.id = r.signature_id
    where a.id = asset and a.state = 'ready' and (suffix is null or a.extension = suffix)
      and ((t.user_id is null and t.published_at is not null and t.retired_at is null)
        or t.user_id = auth.uid() or c.user_id = auth.uid() or s.user_id = auth.uid())
  );
$$;
revoke all on function public.can_reference_shared_image(uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.can_reference_shared_image(uuid,text) to bulkmailer_app;
create policy image_refs_insert on public.image_references for insert to bulkmailer_app with check (
  (exists(select from public.templates t where t.id = template_id and t.user_id = auth.uid())
   or exists(select from public.signatures s where s.id = signature_id)
   or exists(select from public.campaigns c where c.id = campaign_id))
  and (exists(select from public.image_assets a where a.id = image_id and a.state = 'ready')
   or public.can_reference_shared_image(image_id))
);
create policy image_refs_delete on public.image_references for delete to bulkmailer_app using (
  exists(select from public.templates t where t.id = template_id and t.user_id = auth.uid())
  or exists(select from public.signatures s where s.id = signature_id)
  or exists(select from public.campaigns c where c.id = campaign_id)
);

create function public.track_image_reference() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    update public.image_assets set unreferenced_at = null
      where id = new.image_id and state = 'ready';
    if not found then
      raise exception 'Image is unavailable';
    end if;
    return new;
  end if;
  perform 1 from public.image_assets where id = old.image_id for update;
  if not exists(select from public.image_references where image_id = old.image_id) then
    update public.image_assets set unreferenced_at = now() where id = old.image_id;
  end if;
  return old;
end;
$$;
revoke all on function public.track_image_reference() from public, anon, authenticated, service_role;
create trigger image_ref_changes after insert or delete on public.image_references
  for each row execute function public.track_image_reference();

create function public.claim_expired_image()
returns table(id uuid, extension text) language sql set search_path = '' as $$
  update public.image_assets a set state = 'deleting'
  where a.id = (
    select candidate.id from public.image_assets candidate
    where candidate.unreferenced_at <= now() - interval '7 days'
      and not exists (select from public.image_references r where r.image_id = candidate.id)
    order by (candidate.state = 'deleting') desc, candidate.unreferenced_at, candidate.id
    limit 1 for update skip locked
  )
  and not exists (select from public.image_references r where r.image_id = a.id)
  returning a.id, a.extension;
$$;
create function public.finish_expired_image(asset uuid)
returns void language sql set search_path = '' as $$
  delete from public.image_assets where id = asset and state = 'deleting'
    and not exists (select from public.image_references r where r.image_id = asset);
$$;
revoke all on function public.claim_expired_image(), public.finish_expired_image(uuid)
  from public, anon, authenticated, service_role, bulkmailer_app;

-- Text-only starters reuse the existing digest, product launch, event and welcome concepts.
insert into public.templates(id,name,subject_template,body_template,editor_kind,category_slug,editor_content,published_at) values ('fc600000-0000-4000-8000-000000000001','Professional introduction','An introduction to {{company}}','<h2>Hello {{first_name}},</h2><p>I’m reaching out to see whether we could help your team at {{company}}. Would a short conversation next week be useful?</p>','standard','professional-outreach','{"type":"doc","content":[{"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"Hello {{first_name}},"}]},{"type":"paragraph","content":[{"type":"text","text":"I’m reaching out to see whether we could help your team at {{company}}. Would a short conversation next week be useful?"}]}]}',now());
insert into public.template_variables(template_id,variable_key) values ('fc600000-0000-4000-8000-000000000001','company');
insert into public.template_variables(template_id,variable_key) values ('fc600000-0000-4000-8000-000000000001','first_name');
insert into public.templates(id,name,subject_template,body_template,editor_kind,category_slug,editor_content,published_at) values ('fc600000-0000-4000-8000-000000000002','Thoughtful follow-up','Following up, {{first_name}}','<h2>Hi {{first_name}},</h2><p>I wanted to follow up on my previous note. If the timing works for you, I’d be glad to discuss the next step.</p>','standard','follow-ups','{"type":"doc","content":[{"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"Hi {{first_name}},"}]},{"type":"paragraph","content":[{"type":"text","text":"I wanted to follow up on my previous note. If the timing works for you, I’d be glad to discuss the next step."}]}]}',now());
insert into public.template_variables(template_id,variable_key) values ('fc600000-0000-4000-8000-000000000002','first_name');
insert into public.templates(id,name,subject_template,body_template,editor_kind,category_slug,editor_content,published_at) values ('fc600000-0000-4000-8000-000000000003','The Weekly Digest','The Weekly Digest','<h2>The Weekly Digest</h2><p>Here’s what’s new this week, {{first_name}}. Share your lead story, a quick update and what’s coming next.</p>','visual','newsletters','{"schemaVersion":12,"counters":{"u_row":1,"u_column":1,"u_content_text":1},"body":{"id":"body","rows":[{"id":"starter-row","cells":[1],"values":{},"columns":[{"id":"starter-column","values":{},"contents":[{"id":"starter-content","type":"text","values":{"text":"<h2>The Weekly Digest</h2><p>Here’s what’s new this week, {{first_name}}. Share your lead story, a quick update and what’s coming next.</p>","containerPadding":"20px","textAlign":"left"}}]}]}],"values":{"contentWidth":"600px","backgroundColor":"#f0f5ff","contentBackgroundColor":"#ffffff"}}}',now());
insert into public.template_variables(template_id,variable_key) values ('fc600000-0000-4000-8000-000000000003','first_name');
insert into public.templates(id,name,subject_template,body_template,editor_kind,category_slug,editor_content,published_at) values ('fc600000-0000-4000-8000-000000000004','Product launch','Introducing {{product}}','<h2>Introducing {{product}}</h2><p>We’re excited to share what we’ve been working on. Here’s what changed and how you can get started.</p>','visual','announcements','{"schemaVersion":12,"counters":{"u_row":1,"u_column":1,"u_content_text":1},"body":{"id":"body","rows":[{"id":"starter-row","cells":[1],"values":{},"columns":[{"id":"starter-column","values":{},"contents":[{"id":"starter-content","type":"text","values":{"text":"<h2>Introducing {{product}}</h2><p>We’re excited to share what we’ve been working on. Here’s what changed and how you can get started.</p>","containerPadding":"20px","textAlign":"left"}}]}]}],"values":{"contentWidth":"600px","backgroundColor":"#f0f5ff","contentBackgroundColor":"#ffffff"}}}',now());
insert into public.template_variables(template_id,variable_key) values ('fc600000-0000-4000-8000-000000000004','product');
insert into public.templates(id,name,subject_template,body_template,editor_kind,category_slug,editor_content,published_at) values ('fc600000-0000-4000-8000-000000000005','Event invitation','You’re invited to {{event_title}}','<h2>You’re invited</h2><p>Join us for {{event_title}} on {{event_date}}. We’d love to see you there.</p>','visual','invitations','{"schemaVersion":12,"counters":{"u_row":1,"u_column":1,"u_content_text":1},"body":{"id":"body","rows":[{"id":"starter-row","cells":[1],"values":{},"columns":[{"id":"starter-column","values":{},"contents":[{"id":"starter-content","type":"text","values":{"text":"<h2>You’re invited</h2><p>Join us for {{event_title}} on {{event_date}}. We’d love to see you there.</p>","containerPadding":"20px","textAlign":"left"}}]}]}],"values":{"contentWidth":"600px","backgroundColor":"#f0f5ff","contentBackgroundColor":"#ffffff"}}}',now());
insert into public.template_variables(template_id,variable_key) values ('fc600000-0000-4000-8000-000000000005','event_date');
insert into public.template_variables(template_id,variable_key) values ('fc600000-0000-4000-8000-000000000005','event_title');
insert into public.templates(id,name,subject_template,body_template,editor_kind,category_slug,editor_content,published_at) values ('fc600000-0000-4000-8000-000000000006','Welcome aboard','Welcome to {{company}}, {{first_name}}','<h2>Welcome to your workspace, {{first_name}}</h2><p>We’re glad you’re here. Get familiar with your workspace and reach out if you have any questions.</p>','visual','welcome-emails','{"schemaVersion":12,"counters":{"u_row":1,"u_column":1,"u_content_text":1},"body":{"id":"body","rows":[{"id":"starter-row","cells":[1],"values":{},"columns":[{"id":"starter-column","values":{},"contents":[{"id":"starter-content","type":"text","values":{"text":"<h2>Welcome to your workspace, {{first_name}}</h2><p>We’re glad you’re here. Get familiar with your workspace and reach out if you have any questions.</p>","containerPadding":"20px","textAlign":"left"}}]}]}],"values":{"contentWidth":"600px","backgroundColor":"#f0f5ff","contentBackgroundColor":"#ffffff"}}}',now());
insert into public.template_variables(template_id,variable_key) values ('fc600000-0000-4000-8000-000000000006','company');
insert into public.template_variables(template_id,variable_key) values ('fc600000-0000-4000-8000-000000000006','first_name');
commit;
