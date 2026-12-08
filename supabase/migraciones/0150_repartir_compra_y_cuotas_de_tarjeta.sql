-- ============================================================================
-- 0150 · Repartir una compra entre contratos, y cuotas de la tarjeta
--
-- CÓMO SE APLICA: Supabase → SQL Editor del proyecto GRUPO VALAR → pegar entero
-- → Run. Idempotente. Va DESPUÉS de la 0149.
--
-- Reunión con Ignacio (08-12-2026):
--
-- 1. REPARTIR. Una boleta de $1.000.000 puede ser mitad Copec y mitad Finning,
--    y dentro de cada una parte activo y parte consumible. Cada línea de una
--    compra ya tenía su propio contrato en la base (`items_compra.contrato_id`)
--    y el costo ya se sumaba por línea (`costos_unificados`), pero la función
--    que guarda la compra le ponía a todas el contrato del encabezado. Ahora
--    cada línea puede traer el suyo. El documento se paga una vez y entero
--    (el pago sigue en el encabezado); lo que se reparte es el costo.
--      · `guardar_compra_directa`: respeta `contrato_id` de cada línea.
--      · `items_detalle`: el anexo del documento solo vale para las líneas de
--        SU contrato (una línea de otro contrato va a su contrato base).
--      · `egresos_terceros` (la lista de Egresos): una compra repartida sale
--        una vez por contrato, con lo de ese contrato. Así cada contrato ve su
--        parte y nadie ve el documento entero dos veces.
--
-- 2. CUOTAS. Una compra con la tarjeta puede ser en N cuotas. El COSTO sigue
--    entero en el mes de la compra (regla acordada); las cuotas solo dicen qué
--    cobra el banco cada mes.
--      · `compras.tarjeta_cuotas` (1 = sin cuotas).
--      · `asignar_tarjeta(compra, tarjeta, usada_por, cuotas)`.
--      · `tarjeta_cuotas`: el calendario, una fila por cuota con el mes del
--        estado de cuenta en que se cobra (según el día de cierre).
-- ============================================================================

begin;

-- ─── 1a. Guardar la compra: cada línea con su contrato ──────────────────────
create or replace function public.guardar_compra_directa(
  p_id text, p_contrato_id text, p_proveedor_id text, p_proveedor text, p_documento text,
  p_fecha date, p_periodo_control date, p_iva bigint, p_datos jsonb, p_lineas jsonb,
  p_origen text default 'proveedor', p_rendido_por text default null,
  p_estado_pago text default null, p_fecha_pago date default null)
returns text
language plpgsql
set search_path to 'public'
as $function$
declare
  existente record;
  neto_total bigint;
  primera record;
  cuantas int;
  empresa text := public.empresa_actual();
  v_origen text := coalesce(nullif(p_origen, ''), 'proveedor');
  v_malo text;
