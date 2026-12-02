-- Wake quote-reference-image only while pictures still need embedding.
-- Host comes from an existing cron on this database so production and a
-- preview branch each call their own function. The unprefixed slug is the
-- one pg_cron calls; the browser calls the prefixed slug.

do $cron$
declare
  v_host text;
  v_command text;
begin
  select substring(command from $re$https://[a-z0-9]+\.supabase\.co$re$)
    into v_host
  from cron.job
  where jobname in ('fds-process-jobs', 'fds-catalog-thumbs', 'fds-quote-image-index')
  limit 1;

  if v_host is null or v_host = '' then
    v_host := 'https://riaubhtruisbwdlwjzur.supabase.co';
  end if;

  perform cron.unschedule('fds-quote-image-index')
  from cron.job
  where jobname = 'fds-quote-image-index';

  v_command := format($job$
    select net.http_post(
      url := %L || '/functions/v1/quote-reference-image',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-worker-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'fds_worker_secret' limit 1)
      ),
      body := '{"action":"index","source":"cron"}'::jsonb,
      timeout_milliseconds := 60000
    )
    where exists (
      select 1 from public.fds_quote_image_index
      where status = 'pending'
         or (status = 'processing' and claimed_at < now() - interval '10 minutes')
         or (status = 'failed' and attempts < 3)
    );
  $job$, v_host);

  perform cron.schedule('fds-quote-image-index', '* * * * *', v_command);
end
$cron$;

notify pgrst, 'reload schema';
