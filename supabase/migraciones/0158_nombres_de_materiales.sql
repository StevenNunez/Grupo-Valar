-- 0158 · Nombres de materiales de Valar: la lista que sugiere al escribir
--
-- Pedido del 10-12-2026 (Sergio Polanco, Jefe de Terreno): al escribir en la
-- solicitud tienen que aparecer los nombres de lo que se pide, no solo lo que
-- está en el catálogo de Pagnol. El buscador ofrece tres fuentes, separadas:
--   1. Catálogo Pagnol: lo del pañol. Al elegirlo, la línea queda enlazada.
--   2. Ya comprado por Valar (ESTA TABLA): los nombres que Valar ya pidió o
--      compró, y los que alguien agregó a mano. Se actualiza sola.
--   3. Sugerencias genéricas: un diccionario fijo dentro de la plataforma
--      (lib/materiales-genericos.ts), sin base de datos.
--
-- Esto NO es el catálogo de materiales (ese es Pagnol, y acá no se copia nada
-- de él) ni el maestro de Artículos (0027, con códigos de bodega y nombre
-- técnico). Es solo un diccionario de NOMBRES para escribir más rápido y
-- escribirlo siempre igual. Elegir uno escribe el texto; no enlaza nada.
--
-- Cómo crece:
--   · Cada ítem de OC, de compra directa (items_compra) o de solicitud
--     (solped_items) que se guarda suma su descripción (trigger).
--   · «Agregar a la lista» en el buscador, cuando lo escrito no está en
--     ninguna de las tres fuentes (agregar_nombre_material).
-- Lo que solo cambia en tildes, mayúsculas, signos o espacios es el mismo
-- nombre (columna `clave`): no se duplica, se cuenta una vez más.
-- La depuración mensual de duplicados queda para después (pedido del usuario).

create or replace function public.clave_de_nombre(texto text)
returns text
language sql
immutable
as $$
  select btrim(regexp_replace(
    translate(lower(coalesce(texto, '')), 'áéíóúüñàèìòùâêîôû', 'aeiouunaeiouaeiou'),
    '[^a-z0-9½¼¾]+', ' ', 'g'));
$$;

comment on function public.clave_de_nombre(text) is
  'Un nombre sin tildes, mayúsculas ni signos: «Clavos  de Acero (1")» → «clavos de acero 1». Es igual a normalizar() de lib/pagnol/buscador-materiales.ts.';

create table if not exists public.nombres_materiales (
  id bigint generated always as identity primary key,
  empresa_id text not null references public.empresas (id),
  nombre text not null check (char_length(btrim(nombre)) between 2 and 150),
  clave text not null,
  origen text not null check (origen in ('compra', 'solicitud', 'agregado')),
  /* Cuántas veces se pidió o compró: las más usadas salen primero. */
  veces int not null default 1,
  creado_por uuid references auth.users (id) on delete set null,
  creado_en timestamptz not null default now(),
  usado_en timestamptz not null default now(),
  unique (empresa_id, clave)
);

comment on table public.nombres_materiales is
  'Diccionario de nombres para sugerir al escribir (0158): lo ya pedido o comprado por la empresa y lo agregado a mano. No es un catálogo ni enlaza nada.';

alter table public.nombres_materiales enable row level security;
drop policy if exists "nombres materiales: lee" on public.nombres_materiales;
create policy "nombres materiales: lee" on public.nombres_materiales for select to authenticated
  using (empresa_id = (select public.empresa_actual()) and (select public.entra_a('abastecimiento')));
-- Sin políticas de escritura: se escribe por el trigger y por agregar_nombre_material().
grant select on public.nombres_materiales to authenticated;

/* Suma un nombre (o una vez más, si ya estaba). Para uso interno. */
create or replace function public.registrar_nombre_material(p_empresa text, p_nombre text, p_origen text, p_usuario uuid)
returns public.nombres_materiales
language plpgsql
security definer
set search_path = public
as $$
declare
  limpio text := btrim(regexp_replace(coalesce(p_nombre, ''), '\s+', ' ', 'g'));
  fila public.nombres_materiales;