begin
  select count(*) into cuantas
    from jsonb_to_recordset(p_lineas) as x(descripcion text, cantidad numeric, precio_unitario bigint)
   where btrim(coalesce(x.descripcion, '')) <> '';
  if cuantas = 0 then
    raise exception 'La compra necesita al menos una línea con descripción.' using errcode = 'check_violation';
  end if;
  if exists (select 1 from jsonb_to_recordset(p_lineas) as x(descripcion text, cantidad numeric, precio_unitario bigint)
              where btrim(coalesce(x.descripcion, '')) <> '' and (coalesce(x.cantidad, 0) <= 0 or coalesce(x.precio_unitario, 0) < 0)) then
    raise exception 'Cada línea necesita una cantidad mayor que cero y un precio que no sea negativo.' using errcode = 'check_violation';
  end if;
  if p_estado_pago is not null and p_estado_pago not in ('pendiente', 'pagada') then
    raise exception 'Estado de pago no válido: %', p_estado_pago using errcode = 'check_violation';
  end if;

  /* 0150: una línea puede ir a otro contrato. Tiene que ser un contrato de
     verdad de la empresa; Oficina Central no se mezcla (sus egresos viven en
     su propia tabla). */
  select x.contrato_id into v_malo
    from jsonb_to_recordset(p_lineas) as x(descripcion text, contrato_id text)
   where btrim(coalesce(x.descripcion, '')) <> ''
     and nullif(btrim(coalesce(x.contrato_id, '')), '') is not null
     and btrim(x.contrato_id) <> p_contrato_id
     and (p_contrato_id = 'OFICINA' or btrim(x.contrato_id) = 'OFICINA'
          or not exists (select 1 from public.contratos k where k.empresa_id = empresa and k.id = btrim(x.contrato_id)))
   limit 1;
  if found then
    raise exception 'No se puede cargar una línea a «%»: reparte solo entre contratos (Oficina Central va aparte).', v_malo
      using errcode = 'check_violation';
  end if;

  select coalesce(sum(round(x.cantidad * x.precio_unitario)), 0)::bigint into neto_total
    from jsonb_to_recordset(p_lineas) as x(descripcion text, cantidad numeric, precio_unitario bigint)
   where btrim(coalesce(x.descripcion, '')) <> '';

  -- La categoría y el tipo del documento son los de la primera línea, como en la factura de OC.
  select x.descripcion, nullif(x.categoria_id, '') as categoria_id, coalesce(nullif(x.tipo, ''), 'ordinario') as tipo
    into primera
    from jsonb_to_recordset(p_lineas) as x(descripcion text, categoria_id text, tipo text)
   where btrim(coalesce(x.descripcion, '')) <> ''
   limit 1;

  select * into existente from public.compras where empresa_id = empresa and id = p_id;

  if found then
    if existente.orden_id is not null then
      raise exception 'Esta factura viene de una orden de compra: se edita desde el ciclo de la orden.'
        using errcode = 'check_violation';
    end if;

    update public.compras
       set contrato_id = p_contrato_id,
           proveedor_id = nullif(p_proveedor_id, ''),
           proveedor = btrim(p_proveedor),
           documento = nullif(btrim(p_documento), ''),
           detalle = primera.descripcion || case when cuantas > 1 then format(' y %s líneas más', cuantas - 1) else '' end,
           categoria_id = primera.categoria_id,
           tipo = primera.tipo,
           neto = neto_total,
           iva = coalesce(p_iva, 0),
           fecha = p_fecha,
           periodo_control = p_periodo_control,
           datos = coalesce(p_datos, '{}'::jsonb),
           origen = v_origen,
           rendido_por = nullif(btrim(coalesce(p_rendido_por, '')), ''),
           estado_pago = coalesce(p_estado_pago, estado_pago),
           fecha_pago = case when p_estado_pago is null then fecha_pago
                             when p_estado_pago = 'pagada' then coalesce(p_fecha_pago, fecha_pago, current_date)
                             else null end
     where empresa_id = empresa and id = p_id;

    -- Las líneas anteriores de esta compra (sin orden) se reemplazan.
    delete from public.items_compra i
     where i.empresa_id = empresa and i.orden_id is null
       and (i.compra_id = p_id
            or exists (select 1 from public.factura_items fi
                        where fi.empresa_id = i.empresa_id and fi.item_id = i.id and fi.compra_id = p_id));
  else
    insert into public.compras (
      id, contrato_id, proveedor_id, proveedor, documento, detalle, categoria_id, tipo,
      neto, iva, fecha, periodo_control, fecha_factura, estado_pago, fecha_pago, datos, origen, rendido_por
    ) values (
      p_id, p_contrato_id, nullif(p_proveedor_id, ''), btrim(p_proveedor), nullif(btrim(p_documento), ''),
      primera.descripcion || case when cuantas > 1 then format(' y %s líneas más', cuantas - 1) else '' end,
      primera.categoria_id, primera.tipo, neto_total, coalesce(p_iva, 0),
      p_fecha, p_periodo_control, p_fecha, coalesce(p_estado_pago, 'pendiente'),
      case when p_estado_pago = 'pagada' then coalesce(p_fecha_pago, current_date) end,
      coalesce(p_datos, '{}'::jsonb), v_origen, nullif(btrim(coalesce(p_rendido_por, '')), '')
    );
  end if;

  /* Las líneas: recibidas desde ya (al contado) y cubiertas enteras por esta
     compra. El IVA de cada una sigue a su categoría, salvo que la línea diga
     que no es afecta (una boleta de una rendición). Cada línea va a su
     contrato; sin contrato propio, al del documento (0150). */
  insert into public.items_compra (
    id, contrato_id, categoria_id, descripcion, cantidad, unidad, precio_unitario, iva, tipo,
    estado_recepcion, cantidad_recibida, fecha_recepcion,
    tipo_documento, documento, comercio, fecha_documento
  )
  select
    format('IT-%s-%s', p_id, lpad(l.n::text, 3, '0')),
    coalesce(nullif(btrim(coalesce(l.contrato_id, '')), ''), p_contrato_id),
    nullif(l.categoria_id, ''),
    btrim(l.descripcion),
    l.cantidad,
    coalesce(nullif(btrim(l.unidad), ''), 'UN'),
    l.precio_unitario,
    case when l.afecto is false then 0
         when coalesce(cat.afecta_iva, true) then round(l.cantidad * l.precio_unitario * 0.19)
         else 0 end,
    coalesce(nullif(l.tipo, ''), 'ordinario'),
    'recibido',
    l.cantidad,
    coalesce(l.fecha_documento, p_fecha),
    nullif(l.tipo_documento, ''),
    nullif(btrim(coalesce(l.documento, '')), ''),
    nullif(btrim(coalesce(l.comercio, '')), ''),
    l.fecha_documento
  from (
    select row_number() over () as n, x.*
      from jsonb_to_recordset(p_lineas) as x(
        descripcion text, unidad text, cantidad numeric, precio_unitario bigint, categoria_id text, tipo text,
        afecto boolean, tipo_documento text, documento text, comercio text, fecha_documento date, contrato_id text)
     where btrim(coalesce(x.descripcion, '')) <> ''
  ) l
  left join public.categorias_costo cat on cat.empresa_id = empresa and cat.id = nullif(l.categoria_id, '');

  -- En una sentencia aparte: las partes de un WITH no se ven entre sí, y el
  -- trigger que copia el contrato necesita encontrar la línea ya creada.
  -- Exactamente las líneas que se acaban de crear: IT-<compra>-001 … -NNN (0140).
  insert into public.factura_items (compra_id, item_id, contrato_id, cantidad)
  select p_id, i.id, '', i.cantidad
    from public.items_compra i
   where i.empresa_id = empresa
     and i.orden_id is null
     and i.id in (select format('IT-%s-%s', p_id, lpad(g::text, 3, '0')) from generate_series(1, cuantas) g);

  return p_id;
