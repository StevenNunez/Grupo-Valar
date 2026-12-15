-- ════════════════════════════════════════════════════════════════════════════
-- 0163 — La factura deja la OC recibida («según factura»), con confirmación
-- ════════════════════════════════════════════════════════════════════════════
--
-- Medido el 15-12-2026 en Valar: 49 OC facturadas sin ninguna recepción. De 113
-- recepciones, 103 se anotaron a posteriori (mediana: 92 días después) y solo 10
-- en el momento. Lo que se retira en tienda va directo a faena y nadie lo anota,
-- así que la factura quedaba retenida aunque lo comprado ya estuviera en uso.
--
-- Regla del usuario: el proveedor no factura lo que no entregó. «Por ahora, para
-- tener todo ordenado», la factura deja recibido lo que cobra y no había llegado:
--
--   · Una recepción `origen = 'factura'`, con la fecha y el N° de la factura.
--     No entra stock a Pagnol (no pasó por un pañol): la app le pide a Pagnol que
--     deje de esperarlo, igual que con «Ya lo recibí yo» (0130).
--   · Queda «por confirmar»: quien pidió (o quien recibe en ese contrato) dice
--     «Sí, llegó» (confirmada_por/confirmada_en) o «No me llegó».
--   · «No me llegó» deshace esa recepción, la factura vuelve a quedar retenida
--     y queda el reclamo (`reclamos_recepcion`) con aviso a quien hizo la OC para
--     pedir la nota de crédito. Mientras el reclamo siga abierto, esa factura no
--     vuelve a dar nada por recibido.
--   · Se avisa a quien pidió la compra (o a quien hizo la OC si no hay solicitud).
--
-- Lo hace la base (trigger sobre factura_items), así cubre todas las entradas:
-- «Agregar factura» en la orden, la factura sugerida del SII y los scripts.
--
-- Al final pone al día las facturas ya registradas, SIN avisos (serían decenas
-- de golpe): quedan por confirmar en «Por recibir».
--
-- Se puede volver a correr.

-- ─── 1. Las columnas ─────────────────────────────────────────────────────────

alter table public.recepciones drop constraint if exists recepciones_origen_check;
alter table public.recepciones
  add constraint recepciones_origen_check check (origen in ('valar', 'pagnol', 'factura'));

alter table public.recepciones add column if not exists compra_id text;
alter table public.recepciones add column if not exists confirmada_en timestamptz;
alter table public.recepciones add column if not exists confirmada_por uuid references auth.users (id) on delete set null;

comment on column public.recepciones.compra_id is
  'Con origen «factura»: la factura (fila de compras) que la dio por recibida (0163).';
comment on column public.recepciones.confirmada_en is
  'Con origen «factura»: cuándo alguien confirmó que de verdad llegó. Nulo = por confirmar (0163).';

create index if not exists recepciones_por_confirmar_idx
  on public.recepciones (empresa_id, orden_id)
  where origen = 'factura' and confirmada_en is null;

-- ─── 2. El reclamo: «No me llegó» ────────────────────────────────────────────

create table if not exists public.reclamos_recepcion (
  empresa_id text not null default public.empresa_actual() references public.empresas (id),
  id uuid not null default gen_random_uuid(),
  orden_id text not null,
  compra_id text not null,
  contrato_id text not null,
  motivo text not null check (char_length(btrim(motivo)) between 5 and 500),
  reclamado_por uuid references auth.users (id) on delete set null,
  reclamado_por_nombre text,
  creado_en timestamptz not null default now(),
  resuelto_en timestamptz,
  primary key (empresa_id, id),
  foreign key (empresa_id, orden_id) references public.ordenes_compra_proveedor (empresa_id, id) on delete cascade,
  foreign key (empresa_id, compra_id) references public.compras (empresa_id, id) on delete cascade
);

comment on table public.reclamos_recepcion is
  'Alguien dijo que no le llegó lo que una factura dio por recibido (0163). Abierto = la factura no vuelve a dar nada por recibido.';

alter table public.reclamos_recepcion enable row level security;
drop policy if exists "reclamos recepcion: lee" on public.reclamos_recepcion;
create policy "reclamos recepcion: lee" on public.reclamos_recepcion for select to authenticated
  using (public.ve_empresa(empresa_id) and (
    public.puede('ordenes.ver', contrato_id) or public.puede('pagos.ver', contrato_id) or public.puede('egresos.ver', contrato_id)
    or public.puede('recepcion.directa', contrato_id)));
-- Se escribe solo por las funciones de abajo.
grant select on public.reclamos_recepcion to authenticated;

-- ─── 3. Dar por recibido lo que cobra una factura ────────────────────────────

/* Quién se entera: quien pidió la compra (la solicitud de la OC o la de sus
   líneas); si no hay solicitud, quien hizo la OC. */
