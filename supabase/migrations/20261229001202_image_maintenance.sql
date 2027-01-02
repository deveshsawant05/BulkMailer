begin;

create role bulkmailer_image_maintenance nologin;

-- Match the attachment cleanup boundary. The login needs only these two operations.
alter function public.claim_expired_image() security definer;
alter function public.finish_expired_image(uuid) security definer;
grant execute on function public.claim_expired_image(), public.finish_expired_image(uuid)
  to bulkmailer_image_maintenance;

commit;