end;
$function$;

grant execute on function public.guardar_compra_directa(text, text, text, text, text, date, date, bigint, jsonb, jsonb, text, text, text, date)
  to authenticated;

-- ─── 1b. El anexo del documento, solo para las líneas de su contrato ────────
-- Igual a la 0078, salvo el anexo de la factura: una línea repartida a otro
-- contrato no puede quedar en un anexo que no es de ese contrato.
create or replace view public.items_detalle
with (security_invoker = true) as
  select
    i.id,
    i.contrato_id,
    i.orden_id,
    i.compra_id,
    i.categoria_id,
    coalesce(cat.nombre, 'Sin categoría') as categoria,
    coalesce(cat.familia, 'compras') as familia,
    o.numero as orden_numero,
    o.proveedor as orden_proveedor,
    fac.proveedor as factura_proveedor,
    fac.documentos as factura_numero,
    fac.estado_pago,
    fac.fecha_pago,
    case
      when o.id is not null then o.fecha_emision
      else coalesce(fac.fecha, i.fecha_recepcion)
    end as fecha,
    case
      when o.id is not null then coalesce(date_trunc('month', i.periodo_control)::date, date_trunc('month', o.fecha_emision)::date)
      else coalesce(fac.periodo_control, date_trunc('month', coalesce(fac.fecha, i.fecha_recepcion))::date)
    end as periodo,
    i.descripcion,
    a.vigente::numeric(12, 2) as cantidad,
    i.unidad,
    i.precio_unitario,
    round(a.vigente * i.precio_unitario)::bigint as neto,
    case when i.cantidad > 0 then round(i.iva * a.vigente / i.cantidad)::bigint else 0::bigint end as iva,
    round(a.vigente * i.precio_unitario)::bigint
      + case when i.cantidad > 0 then round(i.iva * a.vigente / i.cantidad)::bigint else 0::bigint end as total,
    i.tipo,
    i.estado_recepcion,
    i.cantidad_recibida,
    i.fecha_recepcion,
    case
      when a.vigente > 0 and a.facturada_neta >= a.vigente and fac.estado_pago = 'pagada' then 'pagado'
      when a.vigente > 0 and a.facturada_neta >= a.vigente then 'facturado'
      when a.recibida >= a.vigente and a.recibida > 0 then 'recibido'
      when a.recibida > 0 then 'parcial'
      else 'pendiente'
    end as etapa,
    coalesce(o.anexo_id, fac.anexo_id) as anexo_id
  from public.items_compra i
  join public.items_avance a on a.empresa_id = i.empresa_id and a.id = i.id
  left join public.categorias_costo cat on cat.empresa_id = i.empresa_id and cat.id = i.categoria_id
  left join public.ordenes_compra_proveedor o on o.empresa_id = i.empresa_id and o.id = i.orden_id
  left join lateral (
    select
      string_agg(distinct c.documento, ', ') as documentos,
      max(c.proveedor) as proveedor,
      case when bool_and(c.estado_pago = 'pagada') then 'pagada' else min(c.estado_pago) end as estado_pago,
      max(c.fecha_pago) as fecha_pago,
      min(c.fecha) as fecha,
      min(c.periodo_control) as periodo_control,
      min(c.anexo_id) filter (where c.contrato_id = i.contrato_id) as anexo_id
    from public.factura_items fi
    join public.compras c on c.empresa_id = fi.empresa_id and c.id = fi.compra_id
    where fi.empresa_id = i.empresa_id and fi.item_id = i.id
    having count(*) > 0
  ) fac on true;

