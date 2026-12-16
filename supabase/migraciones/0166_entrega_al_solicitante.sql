-- ============================================================================
-- 0166 — La entrega a quien pidió: «¿Te llegó lo que pediste?»
--
-- CÓMO SE APLICA: Supabase → SQL Editor del proyecto GRUPO VALAR → pegar
-- entero → Run. Idempotente. Va después de la 0165.
--
-- LO QUE PASABA (16-12-2026):
--
--   Una compra tiene DOS recepciones y la plataforma solo conocía la primera:
--
--     1. Llega a Valar: Edinson lo retira del proveedor, el proveedor lo deja
--        en faena o el pañol lo recibe en Pagnol.
--     2. Le llega a quien lo pidió: Edinson se lo entrega y esa persona dice
--        que lo recibió.
--
--   La solicitud se cerraba sola con el paso 1, sin que quien pidió dijera
--   nada. Y lo poco que se le preguntaba («¿Te llegó?» de lo que dio por
--   recibido una factura) lo mandaba a «Por recibir», una pantalla que no
--   puede abrir porque no ve órdenes de compra.
--
-- LO QUE CAMBIA:
--
--   1. Estado nuevo «por-entregar» («Por entregarte»): todo llegó a Valar y
--      falta que quien pidió confirme que se lo entregaron. La solicitud se
--      cierra recién con su confirmación (o a mano, con «Dar por terminada»).
--      Una solicitud sin solicitante con cuenta se cierra como antes.
--
--   2. `solped_entregas` + `solped_entrega_items`: lo que quien pidió confirma
--      que le llegó, ítem por ítem, y sus reclamos («No me llegó»). Se escriben
--      solo por funciones que revisan que sea el solicitante.
--
--   3. Lo que el mismo solicitante recibió (lo retiró él: «Ya lo recibí yo», o
--      confirmó lo que dio por recibido una factura) ya cuenta como entregado.
--
--   4. Avisos: «Llegó lo de tu solicitud» al llegar a Valar, recordatorio cada
--      3 días mientras falte confirmar, y el reclamo le llega a quien retira y a
--      quien hizo la OC. El «¿Te llegó?» de la factura (paso 1) ahora va a
--      quien retira y a quien hizo la OC, no al solicitante.
--
--   5. Lo recibido ANTES de esta migración se da por entregado (origen
--      «inicial»): no se le pregunta a nadie por compras viejas.
--
-- Pagnol no se toca: la entrega vive solo en Valar y vale igual para los
-- contratos con pañol en Pagnol y para los de Finning sin Pagnol.
-- ============================================================================

begin;

-- ─── 1. El estado nuevo ─────────────────────────────────────────────────────

do $$
declare
  c record;
