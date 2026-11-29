-- "Descuento real": p_base = 'real' compara solo contra la mediana de los precios que el censo
-- registró (productos con 7+ días de historia). A diferencia de 'mediana', no cae al precio
-- tachado de la tienda cuando falta historia: esos productos simplemente no salen.
create or replace function public.ofertas_censo(
  p_areas      text[]  default null,
  p_conectores text[]  default null,
  p_umbral     numeric default 0.10,
  p_base       text    default 'mediana',
  p_limite     int     default 200
)
returns table (
  id bigint, conector text, id_externo text, titulo text, marca text, url text, imagen text,
  areas text[], precio int, referencia int, base text, bajada numeric, precios_30d int[], visto_en timestamptz
)
language sql stable security invoker set search_path = ''
as $$
  with base as (
    select p.*,
      case p_base
        when 'anterior' then p.precio_anterior
        when 'normal'   then p.precio_normal
        when 'real'     then case when p.base_ref = 'mediana' then p.precio_ref end
        else p.precio_ref
      end as ref,
      case p_base when 'mediana' then p.base_ref when 'real' then 'mediana' else p_base end as base_usada
    from public.censo_productos p
    where p.disponible
      and p.ultimo_dia >= (now() at time zone 'America/Bogota')::date - 1
      and (p_areas is null or p.areas && p_areas)
      and (p_conectores is null or p.conector = any (p_conectores))
  )
  select b.id, b.conector, b.id_externo, b.titulo, b.marca, b.url, b.imagen, b.areas, b.precio,
         b.ref, b.base_usada, round(1 - b.precio::numeric / b.ref, 4), b.precios_30d, b.visto_en
  from base b
  where b.ref > 0 and b.precio <= b.ref * (1 - p_umbral)
  order by 1 - b.precio::numeric / b.ref desc
  limit least(greatest(p_limite, 1), 500)
$$;
revoke execute on function public.ofertas_censo from public, anon;
grant execute on function public.ofertas_censo to authenticated, service_role;