create or replace function public.personas_de_la_orden(p_empresa text, p_orden text)
returns uuid[]
language sql
stable
security definer
set search_path = public
as $$
  with solicitantes as (
    select s.solicitante_id as u
      from public.ordenes_compra_proveedor o
      join public.solped s on s.empresa_id = o.empresa_id and s.id = o.solped_id
     where o.empresa_id = p_empresa and o.id = p_orden and s.solicitante_id is not null
    union
    select s.solicitante_id
      from public.items_compra i
      join public.solped_items si on si.empresa_id = i.empresa_id and si.id = i.solped_item_id
      join public.solped s on s.empresa_id = si.empresa_id and s.id = si.solped_id
     where i.empresa_id = p_empresa and i.orden_id = p_orden and s.solicitante_id is not null
  )
  select coalesce(
    (select array_agg(distinct u) from solicitantes),
    (select array_remove(array[o.creado_por], null) from public.ordenes_compra_proveedor o
      where o.empresa_id = p_empresa and o.id = p_orden)
  );
$$;
revoke all on function public.personas_de_la_orden(text, text) from public, anon, authenticated;

create or replace function public.recibir_segun_factura(p_empresa text, p_compra text, p_avisar boolean default true)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  c record;
  o record;
  lineas jsonb;
  nueva uuid;
begin
  select * into c from public.compras where empresa_id = p_empresa and id = p_compra;
  if not found or c.orden_id is null then return null; end if;

  select * into o from public.ordenes_compra_proveedor where empresa_id = p_empresa and id = c.orden_id;
  if not found or o.estado in ('borrador', 'anulada') then return null; end if;

  -- Alguien ya dijo que esta factura cobra algo que no llegó: no se vuelve a dar por recibido.
  if exists (select 1 from public.reclamos_recepcion r
              where r.empresa_id = p_empresa and r.compra_id = p_compra and r.resuelto_en is null) then
    return null;
  end if;

  -- Lo que cobra esta factura y no ha llegado, sin pasar de lo que falta recibir.
  select jsonb_agg(jsonb_build_object('item_id', a.id, 'cantidad', least(a.sin_recibir, a.por_recibir)) order by a.id)
    into lineas
    from public.items_avance a
   where a.empresa_id = p_empresa
     and least(a.sin_recibir, a.por_recibir) > 0
     and exists (select 1 from public.factura_items fi
                  where fi.empresa_id = a.empresa_id and fi.compra_id = p_compra and fi.item_id = a.id);
  if lineas is null then return null; end if;

  insert into public.recepciones (empresa_id, orden_id, contrato_id, fecha, guia_despacho, recibido_por, observaciones, origen, compra_id)
  values (p_empresa, o.id, '', coalesce(c.fecha_factura, current_date), null, 'Según factura',
          format('Recibida según la factura %s: nadie había registrado la recepción. Falta que alguien confirme que llegó.', c.documento),
          'factura', p_compra)
  returning id into nueva;

  insert into public.recepcion_items (empresa_id, recepcion_id, item_id, contrato_id, cantidad)
  select p_empresa, nueva, x.item_id, '', x.cantidad
    from jsonb_to_recordset(lineas) as x(item_id text, cantidad numeric);

  if p_avisar then
    perform public.avisar_a(public.personas_de_la_orden(p_empresa, o.id), p_empresa, 'recepcion.por_confirmar',
      '¿Te llegó? · ' || o.numero || ' · ' || o.proveedor,
      format('La factura %s lo da por recibido. Confírmalo, o avisa si algo no llegó.', c.documento),
      '/abastecimiento/recibir/', nueva::text, false);
  end if;

  return nueva;
end $$;
revoke all on function public.recibir_segun_factura(text, text, boolean) from public, anon, authenticated;

comment on function public.recibir_segun_factura(text, text, boolean) is
  'Da por recibido lo que cobra una factura de OC y no había llegado (0163). Queda por confirmar.';

/* Después de cada factura (o corrección) de OC. A nivel de sentencia: una
   recepción por factura, no una por línea. */
create or replace function public.factura_da_por_recibido()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  f record;
begin
  for f in select distinct n.empresa_id, n.compra_id from nuevas n loop
    perform public.recibir_segun_factura(f.empresa_id, f.compra_id, true);
  end loop;
  return null;
end $$;

drop trigger if exists factura_items_da_por_recibido on public.factura_items;
create trigger factura_items_da_por_recibido
  after insert on public.factura_items
  referencing new table as nuevas
  for each statement execute function public.factura_da_por_recibido();

-- ─── 4. Confirmar o reclamar ────────────────────────────────────────────────

/* Puede confirmar o reclamar: quien recibe en el contrato (también fuera del
   ciclo) o quien pidió la compra. */
