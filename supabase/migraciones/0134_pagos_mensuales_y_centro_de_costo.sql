-- ════════════════════════════════════════════════════════════════════════════
-- 0134 — Pagos mensuales y centro de costo en la proyección de pagos
-- ════════════════════════════════════════════════════════════════════════════
--
-- Pedido del 01-12-2026. La proyección de diciembre (0133) solo veía lo que
-- nace de una OC o de una factura. Hay pagos que se repiten todos los meses y
-- no pasan por ahí: el arriendo de las torres (Schwager), el arriendo de la
-- oficina, internet (GTD), el correo (Google). Había que dictárselos a mano al
-- asistente cada vez.
--
--   · `pagos_mensuales`: proveedor, monto, día del mes, contrato (o anexo) y
--     vigencia. Se ven y se editan en Pagos → «Pagos mensuales».
--   · `proyeccion_de_pagos` los suma como filas 'mensual' (fecha estimada),
--     solo desde hoy en adelante: lo de días ya pasados no se inventa.
--   · Y entrega el CENTRO DE COSTO: el anexo cuando la compra o la OC tiene
--     uno (Carpas es un anexo de Misceláneos), si no, el contrato. Ver
--     Misceláneos con $20 M asustaba: $14,7 M eran de Carpas.
--
-- `proyeccion_de_pagos` se reescribe desde su última definición (0133).

begin;

-- ─── 1. La tabla ────────────────────────────────────────────────────────────

create table if not exists public.pagos_mensuales (
  empresa_id text not null default public.empresa_actual() references public.empresas (id),
  id text not null default ('PM-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))),
  contrato_id text not null,
  anexo_id text,
  proveedor_id text,
  -- Como se le conoce; se llena solo al elegir la ficha.
  proveedor text not null check (btrim(proveedor) <> ''),
  concepto text not null check (btrim(concepto) <> ''),
  -- Con IVA: es lo que sale de la cuenta.
  monto bigint not null check (monto > 0),
  -- Si el mes es más corto (31 en febrero), cae el último día.
  dia_pago smallint not null check (dia_pago between 1 and 31),
  desde date not null default current_date,
  -- Nulo = sin término. Sirve también para un pago extra de un solo mes.
  hasta date check (hasta is null or hasta >= desde),
  activo boolean not null default true,
  observaciones text,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  creado_por uuid references auth.users (id) on delete set null,
  actualizado_por uuid references auth.users (id) on delete set null,
  primary key (empresa_id, id),
  constraint pagos_mensuales_contrato_fkey foreign key (empresa_id, contrato_id)
    references public.contratos (empresa_id, id) on delete restrict,
  constraint pagos_mensuales_anexo_fkey foreign key (empresa_id, anexo_id)
    references public.anexos (empresa_id, id) on delete set null (anexo_id),
  constraint pagos_mensuales_proveedor_fkey foreign key (empresa_id, proveedor_id)
    references public.proveedores (empresa_id, id) on delete set null (proveedor_id)
);

comment on table public.pagos_mensuales is
  'Pagos fijos que se repiten cada mes (arriendos, servicios). La proyección de pagos los suma con fecha estimada (0134).';

drop trigger if exists pagos_mensuales_actualizado on public.pagos_mensuales;
create trigger pagos_mensuales_actualizado before update on public.pagos_mensuales
  for each row execute function public.tocar_actualizado_en();
drop trigger if exists pagos_mensuales_autoria on public.pagos_mensuales;
create trigger pagos_mensuales_autoria before insert or update on public.pagos_mensuales
  for each row execute function public.marcar_autoria();
drop trigger if exists pagos_mensuales_auditoria on public.pagos_mensuales;
create trigger pagos_mensuales_auditoria after insert or update or delete on public.pagos_mensuales
  for each row execute function public.registrar_auditoria();

alter table public.pagos_mensuales enable row level security;

-- Lo ve quien ve Pagos; lo cambia quien programa pagos. Preguntado una vez por consulta (0125).
drop policy if exists "mensuales: lee" on public.pagos_mensuales;
create policy "mensuales: lee" on public.pagos_mensuales for select to authenticated
  using (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('pagos.ver')));
drop policy if exists "mensuales: crea" on public.pagos_mensuales;
create policy "mensuales: crea" on public.pagos_mensuales for insert to authenticated
  with check (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('pagos.programar')));
