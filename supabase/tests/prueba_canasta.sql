-- Prueba de seguridad de la canasta: cada quien ve lo suyo, el usuario solo puede
-- aceptar/descartar candidatos (no reescribir precios) y no puede colgar candidatos ajenos.
\set ON_ERROR_STOP on
insert into auth.users values ('00000000-0000-0000-0000-0000000000c1'), ('00000000-0000-0000-0000-0000000000c2')
  on conflict do nothing;

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000c1';
insert into public.canasta_items (nombre, consulta, unidad, cantidad, tam_min, tam_max)
  values ('Huevo AA', 'huevo aa', 'und', 30, 15, 90);
insert into public.canasta_candidatos (item_id, tienda, conector, id_externo, titulo, url, tamano, precio)
  select id, 'D1', 'vtex:d1', '1515', 'Huevo Tipo Aa 30 Und', 'https://x', 30, 15950 from public.canasta_items;
insert into public.canasta_preferencias (ahorro_minimo) values (15000);
select 'C1 ve historial inicial' as caso, count(*) = 1 as ok from public.canasta_historial;
select 'C1 ve su ahorro mínimo' as caso, ahorro_minimo = 15000 and ciudad = 'Valledupar' as ok from public.canasta_preferencias;

update public.canasta_candidatos set elegido = false;
select 'C1 puede descartar' as caso, not elegido as ok from public.canasta_candidatos;

do $$ begin
  update public.canasta_candidatos set precio = 1;
  raise exception 'FALLO: C1 pudo reescribir el precio';
exception when insufficient_privilege then raise notice 'ok: C1 no puede reescribir precios';
end $$;

do $$ begin
  insert into public.canasta_historial (candidato_id, precio, disponible) select id, 1, true from public.canasta_candidatos;
  raise exception 'FALLO: C1 pudo escribir historial';
exception when insufficient_privilege then raise notice 'ok: C1 no escribe historial';
end $$;

-- C2 no ve nada de C1 ni puede colgarse de su ítem
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000c2';
select 'C2 no ve ítems de C1' as caso, count(*) = 0 as ok from public.canasta_items;
select 'C2 no ve candidatos de C1' as caso, count(*) = 0 as ok from public.canasta_candidatos;
select 'C2 no ve historial de C1' as caso, count(*) = 0 as ok from public.canasta_historial;
select 'C2 no ve preferencias de C1' as caso, count(*) = 0 as ok from public.canasta_preferencias;

reset role;
do $$ begin
  insert into public.canasta_candidatos (item_id, user_id, tienda, conector, id_externo, titulo, url, tamano, precio)
    select id, '00000000-0000-0000-0000-0000000000c2', 'X', 'x', '1', 't', 'u', 1, 1 from public.canasta_items limit 1;
  raise exception 'FALLO: se pudo colgar un candidato de C2 en el ítem de C1';
exception when raise_exception then
  if sqlerrm like 'FALLO%' then raise; end if;
  raise notice 'ok: el trigger impide candidatos de otro dueño';
end $$;

select 'cron de la canasta programado' as caso, count(*) = 1 as ok from cron.job where jobname = 'canasta-cada-6h';
