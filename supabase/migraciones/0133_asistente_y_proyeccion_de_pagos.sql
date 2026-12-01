-- ============================================================================
-- 0133 — Asistente de la plataforma y proyección de pagos a proveedores
--
-- CÓMO SE APLICA: Supabase → SQL Editor del proyecto GRUPO VALAR → pegar
-- entero → Run. Idempotente. Va después de la 0132.
--
-- POR QUÉ. Se suma un asistente (Claude) que responde preguntas sobre los
-- datos de la plataforma. Para probarlo y medir su gasto, al principio lo usa
-- solo Soporte; después se va dando persona por persona.
--
-- QUÉ HACE.
--   1. `asistente_acceso`: quién puede usar el asistente. Lo da y lo quita
--      solo Soporte. Nace con las cuentas de Soporte adentro.
--   2. `asistente_uso`: una fila por pregunta, con los tokens que gastó, para
--      saber cuánto cuesta antes de abrirlo a más gente.
--   3. `proyeccion_de_pagos(...)`: lo que se va a pagar a proveedores en un
--      período, a partir de las órdenes de compra (facturas, cuotas y el saldo
--      todavía sin facturar). Es la primera pregunta que se le hizo:
--      «¿cuánto pago en diciembre por las OC de octubre y noviembre?».
--
-- El asistente lee con el token de la persona: todo pasa por las mismas
-- políticas RLS que la pantalla. No escribe nada en las tablas del negocio.
-- ============================================================================

-- ─── 1. Quién usa el asistente ──────────────────────────────────────────────

create table if not exists public.asistente_acceso (
  usuario_id uuid primary key references auth.users (id) on delete cascade,
  otorgado_por uuid references auth.users (id) on delete set null,
  creado_en timestamptz not null default now()
);

comment on table public.asistente_acceso is
  'Personas que pueden usar el asistente (0133). Lo administra Soporte.';

alter table public.asistente_acceso enable row level security;

drop policy if exists asistente_acceso_ver on public.asistente_acceso;
create policy asistente_acceso_ver on public.asistente_acceso
  for select to authenticated
  using (usuario_id = (select auth.uid()) or (select public.cruza_empresas()));

drop policy if exists asistente_acceso_dar on public.asistente_acceso;
create policy asistente_acceso_dar on public.asistente_acceso
  for insert to authenticated
  with check ((select public.cruza_empresas()));

drop policy if exists asistente_acceso_quitar on public.asistente_acceso;
create policy asistente_acceso_quitar on public.asistente_acceso
  for delete to authenticated
  using ((select public.cruza_empresas()));

grant select, insert, delete on public.asistente_acceso to authenticated;

-- De partida: las cuentas de Soporte.
insert into public.asistente_acceso (usuario_id)
select p.id from public.perfiles p where p.acceso_general = 'soporte'
on conflict do nothing;

create or replace function public.puede_usar_asistente()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.asistente_acceso a where a.usuario_id = auth.uid());
$$;

revoke all on function public.puede_usar_asistente() from public;
grant execute on function public.puede_usar_asistente() to authenticated;

-- ─── 2. Lo que gasta ────────────────────────────────────────────────────────

create table if not exists public.asistente_uso (
  id uuid primary key default gen_random_uuid(),
  empresa_id text not null default public.empresa_actual() references public.empresas (id),
  usuario_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  pregunta text not null check (char_length(pregunta) <= 500),
  modelo text not null,
  tokens_entrada integer not null default 0,
  tokens_salida integer not null default 0,
  tokens_cache_lectura integer not null default 0,
  tokens_cache_escritura integer not null default 0,
  herramientas smallint not null default 0,
  /* Lo que costó en dólares según la tarifa vigente al momento. */
  costo_usd numeric(10, 5) not null default 0,
  creado_en timestamptz not null default now()
);

comment on table public.asistente_uso is
  'Una fila por pregunta al asistente, con los tokens que gastó (0133).';

create index if not exists asistente_uso_fecha_idx on public.asistente_uso (creado_en desc);

alter table public.asistente_uso enable row level security;

drop policy if exists asistente_uso_ver on public.asistente_uso;
create policy asistente_uso_ver on public.asistente_uso
  for select to authenticated
  using (usuario_id = (select auth.uid()) or (select public.cruza_empresas()));

drop policy if exists asistente_uso_anotar on public.asistente_uso;
create policy asistente_uso_anotar on public.asistente_uso
  for insert to authenticated
  with check (usuario_id = (select auth.uid()) and (select public.puede_usar_asistente()));

grant select, insert on public.asistente_uso to authenticated;