drop policy if exists "mensuales: modifica" on public.pagos_mensuales;
create policy "mensuales: modifica" on public.pagos_mensuales for update to authenticated
  using (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('pagos.programar')))
  with check (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('pagos.programar')));
drop policy if exists "mensuales: elimina" on public.pagos_mensuales;
create policy "mensuales: elimina" on public.pagos_mensuales for delete to authenticated
  using (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('pagos.programar')));

grant select, insert, update, delete on public.pagos_mensuales to authenticated;

-- ─── 2. Los que confirmó el usuario (01-12-2026), solo en Valar ─────────────
-- GTD: en diciembre se pagan octubre y noviembre; el mes atrasado va como un
-- pago extra que vale solo para diciembre.

insert into public.pagos_mensuales (empresa_id, id, contrato_id, proveedor_id, proveedor, concepto, monto, dia_pago, desde, hasta, observaciones)
select v.* from (values
  ('valar', 'PM-SCHWAGER', '95000011502', 'PRV-0079', 'SCHWAGER POWERTECH SPA', 'Arriendo torres de iluminación (2 facturas al mes)', 15160434::bigint, 17::smallint, date '2026-12-01', null::date,
   'Se pagan con ~5 meses de desfase: mayo en octubre, junio en noviembre; en diciembre, julio.'),
  ('valar', 'PM-ARRIENDO-OFICINA', 'OFICINA', null, 'Paulina González Quiroga', 'Arriendo Oficina Central', 2415000, 2, date '2026-12-01', null, null),
  ('valar', 'PM-GOOGLE', 'OFICINA', null, 'Google', 'Correo (Google Workspace)', 411438, 2, date '2026-12-01', null, null),
  ('valar', 'PM-GTD', 'OFICINA', 'PRV-0027', 'Gtd Teleductos S.a', 'Internet (2 facturas al mes)', 686500, 17, date '2026-12-01', null, 'Monto aproximado: ~$373.500 + ~$313.000.'),
  ('valar', 'PM-GTD-OCTUBRE', 'OFICINA', 'PRV-0027', 'Gtd Teleductos S.a', 'Internet de octubre (atrasado)', 686500, 17, date '2026-12-01', date '2026-12-31', 'Pago extra de un solo mes.'),
  ('valar', 'PM-TRIPLEZETA', '9500013862', 'PRV-0046', 'Sociedad de Inversiones Triple Zeta Limitada', 'Servicio mensual', 185659, 17, date '2026-12-01', null, null)
) as v(empresa_id, id, contrato_id, proveedor_id, proveedor, concepto, monto, dia_pago, desde, hasta, observaciones)
where exists (select 1 from public.empresas e where e.id = 'valar')
  and exists (select 1 from public.proveedores p where p.empresa_id = 'valar' and p.id = 'PRV-0079')
on conflict (empresa_id, id) do nothing;

-- ─── 3. La proyección, con centro de costo y pagos mensuales ────────────────
-- Igual que la 0133 más:
--   · tipo 'mensual': un pago mensual en cada mes del período, desde hoy.
--   · columnas nuevas al final: anexo_id y centro_costo (nombre del anexo o
--     del contrato).
--   · p_incluir_mensuales (por defecto sí). El filtro por emisión de OC no
--     los toca: no vienen de una OC.

drop function if exists public.proyeccion_de_pagos(date, date, date, date, boolean);
drop function if exists public.proyeccion_de_pagos(date, date, date, date, boolean, boolean);

create function public.proyeccion_de_pagos(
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
           case when r.neto > 0 then round(r.total::numeric * b.neto / r.neto)::bigint else b.neto end,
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
  'Lo que se paga a proveedores en un período: facturas, cuotas, saldo sin facturar de las OC (fecha estimada) y pagos mensuales, con centro de costo (anexo o contrato). 0133 + 0134.';

grant execute on function public.proyeccion_de_pagos(date, date, date, date, boolean, boolean) to authenticated;

notify pgrst, 'reload schema';

commit;

-- Comprobación:
--   select * from public.pagos_mensuales;
--   select centro_costo, tipo, atrasado, sum(monto) from public.proyeccion_de_pagos(
--     '2026-12-01', '2026-12-31', '2026-10-01', '2026-11-30') group by 1, 2, 3 order by 1;