begin
  for c in
    select conname from pg_constraint
     where conrelid = 'public.solped'::regclass and contype = 'c'
       and pg_get_constraintdef(oid) like '%en-compra%'
  loop
    execute format('alter table public.solped drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.solped add constraint solped_estado_check
  check (estado in ('borrador', 'en-aprobacion', 'aprobada', 'en-cotizacion',
                    'cotizada', 'en-compra', 'parcial', 'por-entregar', 'cerrada',
                    'rechazada', 'anulada'));

/* La SOLCOT tampoco pasa por la entrega (0132, con el estado nuevo). */
create or replace function public.reglas_de_solcot()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.tipo is distinct from old.tipo then
    raise exception 'Una solicitud no cambia de tipo. Para comprar lo cotizado, usa «Convertir en SOLPED».';
  end if;

  if new.tipo = 'solcot' then
    if new.estado in ('en-aprobacion', 'en-compra', 'parcial', 'por-entregar', 'rechazada', 'cerrada') then
      raise exception 'Una SOLCOT solo pide precios: no pasa por aprobación, compra ni recepción.';
    end if;
    if new.origen_solcot_id is not null then
      raise exception 'Solo una SOLPED puede venir de una SOLCOT.';
    end if;
    return new;
  end if;

  if new.estado = 'aprobada' and (tg_op = 'INSERT' or old.estado is distinct from 'aprobada') then
    if exists (select 1 from public.cotizaciones c
                where c.empresa_id = new.empresa_id and c.solped_id = new.id
                  and c.recibida_en is not null and c.estado <> 'descartada') then
      new.estado := 'cotizada';
    elsif exists (select 1 from public.cotizaciones c
                   where c.empresa_id = new.empresa_id and c.solped_id = new.id) then
      new.estado := 'en-cotizacion';
    end if;
  end if;

  return new;
end $$;

-- ─── 2. Lo que quien pidió confirma que le llegó ────────────────────────────

create table if not exists public.solped_entregas (
  empresa_id text not null default public.empresa_actual() references public.empresas (id),
  id uuid not null default gen_random_uuid(),
  solped_id text not null,
  /* entrega = «me llegó»; reclamo = «no me llegó». */
  tipo text not null check (tipo in ('entrega', 'reclamo')),
  fecha date not null default (now() at time zone 'America/Santiago')::date,
  observacion text,
  persona_id uuid references auth.users (id) on delete set null,
  persona_nombre text,
  /* solicitante = lo confirmó la persona; inicial = lo recibido antes de la 0166. */
  origen text not null default 'solicitante' check (origen in ('solicitante', 'inicial')),
  resuelto_en timestamptz,
  resuelto_por uuid references auth.users (id) on delete set null,
  resuelto_por_nombre text,
  resolucion text,
  creado_en timestamptz not null default now(),
  primary key (empresa_id, id),
  foreign key (empresa_id, solped_id) references public.solped (empresa_id, id) on delete cascade,
  constraint solped_entregas_reclamo_con_motivo
    check (tipo <> 'reclamo' or char_length(btrim(coalesce(observacion, ''))) >= 5)
);

comment on table public.solped_entregas is
  'Lo que quien pidió confirma que le entregaron («me llegó») o reclama que no le llegó (0166).';

create index if not exists solped_entregas_solped_idx on public.solped_entregas (empresa_id, solped_id);

create table if not exists public.solped_entrega_items (
  empresa_id text not null default public.empresa_actual() references public.empresas (id),
  id uuid not null default gen_random_uuid(),
  entrega_id uuid not null,
  solped_item_id text not null,
  cantidad numeric(12, 2) not null check (cantidad > 0),
  primary key (empresa_id, id),
  foreign key (empresa_id, entrega_id) references public.solped_entregas (empresa_id, id) on delete cascade,
  foreign key (empresa_id, solped_item_id) references public.solped_items (empresa_id, id) on delete cascade
);

create index if not exists solped_entrega_items_item_idx on public.solped_entrega_items (empresa_id, solped_item_id);
create index if not exists solped_entrega_items_entrega_idx on public.solped_entrega_items (empresa_id, entrega_id);

/* Se leen si se ve la solicitud; se escriben solo por las funciones de abajo. */
alter table public.solped_entregas enable row level security;
alter table public.solped_entrega_items enable row level security;
revoke all on public.solped_entregas from anon, authenticated;
revoke all on public.solped_entrega_items from anon, authenticated;
grant select on public.solped_entregas to authenticated;
grant select on public.solped_entrega_items to authenticated;

drop policy if exists "entregas: lee" on public.solped_entregas;
create policy "entregas: lee" on public.solped_entregas for select to authenticated
  using (exists (select 1 from public.solped s
                  where s.empresa_id = solped_entregas.empresa_id and s.id = solped_entregas.solped_id));

drop policy if exists "entrega items: lee" on public.solped_entrega_items;
create policy "entrega items: lee" on public.solped_entrega_items for select to authenticated
  using (exists (select 1 from public.solped_entregas e
                  where e.empresa_id = solped_entrega_items.empresa_id and e.id = solped_entrega_items.entrega_id));

-- ─── 3. Cuánto falta entregarle, ítem por ítem ──────────────────────────────
-- recibido      = lo que llegó a Valar por las OC vigentes de ese ítem.
-- recibido_por_ti = lo que el mismo solicitante recibió o confirmó (paso 1 y 2 juntos).
-- entregado     = lo que confirmó en «¿Te llegó lo que pediste?».

create or replace function public.entrega_por_item(p_empresa text, p_solped text)
returns table (
  solped_item_id text, linea integer, descripcion text, unidad text,
  pedido numeric, comprado numeric, recibido numeric,
  recibido_por_ti numeric, entregado numeric, por_entregar numeric
)
language sql
stable
security definer
set search_path = public
as $$
  with s as (
    select so.solicitante_id
      from public.solped so
     where so.empresa_id = p_empresa and so.id = p_solped
  ),
  compra as (
    select ic.solped_item_id,
           coalesce(sum(ic.cantidad), 0) as comprado,
           coalesce(sum(ic.cantidad_recibida), 0) as recibido
      from public.items_compra ic
      join public.ordenes_compra_proveedor o on o.empresa_id = ic.empresa_id and o.id = ic.orden_id
      join public.solped_items i on i.empresa_id = ic.empresa_id and i.id = ic.solped_item_id
     where ic.empresa_id = p_empresa and i.solped_id = p_solped and o.estado <> 'anulada'
     group by ic.solped_item_id
  ),
  propio as (
    select ic.solped_item_id, coalesce(sum(ri.cantidad), 0) as cantidad
      from public.recepcion_items ri
      join public.recepciones r on r.empresa_id = ri.empresa_id and r.id = ri.recepcion_id
      join public.items_compra ic on ic.empresa_id = ri.empresa_id and ic.id = ri.item_id
      join public.solped_items i on i.empresa_id = ic.empresa_id and i.id = ic.solped_item_id
      cross join s
     where ri.empresa_id = p_empresa and i.solped_id = p_solped
       and s.solicitante_id is not null
       and (r.creado_por = s.solicitante_id or r.confirmada_por = s.solicitante_id)
     group by ic.solped_item_id
  ),
  dado as (
    select ei.solped_item_id, coalesce(sum(ei.cantidad), 0) as cantidad
      from public.solped_entrega_items ei
      join public.solped_entregas e on e.empresa_id = ei.empresa_id and e.id = ei.entrega_id
     where e.empresa_id = p_empresa and e.solped_id = p_solped and e.tipo = 'entrega'
     group by ei.solped_item_id
  )
  select i.id::text, i.linea::integer, i.descripcion::text, i.unidad::text,
         i.cantidad::numeric,
         coalesce(c.comprado, 0)::numeric,
         coalesce(c.recibido, 0)::numeric,
         least(coalesce(p.cantidad, 0), coalesce(c.recibido, 0))::numeric,
         coalesce(d.cantidad, 0)::numeric,
         greatest(coalesce(c.recibido, 0) - least(coalesce(p.cantidad, 0), coalesce(c.recibido, 0)) - coalesce(d.cantidad, 0), 0)::numeric
    from public.solped_items i
    left join compra c on c.solped_item_id = i.id
    left join propio p on p.solped_item_id = i.id
    left join dado d on d.solped_item_id = i.id
   where i.empresa_id = p_empresa and i.solped_id = p_solped
   order by i.linea;
$$;

revoke all on function public.entrega_por_item(text, text) from public, anon, authenticated;

/* Las OC de una solicitud: por su cabecera o por sus líneas. */
create or replace function public.ordenes_de_solped(p_empresa text, p_solped text)
returns setof text
language sql
stable
security definer
set search_path = public
as $$
  select o.id from public.ordenes_compra_proveedor o
   where o.empresa_id = p_empresa and o.solped_id = p_solped and o.estado not in ('borrador', 'anulada')
  union
  select o.id
    from public.items_compra ic
    join public.solped_items i on i.empresa_id = ic.empresa_id and i.id = ic.solped_item_id
    join public.ordenes_compra_proveedor o on o.empresa_id = ic.empresa_id and o.id = ic.orden_id
   where ic.empresa_id = p_empresa and i.solped_id = p_solped and o.estado not in ('borrador', 'anulada');
$$;

revoke all on function public.ordenes_de_solped(text, text) from public, anon, authenticated;

-- ─── 4. Quién recibe en Valar (paso 1) y quién pidió ────────────────────────

/* Quien pidió lo que va en la orden. */
create or replace function public.solicitantes_de_la_orden(p_empresa text, p_orden text)
returns uuid[]
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(array_agg(distinct u) filter (where u is not null), '{}')
    from (
      select s.solicitante_id as u
        from public.ordenes_compra_proveedor o
        join public.solped s on s.empresa_id = o.empresa_id and s.id = o.solped_id
       where o.empresa_id = p_empresa and o.id = p_orden
      union
      select s.solicitante_id
        from public.items_compra i
        join public.solped_items si on si.empresa_id = i.empresa_id and si.id = i.solped_item_id
        join public.solped s on s.empresa_id = si.empresa_id and s.id = si.solped_id
       where i.empresa_id = p_empresa and i.orden_id = p_orden
    ) t;
$$;
revoke all on function public.solicitantes_de_la_orden(text, text) from public, anon, authenticated;

/* Quien recibe la orden en Valar: quien retira (si su nombre calza con una sola
   persona) y quien hizo la OC. Si no hay ninguno, quien pidió, como antes.
   Es a quien le llega el «¿Te llegó?» de la factura (0163) desde la 0166. */
create or replace function public.personas_de_la_orden(p_empresa text, p_orden text)
returns uuid[]
language sql
stable
security definer
set search_path = public
as $$
  with retira as (
    select p.id
      from public.ordenes_compra_proveedor o
      join public.perfiles p on p.empresa_id = o.empresa_id
     where o.empresa_id = p_empresa and o.id = p_orden
       and char_length(btrim(coalesce(o.retira, ''))) >= 3
       and (lower(btrim(p.nombre)) = lower(btrim(o.retira))
            or lower(btrim(p.nombre)) like lower(btrim(o.retira)) || ' %'
            or lower(btrim(o.retira)) like lower(btrim(p.nombre)) || ' %')
  ),
  reciben as (
    select r.id as u from retira r where (select count(*) from retira) = 1
    union
    select o.creado_por from public.ordenes_compra_proveedor o
     where o.empresa_id = p_empresa and o.id = p_orden and o.creado_por is not null
  )
  select case
    when exists (select 1 from reciben where u is not null)
      then array(select distinct u from reciben where u is not null)
    else public.solicitantes_de_la_orden(p_empresa, p_orden)
  end;
$$;
revoke all on function public.personas_de_la_orden(text, text) from public, anon, authenticated;

/* Quien pidió puede seguir confirmando lo de la factura, aunque ya no se le pregunte. */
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
      or auth.uid() = any (coalesce(public.personas_de_la_orden(p_empresa, p_orden), '{}'))
      or auth.uid() = any (public.solicitantes_de_la_orden(p_empresa, p_orden));
$$;
revoke all on function public.puede_confirmar_recepcion(text, text, text) from public, anon;
grant execute on function public.puede_confirmar_recepcion(text, text, text) to authenticated;

/* Los «¿Te llegó?» de factura que quedaron en la campana de un solicitante y que
   ya no le tocan: llevaban a una pantalla que no podía abrir. */
update public.notificaciones n
   set leida_en = now()
  from public.recepciones r
 where n.tipo = 'recepcion.por_confirmar' and n.leida_en is null
   and r.empresa_id = n.empresa_id and r.id::text = n.referencia
   and not (n.usuario_id = any (coalesce(public.personas_de_la_orden(r.empresa_id, r.orden_id), '{}')));

-- ─── 5. El estado de la solicitud, con la entrega ───────────────────────────

create or replace function public.recalcular_estado_solped(p_empresa text, p_solped text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  s record;
  ordenes integer;
  sin_terminar integer;
  con_llegadas integer;
  items_sin_comprar integer;
  falta_entregar boolean;
  nuevo text;
  llegada record;
begin
  if p_solped is null then return; end if;

  select so.id, so.numero, so.estado, so.motivo_cierre, so.solicitante_id, so.empresa_id, so.tipo
    into s
    from public.solped so
   where so.empresa_id = p_empresa and so.id = p_solped;

  /* Solo desde que hay compra. Antes manda el flujo de aprobación y cotización;
     y una solicitud cerrada a mano (con motivo) ya la terminó una persona. */
  if s.id is null
     or s.tipo = 'solcot'
     or s.estado not in ('en-compra', 'parcial', 'por-entregar', 'cerrada')
     or (s.estado = 'cerrada' and s.motivo_cierre is not null) then
    return;
  end if;

  select count(*),
         count(*) filter (where o.estado not in ('recibida', 'cerrada')),
         count(*) filter (where o.estado in ('parcial', 'recibida', 'cerrada'))
    into ordenes, sin_terminar, con_llegadas
    from public.ordenes_compra_proveedor o
   where o.empresa_id = p_empresa and o.solped_id = p_solped and o.estado <> 'anulada';

  /* Lo pedido que todavía no está en ninguna orden vigente. */
  select count(*) into items_sin_comprar
    from public.solped_items i
   where i.empresa_id = p_empresa and i.solped_id = p_solped
     and i.cantidad > coalesce((
       select sum(ic.cantidad)
         from public.items_compra ic
         join public.ordenes_compra_proveedor o
           on o.empresa_id = ic.empresa_id and o.id = ic.orden_id
        where ic.empresa_id = i.empresa_id and ic.solped_item_id = i.id
          and o.estado <> 'anulada'), 0);

  /* Lo que llegó a Valar y quien pidió todavía no confirma (0166). */
  falta_entregar := s.solicitante_id is not null and exists (
    select 1 from public.entrega_por_item(p_empresa, p_solped) e where e.por_entregar > 0);

  nuevo := case
    when ordenes > 0 and sin_terminar = 0 and items_sin_comprar = 0 then
      case when falta_entregar then 'por-entregar' else 'cerrada' end
    when con_llegadas > 0 then 'parcial'
    else 'en-compra'
  end;

  if nuevo = s.estado then return; end if;

  update public.solped set estado = nuevo where empresa_id = p_empresa and id = p_solped;

  if s.solicitante_id is null then return; end if;

  if nuevo = 'cerrada' and s.estado <> 'por-entregar' then
    perform public.avisar_a(array[s.solicitante_id], s.empresa_id, 'solped.recibida',
      'Llegó todo lo de tu solicitud · ' || s.numero,
      'Todas sus órdenes de compra están recibidas. La solicitud quedó cerrada.',
      '/abastecimiento/solped/', s.id, false);
  elsif nuevo in ('parcial', 'por-entregar') and falta_entregar then
    /* Quién lo recibió en Valar y cuándo: la última llegada. */
    select r.fecha, r.recibido_por, r.origen
      into llegada
      from public.recepciones r
     where r.empresa_id = p_empresa
       and r.orden_id in (select public.ordenes_de_solped(p_empresa, p_solped))
     order by r.fecha desc, r.creado_en desc
     limit 1;

    perform public.avisar_a(array[s.solicitante_id], s.empresa_id, 'solped.por_entregar',
      case when nuevo = 'por-entregar' then 'Llegó lo de tu solicitud · ' else 'Llegó una parte de tu solicitud · ' end || s.numero,
      coalesce(
        case when llegada.origen = 'pagnol' then 'Lo recibió el pañol'
             when nullif(btrim(coalesce(llegada.recibido_por, '')), '') is not null then 'Lo recibió ' || btrim(llegada.recibido_por)
        end || ' el ' || to_char(llegada.fecha, 'DD-MM') || '. ',
        '')
        || 'Cuando te lo entreguen, confírmalo en la solicitud.',
      '/abastecimiento/solped/', s.id, false);
  end if;
end $$;

revoke all on function public.recalcular_estado_solped(text, text) from public, anon, authenticated;

comment on function public.recalcular_estado_solped(text, text) is
  'Deja la solicitud en «en compra», «recepción parcial», «por entregarte» o «cerrada» según sus órdenes y lo que confirmó quien pidió (0123, 0166). No toca una cerrada a mano.';

-- ─── 6. Lo que ve la solicitud: qué llegó y qué falta entregarte ────────────

create or replace function public.entrega_de_solped(p_solped text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  s record;
  yo uuid := auth.uid();
  resultado jsonb;
begin
  select so.* into s from public.solped so
   where so.empresa_id = public.empresa_actual() and so.id = p_solped;
  if s.id is null then
    raise exception 'No se encontró la solicitud.';
  end if;
  if not (yo = s.solicitante_id
          or public.puede('solped.ver', s.contrato_id)
          or public.puede('ordenes.ver', s.contrato_id)) then
    raise exception 'No tienes permiso para ver esta solicitud.' using errcode = 'insufficient_privilege';
  end if;

  select jsonb_build_object(
    'es_solicitante', yo is not null and yo = s.solicitante_id,
    'tiene_solicitante', s.solicitante_id is not null,
    'puede_resolver', public.puede('ordenes.emitir', s.contrato_id)
                      or public.puede('cotizacion.gestionar', s.contrato_id)
                      or public.puede('recepcion.registrar', s.contrato_id)
                      or public.puede('gestion.editar', s.contrato_id),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', e.solped_item_id, 'linea', e.linea, 'descripcion', e.descripcion, 'unidad', e.unidad,
               'pedido', e.pedido, 'comprado', e.comprado, 'recibido', e.recibido,
               'recibido_por_ti', e.recibido_por_ti, 'entregado', e.entregado, 'por_entregar', e.por_entregar)
             order by e.linea)
        from public.entrega_por_item(s.empresa_id, s.id) e), '[]'::jsonb),
    'llegadas', coalesce((
      select jsonb_agg(jsonb_build_object(
               'orden_id', o.id, 'numero', o.numero, 'proveedor', o.proveedor,
               'fecha', r.fecha, 'recibido_por', r.recibido_por, 'origen', r.origen,
               'fuera_de_ciclo', r.fuera_de_ciclo, 'por_confirmar', r.origen = 'factura' and r.confirmada_en is null,
               'lineas', (
                 select coalesce(jsonb_agg(jsonb_build_object('descripcion', si.descripcion, 'unidad', si.unidad, 'cantidad', ri.cantidad)
                                           order by si.linea), '[]'::jsonb)
                   from public.recepcion_items ri
                   join public.items_compra ic on ic.empresa_id = ri.empresa_id and ic.id = ri.item_id
                   join public.solped_items si on si.empresa_id = ic.empresa_id and si.id = ic.solped_item_id
                  where ri.empresa_id = r.empresa_id and ri.recepcion_id = r.id and si.solped_id = s.id))
             order by r.fecha desc, r.creado_en desc)
        from public.recepciones r
        join public.ordenes_compra_proveedor o on o.empresa_id = r.empresa_id and o.id = r.orden_id
       where r.empresa_id = s.empresa_id
         and r.orden_id in (select public.ordenes_de_solped(s.empresa_id, s.id))), '[]'::jsonb),
    'ordenes', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', o.id, 'numero', o.numero, 'proveedor', o.proveedor, 'estado', o.estado,
               'fecha_emision', o.fecha_emision, 'fecha_requerida', o.fecha_requerida, 'retira', o.retira)
             order by o.numero)
        from public.ordenes_compra_proveedor o
       where o.empresa_id = s.empresa_id
         and o.id in (select public.ordenes_de_solped(s.empresa_id, s.id))), '[]'::jsonb),
    'entregas', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', e.id, 'tipo', e.tipo, 'fecha', e.fecha, 'persona', e.persona_nombre,
               'observacion', e.observacion, 'origen', e.origen,
               'resuelto_en', e.resuelto_en, 'resuelto_por', e.resuelto_por_nombre, 'resolucion', e.resolucion,
               'lineas', (
                 select coalesce(jsonb_agg(jsonb_build_object('descripcion', si.descripcion, 'unidad', si.unidad, 'cantidad', ei.cantidad)
                                           order by si.linea), '[]'::jsonb)
                   from public.solped_entrega_items ei
                   join public.solped_items si on si.empresa_id = ei.empresa_id and si.id = ei.solped_item_id
                  where ei.empresa_id = e.empresa_id and ei.entrega_id = e.id))
             order by e.creado_en desc)
        from public.solped_entregas e
       where e.empresa_id = s.empresa_id and e.solped_id = s.id), '[]'::jsonb)
  ) into resultado;

  return resultado;