-- ─── 3. Proyección de pagos a proveedores ───────────────────────────────────
--
-- Una fila por cada cosa que se paga (o ya se pagó) en el período:
--   · 'factura'            factura de OC sin cuotas: su saldo, en su vencimiento
--                          (el mismo que muestra Pagos: fecha de vencimiento de
--                          la factura, o fecha de factura + días de crédito).
--   · 'cuota'              cuota de una factura en cuotas: en su fecha
--                          programada (o el vencimiento si no tiene).
--   · 'resto_cuotas'       lo que queda de una factura en cuotas que ninguna
--                          cuota cubre.
--   · 'orden_sin_facturar' lo que la OC todavía no factura, con IVA, en una
--                          fecha ESTIMADA = emisión + días de crédito (la misma
--                          regla del aviso de la 0115). Es la parte menos
--                          segura: el plazo real corre desde la factura.
-- `estado`: 'por_pagar', 'retenido' (cobra algo no recibido), 'sin_facturar',
-- 'pagado' (ya pagado dentro del período). `atrasado` = vencía antes del
-- período y sigue sin pagar: plata que también sale, pero no «vence» en él.
--
-- Filtro por emisión de la OC (p_emision_desde/hasta, opcionales). Las compras
-- sin OC entran solo si p_incluir_sin_orden.
-- Security invoker: cada uno ve lo que le dejan ver sus políticas.

drop function if exists public.proyeccion_de_pagos(date, date, date, date, boolean);

create function public.proyeccion_de_pagos(
  p_desde date,
  p_hasta date,
  p_emision_desde date default null,
  p_emision_hasta date default null,
  p_incluir_sin_orden boolean default false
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
  plazo_dias integer
)
language sql
stable
security invoker
set search_path = public
as $$
  with base as (
    select c.*, o.fecha_emision as emision
      from public.cuentas_por_pagar c
      left join public.ordenes_compra_proveedor o on o.id = c.orden_id and o.contrato_id = c.contrato_id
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
           b.proveedor, b.rut, b.contrato_id, b.contrato, b.plazo_dias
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
           b.proveedor, b.rut, b.contrato_id, b.contrato, b.plazo_dias
      from base b
      join public.pagos_factura pf on pf.compra_id = b.compra_id
     where b.origen = 'factura' and b.cuotas > 0

    union all
    -- Lo que ninguna cuota cubre
    select 'resto_cuotas', 'por_pagar', b.vencimiento, false,
           (b.saldo - coalesce((select sum(pf.monto) from public.pagos_factura pf
                                where pf.compra_id = b.compra_id and pf.fecha_pago is null), 0))::bigint,
           b.orden_numero, b.emision, b.documento, null,
           b.proveedor, b.rut, b.contrato_id, b.contrato, b.plazo_dias
      from base b
     where b.origen = 'factura' and b.cuotas > 0 and b.estado_pago <> 'pagada'

    union all
    -- Saldo de la OC sin facturar, con IVA
    select 'orden_sin_facturar', 'sin_facturar',
           b.periodo + b.plazo_dias, true,
           case when r.neto > 0 then round(r.total::numeric * b.neto / r.neto)::bigint else b.neto end,
           b.orden_numero, b.emision, null, null,
           b.proveedor, b.rut, b.contrato_id, b.contrato, b.plazo_dias
      from base b
      join public.ordenes_proveedor_resumen r on r.id = b.orden_id and r.contrato_id = b.contrato_id
     where b.origen = 'orden'
  )
  select f.tipo, f.estado,
         (f.estado <> 'pagado' and f.fecha < p_desde) as atrasado,
         f.fecha, f.fecha_estimada, f.monto::bigint,
         f.orden_numero, f.emision, f.documento, f.cuota,
         f.proveedor, f.rut, f.contrato_id, f.contrato, f.plazo_dias
    from filas f
   where f.monto > 0
     and (
       f.fecha between p_desde and p_hasta
       or (f.estado <> 'pagado' and f.fecha < p_desde)
     )
   order by f.fecha, f.proveedor;
$$;

comment on function public.proyeccion_de_pagos(date, date, date, date, boolean) is
  'Lo que se paga a proveedores en un período a partir de las OC: facturas, cuotas y saldo sin facturar (fecha estimada). 0133.';

grant execute on function public.proyeccion_de_pagos(date, date, date, date, boolean) to authenticated;

notify pgrst, 'reload schema';

-- Comprobación:
--   select * from public.asistente_acceso;
--   select tipo, estado, atrasado, sum(monto) from public.proyeccion_de_pagos(
--     '2026-12-01', '2026-12-31', '2026-10-01', '2026-11-30') group by 1, 2, 3;
