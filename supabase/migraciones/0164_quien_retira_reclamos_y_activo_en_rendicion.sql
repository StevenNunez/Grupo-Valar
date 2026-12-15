-- ════════════════════════════════════════════════════════════════════════════
-- 0164 — Recepción por confirmar: quien retira, avisos leídos y reclamos
--        resueltos. Rendición: cada documento puede ser activo.
-- ════════════════════════════════════════════════════════════════════════════
--
-- Pedido del usuario (15-12-2026), después de probar la 0163:
--
--   1. «¿Te llegó?» también a quien RETIRA (Edinson, cargo «Encargado de
--      Logística»): la OC trae su nombre en «Retira» (texto). Si calza con una
--      sola persona de la empresa, se le avisa y puede confirmar o reclamar.
--   2. Al responder «Sí, llegó» o «No me llegó», el aviso queda leído para todos
--      (la pregunta ya tiene respuesta).
--   3. Resolver un reclamo «No me llegó» desde la orden: con lo que pasó (llegó
--      la nota de crédito, el proveedor entregó…), quién y cuándo. Se avisa a
--      quien reclamó.
--   4. Rendición: cada documento lleva «Activo». Sin la marca (rendiciones ya
--      guardadas) manda la categoría, como antes.
--   5. Lo que Oficina Central registra directo (al contado, tarjeta, rendición)
--      en una categoría de activos aparece en la lista de Activos. Hasta ahora
--      solo llegaban sus OC.
--
-- Se puede volver a correr.

begin;

-- ─── 1. Quién se entera y quién puede confirmar: también quien retira ────────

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
  ),
  base as (
    select coalesce(
      (select array_agg(distinct u) from solicitantes),
      (select array_remove(array[o.creado_por], null) from public.ordenes_compra_proveedor o
        where o.empresa_id = p_empresa and o.id = p_orden)
    ) as a
  ),
  /* «Retira» es texto («Edinson Lerma»). Calza con el nombre del perfil, entero o
     como comienzo («Edinson Lerma» ↔ «Edinson Lerma Soto»). Solo si es una persona. */
  retira as (
    select p.id
      from public.ordenes_compra_proveedor o
      join public.perfiles p on p.empresa_id = o.empresa_id
     where o.empresa_id = p_empresa and o.id = p_orden
       and char_length(btrim(coalesce(o.retira, ''))) >= 3
       and (lower(btrim(p.nombre)) = lower(btrim(o.retira))
            or lower(btrim(p.nombre)) like lower(btrim(o.retira)) || ' %'
            or lower(btrim(o.retira)) like lower(btrim(p.nombre)) || ' %')
  )
  select array(
    select distinct x from (
      select unnest(coalesce((select a from base), '{}'::uuid[])) as x
      union
      select r.id from retira r where (select count(*) from retira) = 1
    ) t
    where x is not null
  );
$$;
revoke all on function public.personas_de_la_orden(text, text) from public, anon, authenticated;

-- ─── 2. Responder deja el aviso leído ───────────────────────────────────────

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

  -- La pregunta ya tiene respuesta: el aviso queda leído para todos los que lo recibieron.
  update public.notificaciones set leida_en = now()
   where empresa_id = r.empresa_id and tipo = 'recepcion.por_confirmar'
     and referencia = r.id::text and leida_en is null;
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

  update public.notificaciones set leida_en = now()
   where empresa_id = r.empresa_id and tipo = 'recepcion.por_confirmar'
     and referencia = r.id::text and leida_en is null;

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

-- ─── 3. Resolver el reclamo ─────────────────────────────────────────────────

alter table public.reclamos_recepcion add column if not exists resuelto_por uuid references auth.users (id) on delete set null;
alter table public.reclamos_recepcion add column if not exists resuelto_por_nombre text;
alter table public.reclamos_recepcion add column if not exists resolucion text;

comment on column public.reclamos_recepcion.resolucion is
  'Qué pasó: llegó la nota de crédito, el proveedor entregó lo que faltaba… (0164).';

-- La de la 0163 no pedía qué pasó ni avisaba.
drop function if exists public.resolver_reclamo_recepcion(uuid);