end $$;

revoke all on function public.entrega_de_solped(text) from public, anon;
grant execute on function public.entrega_de_solped(text) to authenticated;

-- ─── 7. «Me llegó» ──────────────────────────────────────────────────────────
-- p_lineas: [{"item": "<solped_item_id>", "cantidad": 3}, …]. Nulo o vacío =
-- todo lo que está por entregar.

create or replace function public.confirmar_entrega_solped(p_solped text, p_lineas jsonb, p_observacion text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  s record;
  yo uuid := auth.uid();
  nombre text;
  entrega uuid;
  l record;
  pendiente numeric;
  total numeric := 0;
begin
  select so.* into s from public.solped so
   where so.empresa_id = public.empresa_actual() and so.id = p_solped
   for update;
  if s.id is null then
    raise exception 'No se encontró la solicitud.';
  end if;
  if yo is null or yo is distinct from s.solicitante_id then
    raise exception 'Solo quien pidió la solicitud puede confirmar que le llegó.' using errcode = 'insufficient_privilege';
  end if;

  select p.nombre into nombre from public.perfiles p where p.id = yo limit 1;

  insert into public.solped_entregas (empresa_id, solped_id, tipo, observacion, persona_id, persona_nombre)
  values (s.empresa_id, s.id, 'entrega', nullif(btrim(coalesce(p_observacion, '')), ''), yo, nombre)
  returning id into entrega;

  if p_lineas is null or jsonb_typeof(p_lineas) <> 'array' or jsonb_array_length(p_lineas) = 0 then
    insert into public.solped_entrega_items (empresa_id, entrega_id, solped_item_id, cantidad)
    select s.empresa_id, entrega, e.solped_item_id, e.por_entregar
      from public.entrega_por_item(s.empresa_id, s.id) e
     where e.por_entregar > 0;
    get diagnostics total = row_count;
  else
    for l in
      select x->>'item' as item, (x->>'cantidad')::numeric as cantidad
        from jsonb_array_elements(p_lineas) x
    loop
      if l.cantidad is null or l.cantidad <= 0 then continue; end if;
      pendiente := null;
      select e.por_entregar into pendiente
        from public.entrega_por_item(s.empresa_id, s.id) e
       where e.solped_item_id = l.item;
      if pendiente is null then
        raise exception 'Ese ítem no es de esta solicitud.';
      end if;
      if l.cantidad > pendiente then
        raise exception 'De un ítem confirmas % y solo hay % por entregarte.', l.cantidad, pendiente
          using errcode = 'check_violation';
      end if;
      insert into public.solped_entrega_items (empresa_id, entrega_id, solped_item_id, cantidad)
      values (s.empresa_id, entrega, l.item, l.cantidad);
      total := total + 1;
    end loop;
  end if;

  if total = 0 then
    raise exception 'No hay nada por entregarte en esta solicitud.' using errcode = 'check_violation';
  end if;

  /* Con todo entregado: los reclamos abiertos quedan resueltos y los avisos leídos. */
  if not exists (select 1 from public.entrega_por_item(s.empresa_id, s.id) e where e.por_entregar > 0) then
    update public.solped_entregas
       set resuelto_en = now(), resuelto_por = yo, resuelto_por_nombre = nombre,
           resolucion = 'Le llegó: lo confirmó al recibirlo.'
     where empresa_id = s.empresa_id and solped_id = s.id and tipo = 'reclamo' and resuelto_en is null;

    update public.notificaciones set leida_en = now()
     where empresa_id = s.empresa_id and usuario_id = yo and referencia = s.id and leida_en is null
       and tipo in ('solped.por_entregar', 'solped.entrega_recordatorio');
  end if;

  perform public.recalcular_estado_solped(s.empresa_id, s.id);
end $$;

revoke all on function public.confirmar_entrega_solped(text, jsonb, text) from public, anon;
grant execute on function public.confirmar_entrega_solped(text, jsonb, text) to authenticated;

-- ─── 8. «No me llegó» y su resolución ───────────────────────────────────────

create or replace function public.reclamar_entrega_solped(p_solped text, p_motivo text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  s record;
  yo uuid := auth.uid();
  nombre text;
  quienes uuid[];
begin
  select so.* into s from public.solped so
   where so.empresa_id = public.empresa_actual() and so.id = p_solped;
  if s.id is null then
    raise exception 'No se encontró la solicitud.';
  end if;
  if yo is null or yo is distinct from s.solicitante_id then
    raise exception 'Solo quien pidió la solicitud puede avisar que no le llegó.' using errcode = 'insufficient_privilege';
  end if;
  if char_length(btrim(coalesce(p_motivo, ''))) < 5 then
    raise exception 'Cuenta qué no te llegó (al menos 5 caracteres).' using errcode = 'check_violation';
  end if;

  select p.nombre into nombre from public.perfiles p where p.id = yo limit 1;

  insert into public.solped_entregas (empresa_id, solped_id, tipo, observacion, persona_id, persona_nombre)
  values (s.empresa_id, s.id, 'reclamo', btrim(p_motivo), yo, nombre);

  /* A quien retira y a quien hizo cada OC de la solicitud. */
  select array_agg(distinct u) into quienes
    from (select unnest(public.personas_de_la_orden(s.empresa_id, o)) as u
            from public.ordenes_de_solped(s.empresa_id, s.id) as o) t
   where u is not null and u <> yo;

  perform public.avisar_a(quienes, s.empresa_id, 'solped.entrega_reclamo',
    'No le llegó lo pedido · ' || s.numero,
    coalesce(nombre, 'Quien pidió') || ': ' || btrim(p_motivo),
    '/abastecimiento/solped/', s.id, true);
end $$;

revoke all on function public.reclamar_entrega_solped(text, text) from public, anon;
grant execute on function public.reclamar_entrega_solped(text, text) to authenticated;

create or replace function public.resolver_reclamo_entrega(p_reclamo uuid, p_resolucion text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  e record;
  s record;
  yo uuid := auth.uid();
  nombre text;
begin
  select * into e from public.solped_entregas
   where empresa_id = public.empresa_actual() and id = p_reclamo and tipo = 'reclamo';
  if not found then raise exception 'No se encontró el reclamo.'; end if;
  if e.resuelto_en is not null then raise exception 'Ese reclamo ya está resuelto.'; end if;

  select * into s from public.solped where empresa_id = e.empresa_id and id = e.solped_id;
  if not (public.puede('ordenes.emitir', s.contrato_id)
          or public.puede('cotizacion.gestionar', s.contrato_id)
          or public.puede('recepcion.registrar', s.contrato_id)
          or public.puede('gestion.editar', s.contrato_id)) then
    raise exception 'No tienes permiso para cerrar este reclamo.' using errcode = 'insufficient_privilege';
  end if;
  if char_length(btrim(coalesce(p_resolucion, ''))) < 5 then
    raise exception 'Cuenta cómo se resolvió (al menos 5 caracteres).' using errcode = 'check_violation';
  end if;

  select p.nombre into nombre from public.perfiles p where p.id = yo limit 1;

  update public.solped_entregas
     set resuelto_en = now(), resuelto_por = yo, resuelto_por_nombre = nombre, resolucion = btrim(p_resolucion)
   where empresa_id = e.empresa_id and id = e.id;

  update public.notificaciones set leida_en = now()
   where empresa_id = e.empresa_id and referencia = e.solped_id and tipo = 'solped.entrega_reclamo' and leida_en is null;

  if e.persona_id is not null then
    perform public.avisar_a(array[e.persona_id], e.empresa_id, 'solped.entrega_resuelta',
      'Tu reclamo tiene respuesta · ' || s.numero,
      coalesce(nombre, 'Abastecimiento') || ': ' || btrim(p_resolucion),
      '/abastecimiento/solped/', s.id, false);
  end if;
end $$;

revoke all on function public.resolver_reclamo_entrega(uuid, text) from public, anon;
grant execute on function public.resolver_reclamo_entrega(uuid, text) to authenticated;

-- ─── 9. El recordatorio: también a quien pidió y no ha confirmado ───────────
-- Misma función de la 0132, más un segundo recorrido: cada 3 días mientras
-- tenga algo por confirmar y ningún reclamo abierto.

create or replace function public.recordar_solpeds()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  ahora timestamp := now() at time zone 'America/Santiago';
  s record;
  quienes uuid[];
  cuantas integer := 0;
  clave text;
  titulo text;
  tipo_aviso text;
  url text;
  espera interval;
  urgente boolean;
begin
  -- Solo de 8:00 a 20:00 de Chile.
  if extract(hour from ahora) < 8 or extract(hour from ahora) >= 20 then
    return 0;
  end if;

  for s in
    select so.id, so.numero, so.empresa_id, so.contrato_id, so.estado, so.prioridad, so.tipo,
           so.fecha_requerida, so.solicitante_nombre, c.nombre as contrato
      from public.solped so
      left join public.contratos c on c.id = so.contrato_id
     where so.estado in ('en-aprobacion', 'aprobada')
  loop
    urgente := s.prioridad = 'urgente'
               or (s.fecha_requerida is not null and s.fecha_requerida <= ahora::date);
    espera := case when urgente then interval '2 hours' else interval '4 hours' end;

    if s.tipo = 'solcot' then
      clave := 'cotizacion.gestionar';
      titulo := 'SOLCOT SIN COTIZAR · ' || s.numero;
      tipo_aviso := 'solcot.recordatorio';
      url := '/abastecimiento/solcot/?solped=' || s.id;
    elsif s.estado = 'en-aprobacion' then
      clave := 'solped.aprobar';
      titulo := 'SIGUE POR APROBAR · ' || s.numero;
      tipo_aviso := 'solped.recordatorio';
      url := '/abastecimiento/solped/';
    else
      clave := 'cotizacion.gestionar';
      titulo := 'SIGUE SIN COTIZAR · ' || s.numero;
      tipo_aviso := 'solped.recordatorio';
      url := '/abastecimiento/solped/';
    end if;

    /* A quien le toca y no ha recibido NINGÚN aviso de esta solicitud en el
       tiempo de espera (ni el primero ni un recordatorio). */
    select array_agg(p) into quienes
      from public.personas_con_permiso(clave, s.empresa_id, s.contrato_id) as p
     where not exists (
       select 1 from public.notificaciones n
        where n.usuario_id = p and n.referencia = s.id
          and n.tipo in ('solped.por_aprobar', 'solped.aprobada', 'solped.recordatorio',
                         'solcot.por_cotizar', 'solcot.recordatorio')
          and n.creado_en > now() - espera);

    if quienes is not null then
      perform public.avisar_a(
        quienes, s.empresa_id, tipo_aviso, titulo,
        coalesce(s.solicitante_nombre, 'Alguien') || ' · ' || coalesce(s.contrato, 'sin contrato')
          || public.texto_de_vencimiento(s.fecha_requerida),
        url, s.id, urgente);
      cuantas := cuantas + cardinality(quienes);
    end if;
  end loop;

  /* 0166: ¿te llegó lo que pediste? */
  for s in
    select so.id, so.numero, so.empresa_id, so.solicitante_id
      from public.solped so
     where so.tipo = 'solped'
       and so.estado in ('parcial', 'por-entregar')
       and so.solicitante_id is not null
       and not exists (select 1 from public.solped_entregas e
                        where e.empresa_id = so.empresa_id and e.solped_id = so.id
                          and e.tipo = 'reclamo' and e.resuelto_en is null)
       and not exists (select 1 from public.notificaciones n
                        where n.usuario_id = so.solicitante_id and n.referencia = so.id
                          and n.tipo in ('solped.por_entregar', 'solped.entrega_recordatorio')
                          and n.creado_en > now() - interval '3 days')
  loop
    if exists (select 1 from public.entrega_por_item(s.empresa_id, s.id) e where e.por_entregar > 0) then
      perform public.avisar_a(array[s.solicitante_id], s.empresa_id, 'solped.entrega_recordatorio',
        '¿TE LLEGÓ? · ' || s.numero,
        'Confirma en la solicitud lo que te entregaron, o avisa si algo no llegó.',
        '/abastecimiento/solped/', s.id, false);
      cuantas := cuantas + 1;
    end if;
  end loop;

  return cuantas;
end $$;

revoke all on function public.recordar_solpeds() from public, anon, authenticated;

-- ─── 10. La lista sabe quién pidió (para decirle «Por recibir tú») ──────────
-- Misma vista de la 0132; `create or replace` con la columna nueva AL FINAL.

create or replace view public.solped_resumen
with (security_invoker = true) as
  select
    s.id, s.numero, s.contrato_id, c.nombre as contrato, s.solicitante_nombre, s.solicitante_cargo,
    s.area, s.fecha_emision, s.fecha_requerida, s.tipo_gasto, s.prioridad, s.estado,
    count(i.id)::integer as items,
    coalesce(sum(i.cantidad), 0::numeric) as cantidad_pedida,
    coalesce(sum(ic.cantidad), 0::numeric) as cantidad_comprada,
    coalesce(sum(ic.cantidad_recibida), 0::numeric) as cantidad_recibida,
    coalesce(sum(ic.neto), 0::numeric)::bigint as comprado_neto,
    current_date - s.fecha_emision as dias_abierta,
    s.anexo_id,
    s.tipo,
    s.origen_solcot_id,
    (select o.numero from public.solped o
      where o.empresa_id = s.empresa_id and o.id = s.origen_solcot_id) as origen_solcot_numero,
    (select g.id from public.solped g
      where g.empresa_id = s.empresa_id and g.origen_solcot_id = s.id) as solped_generada_id,
    (select g.numero from public.solped g
      where g.empresa_id = s.empresa_id and g.origen_solcot_id = s.id) as solped_generada_numero,
    (select count(*) from public.cotizaciones q
      where q.empresa_id = s.empresa_id and q.solped_id = s.id
        and q.recibida_en is not null and q.estado <> 'descartada')::integer as cotizaciones_recibidas,
    s.motivo_cierre,
    -- Nueva (0166)
    s.solicitante_id
  from public.solped s
  join public.contratos c on c.id = s.contrato_id
  left join public.solped_items i on i.solped_id = s.id
  left join public.items_compra ic on ic.solped_item_id = i.id
  group by s.empresa_id, s.id, c.nombre;

-- ─── 11. Lo recibido antes de hoy se da por entregado ───────────────────────
-- Sin esto, al activar la regla se le preguntaría a cada solicitante por compras
-- de hace meses, y las cerradas volverían a «por entregarte» al moverse una OC.

do $$
declare
  s record;
  entrega uuid;
begin
  for s in
    select so.empresa_id, so.id
      from public.solped so
     where so.tipo = 'solped'
       and so.solicitante_id is not null
       and so.estado in ('en-compra', 'parcial', 'cerrada')
       and not exists (select 1 from public.solped_entregas e
                        where e.empresa_id = so.empresa_id and e.solped_id = so.id and e.origen = 'inicial')
  loop
    if exists (select 1 from public.entrega_por_item(s.empresa_id, s.id) e where e.por_entregar > 0) then
      insert into public.solped_entregas (empresa_id, solped_id, tipo, observacion, persona_nombre, origen)
      values (s.empresa_id, s.id, 'entrega',
              'Recibido antes de que existiera la confirmación de entrega (16-12-2026): se da por entregado.',
              'Plataforma', 'inicial')
      returning id into entrega;

      insert into public.solped_entrega_items (empresa_id, entrega_id, solped_item_id, cantidad)
      select s.empresa_id, entrega, e.solped_item_id, e.por_entregar
        from public.entrega_por_item(s.empresa_id, s.id) e
       where e.por_entregar > 0;
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';

commit;