create or replace function public.puede_confirmar_recepcion(p_empresa text, p_orden text, p_contrato text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.puede('recepcion.registrar', p_contrato)
      or public.puede('recepcion.directa', p_contrato)
      or public.puede('gestion.editar', p_contrato)
      or auth.uid() = any (coalesce(public.personas_de_la_orden(p_empresa, p_orden), '{}'));
$$;
revoke all on function public.puede_confirmar_recepcion(text, text, text) from public, anon;
grant execute on function public.puede_confirmar_recepcion(text, text, text) to authenticated;

create or replace function public.confirmar_recepcion_segun_factura(p_recepcion uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
begin
  select * into r from public.recepciones
   where empresa_id = public.empresa_actual() and id = p_recepcion;
  if not found or r.origen <> 'factura' then
    raise exception 'No se encontró esa recepción según factura.';
  end if;
  if not public.puede_confirmar_recepcion(r.empresa_id, r.orden_id, r.contrato_id) then
    raise exception 'No tienes permiso para confirmar recepciones de este contrato.' using errcode = 'insufficient_privilege';
  end if;
  update public.recepciones
     set confirmada_en = now(), confirmada_por = auth.uid(),
         recibido_por = coalesce((select p.nombre from public.perfiles p where p.id = auth.uid() limit 1), recibido_por),
         observaciones = format('Recibida según la factura; confirmó que llegó %s.',
                                coalesce((select p.nombre from public.perfiles p where p.id = auth.uid() limit 1), 'alguien'))
   where empresa_id = r.empresa_id and id = r.id;
end $$;
revoke all on function public.confirmar_recepcion_segun_factura(uuid) from public, anon;
grant execute on function public.confirmar_recepcion_segun_factura(uuid) to authenticated;

create or replace function public.reclamar_recepcion_segun_factura(p_recepcion uuid, p_motivo text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  o record;
  c record;
  quien text;
begin
  select * into r from public.recepciones
   where empresa_id = public.empresa_actual() and id = p_recepcion;
  if not found or r.origen <> 'factura' then
    raise exception 'No se encontró esa recepción según factura.';
  end if;
  if not public.puede_confirmar_recepcion(r.empresa_id, r.orden_id, r.contrato_id) then
    raise exception 'No tienes permiso para esta orden.' using errcode = 'insufficient_privilege';
  end if;
  if char_length(btrim(coalesce(p_motivo, ''))) < 5 then
    raise exception 'Cuenta qué no llegó (al menos 5 caracteres).' using errcode = 'check_violation';
  end if;

  select * into o from public.ordenes_compra_proveedor where empresa_id = r.empresa_id and id = r.orden_id;
  select * into c from public.compras where empresa_id = r.empresa_id and id = r.compra_id;
  select p.nombre into quien from public.perfiles p where p.id = auth.uid() limit 1;

  insert into public.reclamos_recepcion (empresa_id, orden_id, compra_id, contrato_id, motivo, reclamado_por, reclamado_por_nombre)
  values (r.empresa_id, r.orden_id, r.compra_id, r.contrato_id, btrim(p_motivo), auth.uid(), quien);

  -- La recepción se deshace: la factura vuelve a quedar retenida por lo que no llegó.
  delete from public.recepciones where empresa_id = r.empresa_id and id = r.id;

  perform public.avisar_a(
    array_remove(array[o.creado_por], null), r.empresa_id, 'recepcion.reclamo',
    'No llegó lo facturado · ' || o.numero,
    format('%s dice que no llegó lo de la factura %s de %s: %s. La factura queda retenida: pide la nota de crédito o la entrega.',
           coalesce(quien, 'Alguien'), coalesce(c.documento, ''), o.proveedor, btrim(p_motivo)),
    '/abastecimiento/ordenes/', r.orden_id, true);

  return r.orden_id;
end $$;
revoke all on function public.reclamar_recepcion_segun_factura(uuid, text) from public, anon;
grant execute on function public.reclamar_recepcion_segun_factura(uuid, text) to authenticated;

/* Una nota de crédito o una entrega posterior resuelven el reclamo: se marca a
   mano cuando se registre la NC (o se cierra el saldo). Por ahora basta con que
   quien hizo la OC lo vea; queda la función para cerrarlo. */
create or replace function public.resolver_reclamo_recepcion(p_reclamo uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  x record;
begin
  select * into x from public.reclamos_recepcion where empresa_id = public.empresa_actual() and id = p_reclamo;
  if not found then raise exception 'No se encontró el reclamo.'; end if;
  if not (public.puede('gestion.editar', x.contrato_id) or public.puede('ordenes.emitir', x.contrato_id)
          or public.puede('recepcion.registrar', x.contrato_id)) then
    raise exception 'No tienes permiso para cerrar este reclamo.' using errcode = 'insufficient_privilege';
  end if;
  update public.reclamos_recepcion set resuelto_en = now() where empresa_id = x.empresa_id and id = x.id;
end $$;
revoke all on function public.resolver_reclamo_recepcion(uuid) from public, anon;
grant execute on function public.resolver_reclamo_recepcion(uuid) to authenticated;

-- ─── 5. Poner al día lo ya facturado (sin avisos) ───────────────────────────

do $$
declare
  f record;
  n int := 0;
begin
  for f in
    select distinct fi.empresa_id, fi.compra_id
      from public.factura_items fi
      join public.items_avance a on a.empresa_id = fi.empresa_id and a.id = fi.item_id
     where least(a.sin_recibir, a.por_recibir) > 0
  loop
    if public.recibir_segun_factura(f.empresa_id, f.compra_id, false) is not null then
      n := n + 1;
    end if;
  end loop;
  raise notice 'Facturas que dejaron su OC recibida: %', n;
end $$;

notify pgrst, 'reload schema';

-- Revisar después:
--   select empresa_id, count(*) from public.recepciones where origen = 'factura' group by 1;
