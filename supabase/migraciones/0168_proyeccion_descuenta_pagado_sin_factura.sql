-- ============================================================================
-- 0168 — La proyección de pagos descuenta lo pagado sin factura
--
-- CÓMO SE APLICA: Supabase → SQL Editor del proyecto GRUPO VALAR → pegar
-- entero → Run. Idempotente. Va después de la 0167.
--
-- LO QUE PASABA (17-12-2026, informe «Por pagar y proyección»):
--
--   Una OC pagada antes de su factura (anticipo desde la nómina, 0144/0161)
--   seguía saliendo en `proyeccion_de_pagos` como «saldo sin facturar» por su
--   total. La vista `cuentas_por_pagar` sí lo sabe (columna `pagado` de la fila
--   'orden' = lo anticipado que todavía no se aplica a una factura, en neto),
--   pero la proyección no la miraba. Al 17-12 eran 7 OC y $8.036.639 de más:
--   OC22-001185, 001250 (ECANOR), 001251, 001254, 001177, 001273 enteras y
--   $1.500.000 de la OC22-001259.
--
-- LO QUE CAMBIA:
--
--   El saldo sin facturar de cada OC resta lo pagado sin factura. Pagada
--   entera, la OC sale de la proyección (monto 0 se filtra como siempre);
--   pagada en parte, queda solo lo que falta. Lo demás es la función de la
--   0134 sin cambios (misma firma, mismas columnas).
-- ============================================================================

begin;