-- ─── 1c. La lista de Egresos: una compra repartida, una vez por contrato ────
-- Igual a la 0080, salvo la parte de las compras. Una compra cuyas líneas van
-- todas a un mismo contrato sale como siempre (con los montos del documento).
-- Una repartida sale una vez por contrato con el neto de sus líneas; la
-- diferencia de IVA que se haya corregido a mano en el documento queda en la
-- parte del contrato del documento, para que las partes sumen el total.
create or replace view public.egresos_terceros
with (security_invoker = true) as
select c.id,
       'compra'::text as origen,
       coalesce(r.contrato_id, c.contrato_id) as contrato_id,
       case when coalesce(r.partes, 1) > 1 then r.categoria_id else c.categoria_id end as categoria_id,
       case when coalesce(r.partes, 1) > 1 then r.categoria else coalesce(cat.nombre, 'Sin categoría'::text) end as categoria,
       c.proveedor as tercero,
       c.documento,
       case when coalesce(r.partes, 1) > 1 then c.detalle || ' (repartida)' else c.detalle end as detalle,
       case when coalesce(r.partes, 1) > 1 then r.tipo else c.tipo end as tipo,
       null::text as clase,
       false as recurrente,
       null::text as periodicidad,
       c.fecha,
       null::date as desde,
       null::date as hasta,
       (case when coalesce(r.partes, 1) > 1 then r.neto else c.neto end)::bigint as neto,
       (case when coalesce(r.partes, 1) > 1 then r.iva + case when r.primera then c.iva - r.iva_lineas else 0 end else c.iva end)::bigint as iva,
       (case when coalesce(r.partes, 1) > 1 then r.neto + r.iva + case when r.primera then c.iva - r.iva_lineas else 0 end else c.total end)::bigint as total,
       c.estado_pago,
       c.creado_en,
       coalesce(c.periodo_control, date_trunc('month', c.fecha::timestamptz)::date) as periodo,
       c.rendido_por,
       c.fecha_pago,
       c.fecha_vencimiento as vencimiento,
       c.fecha_factura,
       case when coalesce(r.contrato_id, c.contrato_id) = c.contrato_id then c.anexo_id end as anexo_id,
       null::text as orden_id,
       null::text as etapa,
       0::bigint as neto_recibido,
       0::bigint as neto_facturado,
       0::bigint as total_facturado,
       0::bigint as total_pagado
  from public.compras c
  left join public.categorias_costo cat on cat.empresa_id = c.empresa_id and cat.id = c.categoria_id
  left join lateral (
    select g.contrato_id, g.neto, g.iva, g.categoria_id, g.categoria, g.tipo,
           count(*) over () as partes,
           sum(g.iva) over () as iva_lineas,
           row_number() over (order by (g.contrato_id = c.contrato_id) desc, g.contrato_id) = 1 as primera
      from (
        select i.contrato_id, sum(i.neto)::bigint as neto, sum(i.iva)::bigint as iva,
               case when count(distinct i.categoria_id) = 1 then min(i.categoria_id) end as categoria_id,
               case when count(distinct i.categoria_id) = 0 then 'Sin categoría'::text
                    when count(distinct i.categoria_id) = 1 then coalesce(min(k.nombre), 'Sin categoría'::text)
                    else 'Varias categorías'::text end as categoria,
               case when bool_and(i.tipo = 'activo') then 'activo'::text
                    when bool_and(i.tipo = 'reembolsable') then 'reembolsable'::text
                    else 'ordinario'::text end as tipo
          from public.factura_items fi
          join public.items_compra i on i.empresa_id = fi.empresa_id and i.id = fi.item_id
          left join public.categorias_costo k on k.empresa_id = i.empresa_id and k.id = i.categoria_id
         where fi.empresa_id = c.empresa_id and fi.compra_id = c.id and i.orden_id is null
         group by i.contrato_id
      ) g
  ) r on true
 -- La factura de una OC no se cuenta aparte: ya está dentro de su OC.
 where not (c.orden_id is not null and exists (
         select 1 from public.factura_items fi where fi.empresa_id = c.empresa_id and fi.compra_id = c.id))
