begin;

alter table public.campaigns add column draft_request_id uuid;
create unique index campaigns_owner_draft_request_idx
  on public.campaigns (user_id, draft_request_id) where draft_request_id is not null;
grant update (draft_request_id) on public.campaigns to bulkmailer_app;

commit;