create or replace function public.resolver_reclamo_recepcion(p_reclamo uuid, p_resolucion text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  x record;
  o record;
  quien text;
begin
  select * into x from public.reclamos_recepcion where empresa_id = public.empresa_actual() and id = p_reclamo;
  if not found then raise exception 'No se encontró el reclamo.'; end if;
  if x.resuelto_en is not null then raise exception 'Ese reclamo ya está resuelto.'; end if;
  select * into o from public.ordenes_compra_proveedor where empresa_id = x.empresa_id and id = x.orden_id;
  if not (public.puede('gestion.editar', x.contrato_id) or public.puede('ordenes.emitir', x.contrato_id)
          or public.puede('recepcion.registrar', x.contrato_id) or auth.uid() = o.creado_por) then
    raise exception 'No tienes permiso para cerrar este reclamo.' using errcode = 'insufficient_privilege';
  end if;
  if char_length(btrim(coalesce(p_resolucion, ''))) < 5 then
    raise exception 'Cuenta cómo se resolvió (al menos 5 caracteres).' using errcode = 'check_violation';
  end if;

  select p.nombre into quien from public.perfiles p where p.id = auth.uid() limit 1;
  update public.reclamos_recepcion
     set resuelto_en = now(), resuelto_por = auth.uid(), resuelto_por_nombre = quien, resolucion = btrim(p_resolucion)
   where empresa_id = x.empresa_id and id = x.id;

  update public.notificaciones set leida_en = now()
   where empresa_id = x.empresa_id and tipo = 'recepcion.reclamo'
     and referencia = x.orden_id and leida_en is null;

  perform public.avisar_a(
    array_remove(array[x.reclamado_por], null), x.empresa_id, 'recepcion.reclamo_resuelto',
    'Reclamo resuelto · ' || o.numero,
    format('%s resolvió tu reclamo de la factura de %s: %s', coalesce(quien, 'Abastecimiento'), o.proveedor, btrim(p_resolucion)),
    '/abastecimiento/recibir/', x.id::text, false);

  return x.orden_id;
end $$;
revoke all on function public.resolver_reclamo_recepcion(uuid, text) from public, anon;
grant execute on function public.resolver_reclamo_recepcion(uuid, text) to authenticated;

-- ─── 4. Rendición: «Activo» en cada documento ───────────────────────────────

/* Igual que la 0159, salvo es_activo: la marca del documento; sin marca (las
   rendiciones ya guardadas), la categoría. En Oficina Central lo activo es la
   categoría («Compra de activos»): la pantalla la elige al marcar. */
create or replace function public.documentos_de_rendicion(p_empresa text, p_documentos jsonb)
returns table (
  n int, centro text, categoria text, centro_costo text, fecha date, comercio text, rut text,
  tipo_documento text, documento text, detalle text, monto bigint, observaciones text,
  iva bigint, neto bigint, es_activo boolean)
language sql stable set search_path to 'public' as $$
  select x.n::int,
         btrim(coalesce(x.d->>'centro', '')),
         nullif(btrim(coalesce(x.d->>'categoria', '')), ''),
         nullif(btrim(coalesce(x.d->>'centro_costo', '')), ''),
         (x.d->>'fecha')::date,
         nullif(btrim(coalesce(x.d->>'comercio', '')), ''),
         nullif(btrim(coalesce(x.d->>'rut', '')), ''),
         coalesce(nullif(x.d->>'tipo_documento', ''), 'boleta'),
         nullif(btrim(coalesce(x.d->>'documento', '')), ''),
         btrim(coalesce(x.d->>'detalle', '')),
         (x.d->>'monto')::bigint,
         nullif(btrim(coalesce(x.d->>'observaciones', '')), ''),
         i.iva,
         (x.d->>'monto')::bigint - i.iva,
         case when jsonb_typeof(x.d->'es_activo') = 'boolean' then (x.d->>'es_activo')::boolean
              else coalesce(cc.es_activo, false) end
    from jsonb_array_elements(p_documentos) with ordinality as x(d, n)
    left join public.categorias_costo cc
      on cc.empresa_id = p_empresa and cc.id = nullif(btrim(coalesce(x.d->>'categoria', '')), '')
         and btrim(coalesce(x.d->>'centro', '')) <> 'OFICINA'
    cross join lateral (
      select case when x.d->>'tipo_documento' = 'factura' and coalesce(cc.afecta_iva, true)
                  then round((x.d->>'monto')::bigint * 19 / 119.0)::bigint else 0::bigint end as iva
    ) i;
$$;
grant execute on function public.documentos_de_rendicion(text, jsonb) to authenticated;

-- ─── 5. Activos de Oficina Central registrados directo ──────────────────────
-- Misma vista de la 0155: las líneas suman su origen y documento (origen_l,
-- documento_l) y se agregan los egresos de Oficina Central en categoría de activos.

create or replace view public.activos_vista
with (security_invoker = true) as
select u.*,
       case
         when u.ubicacion is null then 'sin_identificar'
         when u.ubicacion = 'oficina_central' then 'oficina_central'
         else coalesce(u.contrato_ubicacion, 'sin_identificar')
       end as lugar,
       (u.propiedad = 'propio' and coalesce(u.estado, 'operativo') not in ('de_baja', 'extraviado')) as suma_patrimonio,
       /* Solo lo propio se deprecia: lo arrendado no es de la empresa. */
       case when u.propiedad = 'propio' and u.valor is not null
            then public.porcentaje_depreciacion(dep.tramos, u.fecha, current_date) end as porcentaje_depreciado,
       case when u.propiedad = 'propio' and u.valor is not null
            then round(u.valor * (1 - public.porcentaje_depreciacion(dep.tramos, u.fecha, current_date) / 100)) end as valor_actual,
       /* 0155: tipo de activo, y patente y estado de operación de los vehículos. */
       av.clase,
       av.patente,
       av.estado_operacion
  from (
    /* Activos de Pagnol */
    select a.pagnol_activo_id::text as clave,
           a.pagnol_activo_id as pagnol_id,
           null::text as linea_id,
           a.codigo,
           a.nombre,
           coalesce(a.estado, 'operativo') as estado,
           a.external_ref,
           a.identificado,
           a.propiedad,
           coalesce(a.contrato_origen_id, oc.contrato_id) as origen,
           (a.contrato_origen_id is null and oc.contrato_id is not null) as origen_de_la_orden,
           case when a.identificado then a.ubicacion end as ubicacion,
           case when a.identificado then a.contrato_ubicacion_id end as contrato_ubicacion,
           coalesce(a.valor, a.valor_pagnol) as valor,
           case when a.valor is not null then 'valar' when a.valor_pagnol is not null then 'pagnol' end as valor_de,
           coalesce(a.fecha_compra, a.fecha_pagnol) as fecha,
           coalesce(a.observaciones, '') as observaciones,
           a.sincronizado_en,
           case
             when a.external_ref like 'valar:activo:%' then 'manual'
             when oc.id is not null or a.external_ref like 'valar:oc:%' or a.external_ref like 'valar:recepcion:%' then 'orden_compra'
             when a.external_ref is not null then 'integracion'
             else 'pagnol'
           end as origen_registro,
           a.ubicacion_pagnol,
           a.responsable_pagnol,
           null::text as documento,
           oc.numero as orden_numero,
           null::text as compra_id
      from public.activos_valar a
      /* La recepción manda `valar:recepcion:<id>:item:<línea>`: la OC sale de la línea. */
      left join public.items_compra ri
        on ri.empresa_id = a.empresa_id
       and a.external_ref like 'valar:recepcion:%'
       and ri.id = substring(a.external_ref from ':item:([^:]+)')
      left join public.ordenes_compra_proveedor oc
        on oc.empresa_id = a.empresa_id
       and oc.id = coalesce(substring(a.external_ref from '^valar:oc:([^:]+):item:'), ri.orden_id)
     where a.pagnol_activo_id is not null

    union all

    /* Comprados como «activo» y todavía sin ficha en Pagnol: una ficha por unidad. */
    select 'linea:' || x.clave_linea,
           null::uuid,
           x.clave_linea,
           'Compra a ' || coalesce(x.tercero, 'proveedor'),
           coalesce(nullif(x.detalle, ''), 'Activo comprado')
             || case when x.unidades > 1 then format(' (%s de %s)', x.n, x.unidades) else '' end,
           'operativo',
           null::text,
           (a.id is not null),
           coalesce(a.propiedad, 'propio'),
           coalesce(a.contrato_origen_id, x.contrato_id),
           (a.contrato_origen_id is null),
           /* Un activo gastado en un contrato ya es de la empresa: parte en Oficina Central (0099). */
           coalesce(a.ubicacion, 'oficina_central'),
           a.contrato_ubicacion_id,
           coalesce(a.valor, round(x.neto::numeric / x.unidades)),
           case when a.valor is not null then 'valar' else 'compra' end,
           coalesce(a.fecha_compra, x.fecha),
           coalesce(a.observaciones, ''),
           null::timestamptz,
           x.origen_registro,
           null::text,
           null::text,
           x.documento,
           x.orden_numero,
           x.compra_id
      from (
        select l.*, g.n, k.unidades,
               case when k.unidades > 1 then l.id::text || '#' || g.n else l.id::text end as clave_linea,
               coalesce(c.documento, l.documento_l) as documento,
               c.id as compra_id,
               oc.numero as orden_numero,
               case
                 when l.origen_l is not null then l.origen_l
                 when oc.id is not null then 'orden_compra'
                 when c.tarjeta_id is not null then 'tarjeta'
                 when c.fondo_id is not null then 'caja_chica'
                 when c.origen = 'reembolso' then 'rendicion'
                 else 'contado'
               end as origen_registro
          from (
            select cu.id::text as id, cu.contrato_id, cu.fecha, cu.tercero, cu.detalle, cu.neto,
                   null::text as origen_l, null::text as documento_l
              from public.costos_unificados cu
             where cu.es_activo
            union all
            /* Oficina Central no está en los costos de contratos (0122), pero también compra activos. */
            select d.id, d.contrato_id, d.fecha,
                   coalesce(d.factura_proveedor, d.orden_proveedor, 'Sin proveedor'),
                   d.descripcion, d.neto, null::text, null::text
              from public.items_detalle d
             where d.contrato_id = 'OFICINA' and d.tipo = 'activo'
               and not exists (select 1 from public.ordenes_compra_proveedor o
                                where o.id = d.orden_id and o.estado in ('borrador', 'anulada'))
            union all
            /* 0164: lo que Oficina Central registra directo (al contado, con tarjeta o en
               una rendición) en una categoría de activos. */
            select 'EOC:' || e.id::text, 'OFICINA', e.fecha,
                   coalesce(nullif(btrim(e.proveedor), ''), 'Sin proveedor'),
                   e.descripcion, e.neto,
                   case
                     when e.tarjeta_id is not null then 'tarjeta'
                     when e.rendicion_id is not null then 'rendicion'
                     when e.fondo_id is not null then 'caja_chica'
                     else 'contado'
                   end,
                   e.documento
              from public.egresos_oficina_central e
              join public.categorias_oficina co
                on co.empresa_id = e.empresa_id and co.id = e.categoria
             where co.es_activo
               and e.empresa_id = public.empresa_actual()
          ) l
          left join public.items_compra i
            on i.empresa_id = public.empresa_actual() and i.id = l.id::text
          left join lateral (
            select fi.compra_id from public.factura_items fi
             where fi.empresa_id = public.empresa_actual() and fi.item_id = l.id::text
             limit 1
          ) fi on true
          left join public.compras c
            on c.empresa_id = public.empresa_actual() and c.id = coalesce(fi.compra_id, i.compra_id, l.id::text)
          left join public.ordenes_compra_proveedor oc
            on oc.empresa_id = public.empresa_actual() and oc.id = coalesce(i.orden_id, c.orden_id)
          /* Cantidad entera de 2 a 500: una ficha por unidad. Lo demás (kilos, metros…), una sola. */
          cross join lateral (
            select case when i.cantidad is not null and i.cantidad = trunc(i.cantidad) and i.cantidad between 2 and 500
                        then i.cantidad::int else 1 end as unidades
          ) k
          cross join lateral generate_series(1, k.unidades) as g(n)
         where true
           and not exists (
             select 1 from public.activos_valar p
              where p.empresa_id = public.empresa_actual()
                and p.external_ref is not null
                and position(':item:' || l.id::text || ':' in p.external_ref || ':') > 0
           )
      ) x
      left join public.activos_valar a
        on a.empresa_id = public.empresa_actual() and a.linea_id = x.clave_linea
  ) u
  left join public.activos_depreciacion dep on dep.empresa_id = public.empresa_actual()
  left join public.activos_valar av
    on av.empresa_id = public.empresa_actual()
   and ((u.pagnol_id is not null and av.pagnol_activo_id = u.pagnol_id)
        or (u.pagnol_id is null and av.linea_id = u.linea_id));

grant select on public.activos_vista to authenticated;

commit;

notify pgrst, 'reload schema';

-- Revisar después:
--   select count(*) from public.activos_vista where linea_id like 'EOC:%';
