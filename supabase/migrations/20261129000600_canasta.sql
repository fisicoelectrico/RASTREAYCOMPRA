-- =====================================================================
-- Canasta familiar: comparar productos equivalentes (cualquier marca) entre
-- D1, Olímpica y Éxito, por unidad (kg, litro, unidad, metro).
--
-- canasta_items         lo que el usuario compra (huevo AA, arroz…) y cuánto
-- canasta_candidatos    productos de cada cadena que cuentan como equivalentes
--                       (elegido = true) o que el usuario descartó (elegido = false,
--                       se guardan para que la revisión no los vuelva a sumar)
-- canasta_historial     precio de cada candidato en cada revisión (cada 6 h)
-- canasta_preferencias  ahorro mínimo para dividir la compra y ciudad
-- =====================================================================

create table public.canasta_items (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  nombre     text not null check (length(nombre) between 1 and 80),
  consulta   text not null check (length(consulta) between 2 and 120), -- se repite en cada revisión
  unidad     text not null check (unidad in ('kg', 'L', 'und', 'm')),
  cantidad   numeric not null check (cantidad > 0),                   -- en su unidad: 2 = 2 kg
  tam_min    numeric check (tam_min > 0),                             -- tamaños aceptables al descubrir
  tam_max    numeric check (tam_max >= tam_min),
  creado_en  timestamptz not null default now()
);
create index canasta_items_usuario on public.canasta_items (user_id);

create table public.canasta_candidatos (
  id               uuid primary key default gen_random_uuid(),
  item_id          uuid not null references public.canasta_items (id) on delete cascade,
  user_id          uuid not null default auth.uid() references auth.users (id) on delete cascade,
  tienda           text not null,
  conector         text not null,
  id_externo       text not null,
  titulo           text not null,
  url              text not null,
  imagen           text,
  marca            text,
  tamano           numeric not null check (tamano > 0),               -- en la unidad del ítem
  precio           bigint not null check (precio > 0),
  precio_antes     bigint,
  disponible       boolean not null default true,
  elegido          boolean not null default true,
  descubierto      boolean not null default false,                    -- lo sumó la revisión, no el usuario
  errores_seguidos int not null default 0,
  revisado_en      timestamptz not null default now(),
  unique (item_id, conector, id_externo)
);
create index canasta_candidatos_item on public.canasta_candidatos (item_id);

create table public.canasta_historial (
  id            bigint generated always as identity primary key,
  candidato_id  uuid not null references public.canasta_candidatos (id) on delete cascade,
  precio        bigint not null,
  disponible    boolean not null,
  capturado_en  timestamptz not null default now()
);
create index canasta_historial_fecha on public.canasta_historial (candidato_id, capturado_en);

create table public.canasta_preferencias (
  user_id        uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  ahorro_minimo  int not null default 10000 check (ahorro_minimo between 0 and 1000000),
  ciudad         text not null default 'Valledupar' check (length(ciudad) between 2 and 60)
);

-- Un candidato pertenece al mismo usuario que su ítem (poka-yoke a nivel de datos).
create or replace function public.canasta_mismo_dueno()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.canasta_items i where i.id = new.item_id and i.user_id = new.user_id) then
    raise exception 'El candidato no pertenece al mismo usuario que el producto de la canasta';
  end if;
  return new;
end;
$$;
create trigger canasta_candidatos_mismo_dueno
before insert or update of item_id, user_id on public.canasta_candidatos
for each row execute function public.canasta_mismo_dueno();

-- El precio con que se agrega un candidato es el primer punto de su historial.
create or replace function public.canasta_historial_inicial()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.canasta_historial (candidato_id, precio, disponible, capturado_en)
  values (new.id, new.precio, new.disponible, new.revisado_en);
  return new;
end;
$$;
create trigger canasta_candidatos_historial_inicial
after insert on public.canasta_candidatos
for each row execute function public.canasta_historial_inicial();

-- ---------------------------------------------------------------------
-- Seguridad: cada quien ve y toca solo lo suyo.
-- El usuario puede aceptar o descartar un candidato (columna elegido), pero los
-- precios solo los escribe la Edge Function con service role.
-- ---------------------------------------------------------------------
alter table public.canasta_items        enable row level security;
alter table public.canasta_candidatos   enable row level security;
alter table public.canasta_historial    enable row level security;
alter table public.canasta_preferencias enable row level security;

create policy "canasta items: dueño todo" on public.canasta_items for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "canasta candidatos: dueño todo" on public.canasta_candidatos for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "canasta historial: dueño lee" on public.canasta_historial for select to authenticated
  using (exists (select 1 from public.canasta_candidatos c where c.id = candidato_id and c.user_id = (select auth.uid())));
create policy "canasta preferencias: dueño todo" on public.canasta_preferencias for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

grant select, insert, update, delete on public.canasta_items to authenticated;
grant select, insert, delete on public.canasta_candidatos to authenticated;
grant update (elegido) on public.canasta_candidatos to authenticated; -- solo aceptar/descartar
grant select on public.canasta_historial to authenticated;
grant select, insert, update on public.canasta_preferencias to authenticated;

grant select, insert, update, delete on public.canasta_items, public.canasta_candidatos,
  public.canasta_historial, public.canasta_preferencias to service_role;
grant usage, select on sequence public.canasta_historial_id_seq to service_role;

revoke all on public.canasta_items, public.canasta_candidatos, public.canasta_historial, public.canasta_preferencias from anon;
revoke execute on function public.canasta_mismo_dueno() from public, anon, authenticated;
revoke execute on function public.canasta_historial_inicial() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- pg_cron: revisar la canasta cada 6 horas, media hora después de los vigilados
-- (00:30, 06:30, 12:30, 18:30 UTC), con el mismo secreto de Vault.
-- ---------------------------------------------------------------------
select cron.schedule(
  'canasta-cada-6h',
  '30 */6 * * *',
  $cron$
  select net.http_post(
    url     := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/canasta',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body    := '{"accion":"revisar"}'::jsonb,
    timeout_milliseconds := 150000
  );
  $cron$
);