create or replace function public.proyeccion_de_pagos(
  p_desde date,
  p_hasta date,
  p_emision_desde date default null,
  p_emision_hasta date default null,
  p_incluir_sin_orden boolean default false,
  p_incluir_mensuales boolean default true
)
returns table (
  tipo text,
  estado text,
  atrasado boolean,
  fecha date,
  fecha_estimada boolean,
  monto bigint,
  orden_numero text,
  fecha_emision date,
  documento text,
  cuota smallint,
  proveedor text,
  rut text,
  contrato_id text,
  contrato text,
  plazo_dias integer,
  anexo_id text,
  centro_costo text
)
language sql
stable
security invoker
set search_path = public
as $$
  with base as (
    select c.*, o.fecha_emision as emision,
           coalesce(cp.anexo_id, o.anexo_id) as anexo
      from public.cuentas_por_pagar c
      left join public.ordenes_compra_proveedor o on o.id = c.orden_id and o.contrato_id = c.contrato_id
      left join public.compras cp on cp.id = c.compra_id and cp.contrato_id = c.contrato_id
     where c.estado_pago <> 'anulada'
       and (c.orden_id is not null or p_incluir_sin_orden)
       and (p_emision_desde is null or coalesce(o.fecha_emision, c.periodo) >= p_emision_desde)
       and (p_emision_hasta is null or coalesce(o.fecha_emision, c.periodo) <= p_emision_hasta)
  ),
  filas as (
    -- Facturas sin cuotas
    select 'factura'::text as tipo,
           case when b.estado_pago = 'pagada' then 'pagado'
                when b.estado_documento = 'retenido' then 'retenido'
                else 'por_pagar' end as estado,
           case when b.estado_pago = 'pagada' then b.fecha_pago else b.vencimiento end as fecha,
           false as fecha_estimada,
           case when b.estado_pago = 'pagada' then b.total else b.saldo end as monto,
           b.orden_numero, b.emision, b.documento, null::smallint as cuota,
           b.proveedor, b.rut, b.contrato_id, b.contrato, b.plazo_dias, b.anexo
      from base b
     where b.origen = 'factura' and b.cuotas = 0

    union all
    -- Cuotas
    select 'cuota',
           case when pf.fecha_pago is not null then 'pagado'
                when b.estado_documento = 'retenido' then 'retenido'
                else 'por_pagar' end,
           coalesce(pf.fecha_pago, pf.fecha_programada, b.vencimiento),
           false,
           pf.monto,
           b.orden_numero, b.emision, b.documento, pf.numero,
           b.proveedor, b.rut, b.contrato_id, b.contrato, b.plazo_dias, b.anexo
      from base b
      join public.pagos_factura pf on pf.compra_id = b.compra_id
     where b.origen = 'factura' and b.cuotas > 0

    union all
    -- Lo que ninguna cuota cubre (también el saldo de un abono sin factura)
    select 'resto_cuotas', 'por_pagar', b.vencimiento, b.documento is null,
           (b.saldo - coalesce((select sum(pf.monto) from public.pagos_factura pf
                                where pf.compra_id = b.compra_id and pf.fecha_pago is null), 0))::bigint,
           b.orden_numero, b.emision, b.documento, null,
           b.proveedor, b.rut, b.contrato_id, b.contrato, b.plazo_dias, b.anexo
      from base b
     where b.origen = 'factura' and b.cuotas > 0 and b.estado_pago <> 'pagada'

    union all
    -- Saldo de la OC sin facturar, con IVA
    select 'orden_sin_facturar', 'sin_facturar',
           b.periodo + b.plazo_dias, true,
           -- 0168: menos lo ya pagado sin factura (anticipo aún no aplicado, neto: `pagado` de la vista, 0144/0161).
           case when r.neto > 0 then round(r.total::numeric * (b.neto - coalesce(b.pagado, 0)) / r.neto)::bigint
                else b.neto - coalesce(b.pagado, 0) end,
           b.orden_numero, b.emision, null, null,
           b.proveedor, b.rut, b.contrato_id, b.contrato, b.plazo_dias, b.anexo
      from base b
      join public.ordenes_proveedor_resumen r on r.id = b.orden_id and r.contrato_id = b.contrato_id
     where b.origen = 'orden'

    union all
    -- Pagos mensuales: uno por mes del período, desde hoy
    select 'mensual', 'por_pagar', g.fecha, true, m.monto,
           null, null, m.concepto, null,
           coalesce(pr.razon_social, m.proveedor), pr.rut, m.contrato_id, ct.nombre, null::integer, m.anexo_id
      from public.pagos_mensuales m
      join public.contratos ct on ct.empresa_id = m.empresa_id and ct.id = m.contrato_id
      left join public.proveedores pr on pr.empresa_id = m.empresa_id and pr.id = m.proveedor_id
      cross join lateral (
        select (mes + (least(m.dia_pago, extract(day from (mes + interval '1 month - 1 day'))::int) - 1) * interval '1 day')::date as fecha
          from generate_series(date_trunc('month', greatest(p_desde, current_date)::timestamp), p_hasta::timestamp, interval '1 month') as mes
      ) g
     where p_incluir_mensuales
       and m.activo
       and g.fecha between greatest(p_desde, current_date) and p_hasta
       and g.fecha >= m.desde
       and (m.hasta is null or g.fecha <= m.hasta)
  )
  select f.tipo, f.estado,
         (f.estado <> 'pagado' and f.fecha < p_desde) as atrasado,
         f.fecha, f.fecha_estimada, f.monto::bigint,
         f.orden_numero, f.emision, f.documento, f.cuota,
         f.proveedor, f.rut, f.contrato_id, f.contrato, f.plazo_dias,
         f.anexo,
         coalesce(nullif(btrim(an.nombre), ''), f.contrato)
    from filas f
    left join public.anexos an on an.id = f.anexo and an.contrato_id = f.contrato_id
   where f.monto > 0
     and (
       f.fecha between p_desde and p_hasta
       or (f.estado <> 'pagado' and f.fecha < p_desde)
     )
   order by f.fecha, f.proveedor;
$$;

comment on function public.proyeccion_de_pagos(date, date, date, date, boolean, boolean) is
  'Lo que se paga a proveedores en un período: facturas, cuotas, saldo sin facturar de las OC (fecha estimada) y pagos mensuales, con centro de costo (anexo o contrato). 0133 + 0134; 0168: el saldo sin facturar descuenta lo pagado sin factura.';

grant execute on function public.proyeccion_de_pagos(date, date, date, date, boolean, boolean) to authenticated;

notify pgrst, 'reload schema';

commit;

-- Para revisar (debe dar 0 filas: ninguna OC pagada entera sin factura en la proyección):
--   select p.orden_numero, p.proveedor, p.monto
--     from public.proyeccion_de_pagos(current_date, date '2027-12-31', null, null, true, false) p
--     join public.cuentas_por_pagar c on c.origen = 'orden' and c.orden_numero = p.orden_numero
--                                    and c.contrato_id = p.contrato_id and c.estado_pago = 'pagada'
--    where p.tipo = 'orden_sin_facturar';