union all
select s.id,
       'servicio'::text as origen,
       s.contrato_id,
       s.categoria_id,
       coalesce(cat.nombre, 'Sin categoría'::text) as categoria,
       s.contratista as tercero,
       s.documento,
       s.detalle,
       s.tipo,
       s.tipo_servicio as clase,
       s.recurrente,
       s.periodicidad,
       s.fecha,
       s.desde,
       s.hasta,
       s.neto,
       s.iva,
       s.total,
       s.estado_pago,
       s.creado_en,
       date_trunc('month', s.fecha::timestamptz)::date as periodo,
       null::text as rendido_por,
       s.fecha_pago,
       coalesce(s.fecha_vencimiento, s.fecha_factura + s.plazo_dias::integer) as vencimiento,
       s.fecha_factura,
       s.anexo_id,
       null::text as orden_id,
       null::text as etapa,
       0::bigint as neto_recibido,
       0::bigint as neto_facturado,
       0::bigint as total_facturado,
       0::bigint as total_pagado
  from public.servicios s
  left join public.categorias_costo cat on cat.empresa_id = s.empresa_id and cat.id = s.categoria_id
union all
select x.orden_id as id,
       'orden'::text as origen,
       x.contrato_id,
       x.categoria_id,
       x.categoria,
       x.tercero,
       x.documento,
       x.detalle,
       x.tipo,
       null::text as clase,
       false as recurrente,
       null::text as periodicidad,
       x.fecha,
       null::date as desde,
       null::date as hasta,
       x.neto,
       x.iva,
       x.total,
       case when x.etapa = 'pagada' then 'pagada' else 'pendiente' end as estado_pago,
       x.creado_en,
       x.periodo,
       null::text as rendido_por,
       x.fecha_pago,
       -- El primer vencimiento entre las facturas de la OC que siguen sin pagarse.
       (select min(c.fecha_vencimiento) from public.compras c
         where c.empresa_id = x.empresa_id and c.orden_id = x.orden_id
           and c.estado_pago not in ('pagada', 'anulada')) as vencimiento,
       null::date as fecha_factura,
       x.anexo_id,
       x.orden_id,
       x.etapa,
       x.neto_recibido,
       x.neto_facturado,
       x.total_facturado,
       x.total_pagado
  from (
    select o.empresa_id,
           o.id as orden_id,
           min(o.contrato_id) as contrato_id,
           case when count(distinct d.categoria_id) = 1 then min(d.categoria_id) else null end as categoria_id,
           case when count(distinct d.categoria) = 1 then min(d.categoria) else 'Varias categorías' end as categoria,
           min(o.proveedor) as tercero,
           string_agg(distinct d.factura_numero, ', ') as documento,
           format('OC %s · %s', min(o.numero),
                  case when count(*) = 1 then min(d.descripcion) else count(*) || ' líneas' end) as detalle,
           case when bool_and(d.tipo = 'reembolsable') then 'reembolsable' else 'ordinario' end as tipo,
           min(o.fecha_emision) as fecha,
           sum(d.neto)::bigint as neto,
           sum(d.iva)::bigint as iva,
           sum(d.total)::bigint as total,
           min(o.creado_en) as creado_en,
           d.periodo,
           max(d.fecha_pago) as fecha_pago,
           min(o.anexo_id) as anexo_id,
           coalesce(sum(round(least(a.recibida, a.vigente) * d.precio_unitario)), 0)::bigint as neto_recibido,
           coalesce(sum(round(a.facturada_neta * d.precio_unitario)), 0)::bigint as neto_facturado,
           coalesce(sum(case when a.vigente > 0 then round(d.total * least(a.facturada_neta, a.vigente) / a.vigente) else 0 end), 0)::bigint as total_facturado,
           coalesce(sum(case when d.etapa = 'pagado' then d.total else 0 end), 0)::bigint as total_pagado,
           -- pagada → facturada → parcial (algo facturado) → recibida (algo llegó) → emitida
           case
             when count(*) filter (where d.etapa <> 'pagado') = 0 then 'pagada'
             when coalesce(sum(round(a.facturada_neta * d.precio_unitario)), 0) >= sum(d.neto) and sum(d.neto) > 0 then 'facturada'
             when coalesce(sum(round(a.facturada_neta * d.precio_unitario)), 0) > 0 then 'parcial'
             when coalesce(sum(round(least(a.recibida, a.vigente) * d.precio_unitario)), 0) > 0 then 'recibida'
             else 'emitida'
           end as etapa
      from public.items_detalle d
      join public.ordenes_compra_proveedor o on o.id = d.orden_id
      join public.items_avance a on a.empresa_id = o.empresa_id and a.id = d.id
     where o.estado not in ('borrador', 'anulada')
     group by o.empresa_id, o.id, d.periodo
  ) x;