begin
  if p_empresa is null or char_length(limpio) < 2 or char_length(limpio) > 150
     or public.clave_de_nombre(limpio) = '' then
    return null;
  end if;
  insert into public.nombres_materiales (empresa_id, nombre, clave, origen, creado_por)
  values (p_empresa, limpio, public.clave_de_nombre(limpio), p_origen, p_usuario)
  on conflict (empresa_id, clave) do update
    set veces = public.nombres_materiales.veces + 1,
        usado_en = now()
  returning * into fila;
  return fila;
end;
$$;

revoke all on function public.registrar_nombre_material(text, text, text, uuid) from public, anon, authenticated;

/* «Agregar a la lista» desde el buscador: lo escrito no estaba en ninguna fuente. */
create or replace function public.agregar_nombre_material(p_nombre text)
returns public.nombres_materiales
language plpgsql
security definer
set search_path = public
as $$
declare
  fila public.nombres_materiales;
begin
  if not coalesce(public.entra_a('abastecimiento'), false) then
    raise exception 'Tu cuenta no entra a Abastecimiento.' using errcode = '42501';
  end if;
  fila := public.registrar_nombre_material(public.empresa_actual(), p_nombre, 'agregado', auth.uid());
  if fila is null then
    raise exception 'Escribe un nombre de entre 2 y 150 letras.' using errcode = '22023';
  end if;
  return fila;
end;
$$;

revoke all on function public.agregar_nombre_material(text) from public, anon;
grant execute on function public.agregar_nombre_material(text) to authenticated;

/* Cada ítem que se guarda suma su nombre. Nunca impide guardar el ítem. */
create or replace function public.anotar_nombre_de_item()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  begin
    perform public.registrar_nombre_material(
      new.empresa_id, new.descripcion,
      case when tg_table_name = 'solped_items' then 'solicitud' else 'compra' end,
      auth.uid());
  exception when others then
    null;  -- el diccionario es una ayuda: un problema acá no puede frenar una compra
  end;
  return new;
end;
$$;

-- Al crear el ítem, y al editarlo solo si cambió el nombre (guardar sin
-- cambios no cuenta como una vez más).
drop trigger if exists anotar_nombre on public.items_compra;
drop trigger if exists anotar_nombre_al_crear on public.items_compra;
create trigger anotar_nombre_al_crear
  after insert on public.items_compra
  for each row
  when (new.descripcion is not null)
  execute function public.anotar_nombre_de_item();
drop trigger if exists anotar_nombre_al_cambiar on public.items_compra;
create trigger anotar_nombre_al_cambiar
  after update of descripcion on public.items_compra
  for each row
  when (new.descripcion is not null and old.descripcion is distinct from new.descripcion)
  execute function public.anotar_nombre_de_item();

drop trigger if exists anotar_nombre on public.solped_items;
drop trigger if exists anotar_nombre_al_crear on public.solped_items;
create trigger anotar_nombre_al_crear
  after insert on public.solped_items
  for each row
  when (new.descripcion is not null)
  execute function public.anotar_nombre_de_item();
drop trigger if exists anotar_nombre_al_cambiar on public.solped_items;
create trigger anotar_nombre_al_cambiar
  after update of descripcion on public.solped_items
  for each row
  when (new.descripcion is not null and old.descripcion is distinct from new.descripcion)
  execute function public.anotar_nombre_de_item();

/* Lo ya comprado y pedido hasta hoy. De cada nombre queda la forma más usada. */
insert into public.nombres_materiales (empresa_id, nombre, clave, origen, veces, creado_en, usado_en)
select empresa_id, nombre, clave, origen, veces, primero, ultimo
from (
  select
    empresa_id,
    public.clave_de_nombre(descripcion) as clave,
    (array_agg(btrim(regexp_replace(descripcion, '\s+', ' ', 'g')) order by creado_en desc))[1] as nombre,
    case when bool_or(fuente = 'compra') then 'compra' else 'solicitud' end as origen,
    count(*)::int as veces,
    min(creado_en) as primero,
    max(creado_en) as ultimo
  from (
    select empresa_id, descripcion, creado_en, 'compra' as fuente from public.items_compra
    union all
    select empresa_id, descripcion, creado_en, 'solicitud' from public.solped_items
  ) items
  where char_length(btrim(descripcion)) between 2 and 150
  group by empresa_id, public.clave_de_nombre(descripcion)
) agrupados
where clave <> ''
on conflict (empresa_id, clave) do nothing;
