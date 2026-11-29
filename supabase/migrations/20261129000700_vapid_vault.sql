-- Llaves VAPID de Web Push en Vault (igual que cron_secret), para no depender de que alguien las
-- pegue a mano como secretos de las Edge Functions. Solo el service role puede leerlas.
--   select vault.create_secret('<publica>', 'vapid_public');
--   select vault.create_secret('<privada>', 'vapid_private');
create or replace function public.vapid_llaves()
returns table (publica text, privada text)
language sql stable security definer set search_path = ''
as $$
  select
    (select decrypted_secret from vault.decrypted_secrets where name = 'vapid_public'),
    (select decrypted_secret from vault.decrypted_secrets where name = 'vapid_private')
$$;
revoke execute on function public.vapid_llaves from public, anon, authenticated;
grant execute on function public.vapid_llaves to service_role;
