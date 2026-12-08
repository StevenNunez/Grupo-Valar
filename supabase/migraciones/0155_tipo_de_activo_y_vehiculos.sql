-- 0155 · Tipo de activo, y los vehículos (propios y arrendados) con su estado
--
-- Punto 5: los activos no tenían tipo. Ahora cada uno lleva su clase
-- (vehículo, herramienta eléctrica, equipo…), para filtrar por tipo.
-- Punto 6: a los vehículos se les anota patente y estado de operación
-- (operativo / en mantención / fuera de servicio). Los arrendados también
-- llevan estado; su patente es el identificador que ya tienen (0135).
--
-- La pantalla «Vehículos» junta los activos de clase vehículo con los
-- arriendos de tipo vehículo sin devolver: no copia nada, lee de los dos.
--
-- La depreciación no cambia: los tramos de la 0148 ya son configurables y,
-- después del último, el valor queda fijo (ese es el valor residual).

alter table public.activos_valar
  add column if not exists clase text,
  add column if not exists patente text,
  add column if not exists estado_operacion text;

do $$ begin
  alter table public.activos_valar add constraint activos_valar_clase_check check (clase is null or clase in
    ('vehiculo', 'herramienta_electrica', 'herramienta', 'equipo', 'maquinaria', 'instrumento', 'computacion', 'mobiliario', 'otro'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.activos_valar add constraint activos_valar_estado_operacion_check check (estado_operacion is null or estado_operacion in
    ('operativo', 'mantencion', 'fuera_servicio'));
exception when duplicate_object then null; end $$;

comment on column public.activos_valar.clase is 'Tipo de activo (0155): para filtrar; «vehiculo» lo muestra en Vehículos.';
comment on column public.activos_valar.patente is 'Patente del vehículo (0155).';
comment on column public.activos_valar.estado_operacion is 'Vehículos (0155): operativo, mantencion o fuera_servicio. Nulo = operativo.';

alter table public.arriendos add column if not exists estado_operacion text;
do $$ begin
  alter table public.arriendos add constraint arriendos_estado_operacion_check check (estado_operacion is null or estado_operacion in
    ('operativo', 'mantencion', 'fuera_servicio'));
exception when duplicate_object then null; end $$;
comment on column public.arriendos.estado_operacion is 'Vehículos arrendados (0155): operativo, mantencion o fuera_servicio. Nulo = operativo.';

-- La lista de activos suma las tres columnas al final (misma definición que la 0148).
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
               c.documento,
               c.id as compra_id,
               oc.numero as orden_numero,
               case
                 when oc.id is not null then 'orden_compra'
                 when c.tarjeta_id is not null then 'tarjeta'
                 when c.fondo_id is not null then 'caja_chica'
                 when c.origen = 'reembolso' then 'rendicion'
                 else 'contado'
               end as origen_registro
          from (
            select cu.id::text as id, cu.contrato_id, cu.fecha, cu.tercero, cu.detalle, cu.neto
              from public.costos_unificados cu
             where cu.es_activo
            union all
            /* Oficina Central no está en los costos de contratos (0122), pero también compra activos. */
            select d.id, d.contrato_id, d.fecha,
                   coalesce(d.factura_proveedor, d.orden_proveedor, 'Sin proveedor'),
                   d.descripcion, d.neto
              from public.items_detalle d
             where d.contrato_id = 'OFICINA' and d.tipo = 'activo'
               and not exists (select 1 from public.ordenes_compra_proveedor o
                                where o.id = d.orden_id and o.estado in ('borrador', 'anulada'))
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