grant select on public.egresos_terceros to authenticated;

-- ─── 2. Cuotas de la tarjeta ────────────────────────────────────────────────
alter table public.compras add column if not exists tarjeta_cuotas smallint not null default 1;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'compras_tarjeta_cuotas_rango') then
    alter table public.compras add constraint compras_tarjeta_cuotas_rango check (tarjeta_cuotas between 1 and 48);
  end if;
end $$;
comment on column public.compras.tarjeta_cuotas is
  'En cuántas cuotas se pagó con la tarjeta (0150). Solo dice qué cobra el banco cada mes: el costo va entero en el mes de la compra.';

-- La misma función de la 0147, con las cuotas. Volver a llamarla sobre una
-- compra que ya está en la tarjeta cambia quién la usó y sus cuotas.
drop function if exists public.asignar_tarjeta(text, text, text);
create or replace function public.asignar_tarjeta(p_compra text, p_tarjeta text, p_usada_por text, p_cuotas int default 1)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_empresa text := public.empresa_actual();
  v_compra record;
begin
  if not (public.tiene_permiso('pagos.marcar') or public.tiene_permiso('gestion.editar')) then
    raise exception 'Tu acceso no permite registrar compras con tarjeta.';
  end if;
  select * into v_compra from public.compras where empresa_id = v_empresa and id = p_compra;
  if not found then
    raise exception 'La compra % no existe.', p_compra;
  end if;
  if v_compra.orden_id is not null then
    raise exception 'Una factura de orden de compra se paga en Pagos, no con la tarjeta.';
  end if;
  if p_tarjeta is null then
    update public.compras set tarjeta_id = null, tarjeta_usada_por = null, tarjeta_revisada_en = null, tarjeta_cuotas = 1
     where empresa_id = v_empresa and id = p_compra;
    return;
  end if;
  if coalesce(p_cuotas, 1) not between 1 and 48 then
    raise exception 'Las cuotas van de 1 a 48.';
  end if;
  if not exists (select 1 from public.tarjetas_credito where empresa_id = v_empresa and id = p_tarjeta) then
    raise exception 'La tarjeta % no existe.', p_tarjeta;
  end if;
  if exists (select 1 from public.pagos_factura where empresa_id = v_empresa and compra_id = p_compra) then
    raise exception 'La compra ya tiene pagos anotados: no se puede pasar a la tarjeta.';
  end if;
  update public.compras
     set tarjeta_id = p_tarjeta,
         tarjeta_usada_por = nullif(btrim(coalesce(p_usada_por, '')), ''),
         tarjeta_cuotas = coalesce(p_cuotas, 1),
         estado_pago = 'pagada',
         fecha_pago = coalesce(fecha_pago, fecha)
   where empresa_id = v_empresa and id = p_compra;
end;
$$;
grant execute on function public.asignar_tarjeta(text, text, text, int) to authenticated;

-- El calendario: una fila por cuota. La primera va en el estado de cuenta del
-- mes de la compra, o en el siguiente si la compra fue después del día de
-- cierre; las demás, un mes después cada una. La primera cuota se lleva el
-- resto de la división, para que las cuotas sumen exactamente el total.
-- La misma cuenta que `lib/tarjetas.ts` (calendarioDeCuotas).
create or replace view public.tarjeta_cuotas
with (security_invoker = true) as
select c.empresa_id,
       c.tarjeta_id,
       c.id as compra_id,
       c.fecha,
       c.contrato_id,
       c.proveedor,
       c.detalle,
       c.documento,
       c.total,
       c.tarjeta_usada_por as usada_por,
       c.tarjeta_cuotas as cuotas,
       n.numero,
       (case when n.numero = 1 then c.total - (c.tarjeta_cuotas - 1) * (c.total / c.tarjeta_cuotas)
             else c.total / c.tarjeta_cuotas end)::bigint as monto,
       (date_trunc('month', c.fecha)
         + make_interval(months => n.numero - 1
             + case when t.dia_cierre is not null and t.dia_cierre > 0 and extract(day from c.fecha) > t.dia_cierre then 1 else 0 end)
       )::date as mes
  from public.compras c
  join public.tarjetas_credito t on t.empresa_id = c.empresa_id and t.id = c.tarjeta_id
  cross join lateral generate_series(1, c.tarjeta_cuotas::int) as n(numero)
 where c.tarjeta_id is not null and c.estado_pago <> 'anulada';

grant select on public.tarjeta_cuotas to authenticated;

commit;

notify pgrst, 'reload schema';
