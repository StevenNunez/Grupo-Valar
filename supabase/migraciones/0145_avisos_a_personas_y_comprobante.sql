-- ════════════════════════════════════════════════════════════════════════════
-- 0145 — Avisos de pago a todos, comprobante de la nómina e IVA de la OC al contado
-- ════════════════════════════════════════════════════════════════════════════
--
-- CÓMO SE APLICA: Supabase → SQL Editor → pegar entero → Run. Idempotente.
-- Va después de la 0144.
--
-- Lo que pidió el usuario después de la primera nómina real (NP-0001, 04-12-2026):
--
--   1. Avisar también a las PERSONAS (la caja chica de Eduardo Barra, la
--      rendición de Esteban Miranda), no solo a los proveedores con ficha. El
--      correo de una persona vive en su cuenta bancaria: `cuentas_bancarias.correo`.
--      El aviso ya no se identifica por proveedor sino por `destinatario`
--      (el id del proveedor, o «RUT:12345678-9» para una persona).
--   2. Subir el comprobante del banco a la nómina: respaldos (`adjuntos`) con
--      tabla 'nominas_pago'.
--   3. La OC al contado se paga por su total CON EL IVA CALCULADO SOBRE EL
--      NETO, como la imprime la orden y la cobra el proveedor. La 0144 sumaba
--      el IVA línea por línea y a ECANOR le dio $942.658 en vez de $942.659.

begin;

-- ─── 1. El correo de una persona, en su cuenta ──────────────────────────────

alter table public.cuentas_bancarias add column if not exists correo text;
comment on column public.cuentas_bancarias.correo is
  'A dónde se le avisa el pago al titular. Sobre todo para personas (caja chica, reembolsos), que no tienen ficha de proveedor (0145).';

-- ─── 2. Avisos por destinatario ─────────────────────────────────────────────

alter table public.nominas_pago_avisos add column if not exists destinatario text;
update public.nominas_pago_avisos set destinatario = proveedor_id where destinatario is null;
alter table public.nominas_pago_avisos alter column destinatario set not null;
alter table public.nominas_pago_avisos alter column proveedor_id drop not null;
alter table public.nominas_pago_avisos add column if not exists nombre text;

drop index if exists public.nominas_pago_avisos_unico;
create unique index if not exists nominas_pago_avisos_destinatario_unico
  on public.nominas_pago_avisos (empresa_id, nomina_id, destinatario);

comment on column public.nominas_pago_avisos.destinatario is
  'A quién: el id del proveedor, o «RUT:12345678-9» para una persona sin ficha (0145). Uno por destinatario y nómina.';

-- ─── 3. El comprobante del banco, como respaldo de la nómina ───────────────
-- Desde la 0135, más 'nominas_pago'.

create or replace function public.ve_registro(tabla text, registro text)
returns boolean
language plpgsql
stable
set search_path = public
as $$
declare
  visto boolean;
begin
  if not (tabla = any (public.tablas_auditadas() || array[
    'egresos_oficina_central', 'ordenes_compra_proveedor', 'items_compra',
    'nominas_oficina_central',
    'recepciones', 'recepcion_items', 'factura_items', 'notas_credito', 'nota_credito_items',
    'finiquitos', 'garantias', 'arriendos', 'nominas_pago'
  ])) then
    return false;
  end if;
  execute format('select exists (select 1 from public.%I where id::text = $1)', tabla)
     into visto
    using registro;
  return visto;
end;
$$;

alter table public.adjuntos drop constraint if exists adjuntos_tabla_valida;
alter table public.adjuntos add constraint adjuntos_tabla_valida check (
  tabla in (
    'contratos', 'estados_pago', 'facturas', 'ordenes_compra', 'compras',
    'servicios', 'costos_personal', 'ordenes_compra_proveedor', 'items_compra',
    'proveedores', 'solped', 'cotizaciones', 'anexos', 'articulos',
    'nominas_oficina_central', 'recepciones', 'notas_credito', 'finiquitos', 'garantias',
    'arriendos', 'nominas_pago'
  )
);

-- ─── 4. Lo que falta pagar de una OC al contado (0144, IVA sobre el neto) ──

create or replace function public.orden_por_anticipar(p_empresa text, p_orden text)
returns bigint language sql stable set search_path = public as $$
  with lineas as (
    select coalesce(sum(round(a.vigente * a.precio_unitario)), 0)::bigint as neto,
           coalesce(sum(i.iva), 0) > 0 as afecta
      from public.items_compra i
      join public.items_avance a on a.empresa_id = i.empresa_id and a.id = i.id
     where i.empresa_id = p_empresa and i.orden_id = p_orden
  )
  select case
    when o.condiciones_pago is distinct from 'Contado' or o.estado not in ('emitida', 'parcial', 'recibida') then 0
    else greatest(
      -- Como la orden impresa y la factura: el IVA se calcula sobre el neto total.
      (select l.neto + case when l.afecta then round(l.neto * 0.19) else 0 end from lineas l)
      - coalesce((select sum(c.total - coalesce((select sum(n.neto + n.iva) from public.notas_credito n
                                                   where n.empresa_id = c.empresa_id and n.compra_id = c.id), 0))
                    from public.compras c
                   where c.empresa_id = o.empresa_id and c.orden_id = o.id and c.estado_pago <> 'anulada'), 0)
      - coalesce((select sum(a.monto - coalesce((select sum(pf.monto) from public.pagos_factura pf
                                                  where pf.empresa_id = a.empresa_id and pf.anticipo_id = a.id), 0))
                    from public.anticipos_orden a
                   where a.empresa_id = o.empresa_id and a.orden_id = o.id), 0),
      0)
  end::bigint
  from public.ordenes_compra_proveedor o
  where o.empresa_id = p_empresa and o.id = p_orden
$$;

-- ─── 5. Cuentas por pagar (0144, con la función de arriba) ──────────────────

create or replace view public.cuentas_por_pagar
with (security_invoker = true) as
with p as (
  select * from public.parametros_pago where id
),
nc as (
  select n.empresa_id, n.compra_id, sum(n.neto)::bigint as neto, sum(n.iva)::bigint as iva
    from public.notas_credito n
   group by n.empresa_id, n.compra_id
),
/* Cuánto de cada factura cobra cosas que no llegaron. Si una línea está en
   dos facturas, lo que falta se le carga a cada una hasta lo que cobró. */
retenido as (
  select fi.empresa_id, fi.compra_id,
         sum(round(least(fi.cantidad, a.sin_recibir) * a.precio_unitario))::bigint as sin_recibir
    from public.factura_items fi
    join public.items_avance a on a.empresa_id = fi.empresa_id and a.id = fi.item_id
   where a.sin_recibir > 0
   group by fi.empresa_id, fi.compra_id
),
/* La próxima cuota sin pagar de cada factura: la de fecha más cercana. */
proxima as (
  select distinct on (pf.empresa_id, pf.compra_id)
         pf.empresa_id, pf.compra_id, pf.monto, pf.numero
    from public.pagos_factura pf
   where pf.fecha_pago is null
   order by pf.empresa_id, pf.compra_id, pf.fecha_programada nulls last, pf.numero
),
cuotas as (
  select pf.empresa_id, pf.compra_id, count(*)::int as cuotas
    from public.pagos_factura pf
   group by pf.empresa_id, pf.compra_id
),
/* Lo anticipado a cada OC (0144) que todavía no se aplicó a una factura. */
anticipo as (
  select a.empresa_id, a.orden_id,
         sum(a.monto - coalesce(ap.aplicado, 0))::bigint as disponible,
         max(a.fecha_pago) as ultimo
    from public.anticipos_orden a
    left join (select empresa_id, anticipo_id, sum(monto) as aplicado
                 from public.pagos_factura where anticipo_id is not null
                group by empresa_id, anticipo_id) ap
      on ap.empresa_id = a.empresa_id and ap.anticipo_id = a.id
   group by a.empresa_id, a.orden_id
),
/* Lo facturado de cada OC, con IVA y neto de NC. */
facturado_oc as (
  select c.empresa_id, c.orden_id,
         sum(c.total - coalesce(nc.neto, 0) - coalesce(nc.iva, 0))::bigint as total
    from public.compras c
    left join nc on nc.empresa_id = c.empresa_id and nc.compra_id = c.id
   where c.orden_id is not null and c.estado_pago <> 'anulada'
   group by c.empresa_id, c.orden_id
),
lineas as (
  select
    'F:' || c.id as id,
    'factura'::text as origen,
    c.id as compra_id,
    c.orden_id,
    o.numero as orden_numero,
    c.contrato_id,
    ct.nombre as contrato,
    coalesce(c.proveedor_id, o.proveedor_id) as proveedor_id,
    coalesce(pr.razon_social, c.proveedor) as proveedor,
    pr.rut,
    coalesce(pr.estado_cuenta, 'por_validar') as estado_cuenta,
    pr.banco,
    pr.numero_cuenta,
    c.detalle,
    c.documento,
    c.fecha_factura,
    c.fecha as periodo,
    c.neto - coalesce(nc.neto, 0) as neto,
    c.iva - coalesce(nc.iva, 0) as iva,
    c.total - coalesce(nc.neto, 0) - coalesce(nc.iva, 0) as total,
    coalesce(nullif(pr.dias_credito, 0), (select plazo_pago_dias from p)) as plazo_dias,
    coalesce(c.fecha_vencimiento,
             c.fecha_factura + coalesce(nullif(pr.dias_credito, 0), (select plazo_pago_dias from p))::integer) as vencimiento,
    c.fecha_pago_programada,
    c.fecha_pago,
    c.estado_pago,
    case when c.documento is null then greatest(current_date - c.fecha, 0) end as dias_sin_facturar,
    coalesce(r.sin_recibir, 0)::bigint as sin_recibir,
    coalesce(nc.neto, 0)::bigint as nota_credito,
    c.pagado::bigint as pagado,
    coalesce(cu.cuotas, 0)::int as cuotas,
    px.monto::bigint as cuota_monto,
    px.numero::int as cuota_numero,
    null::text as servicio_id,
    null::bigint as por_anticipar
  from public.compras c
  join public.contratos ct on ct.empresa_id = c.empresa_id and ct.id = c.contrato_id
  left join public.ordenes_compra_proveedor o on o.empresa_id = c.empresa_id and o.id = c.orden_id
  left join public.proveedores pr on pr.empresa_id = c.empresa_id and pr.id = coalesce(c.proveedor_id, o.proveedor_id)
  left join nc on nc.empresa_id = c.empresa_id and nc.compra_id = c.id
  left join retenido r on r.empresa_id = c.empresa_id and r.compra_id = c.id
  left join proxima px on px.empresa_id = c.empresa_id and px.compra_id = c.id
  left join cuotas cu on cu.empresa_id = c.empresa_id and cu.compra_id = c.id
  where c.estado_pago <> 'pagada' or c.fecha_pago >= current_date - 60

  union all

  /* El saldo sin facturar de una OC. Si es al contado (0144), lo anticipado
     por la nómina se descuenta (en proporción neta) y, si cubre lo que falta,
     queda «pagada» sin factura. `por_anticipar` es lo que la nómina ofrece. */
  select
    'O:' || o.id,
    'orden'::text,
    null::text,
    o.id,
    o.numero,
    o.contrato_id,
    ct.nombre,
    o.proveedor_id,
    coalesce(pr.razon_social, o.proveedor),
    coalesce(pr.rut, o.rut_proveedor),
    coalesce(pr.estado_cuenta, 'por_validar'),
    pr.banco,
    pr.numero_cuenta,
    case when o.condiciones_pago = 'Contado' then 'Orden al contado sin facturar' else 'Saldo sin facturar de la orden' end,
    null::text,
    null::date,
    o.fecha_emision,
    r.neto - r.facturado,
    0::bigint,
    r.neto - r.facturado,
    coalesce(nullif(pr.dias_credito, 0), (select plazo_pago_dias from p)),
    null::date,
    null::date,
    case when x.por_anticipar = 0 and coalesce(an.disponible, 0) > 0 then an.ultimo end,
    case when x.por_anticipar = 0 and coalesce(an.disponible, 0) > 0 then 'pagada' else 'pendiente' end::text,
    greatest(current_date - o.fecha_emision, 0),
    0::bigint,
    0::bigint,
    least(r.neto - r.facturado,
          case when r.total > 0 then round(coalesce(an.disponible, 0)::numeric * r.neto / r.total) else 0 end)::bigint,
    0::int,
    null::bigint,
    null::int,
    null::text,
    x.por_anticipar
  from public.ordenes_compra_proveedor o
  join public.ordenes_proveedor_resumen r on r.id = o.id and r.contrato_id = o.contrato_id
  join public.contratos ct on ct.empresa_id = o.empresa_id and ct.id = o.contrato_id
  left join public.proveedores pr on pr.empresa_id = o.empresa_id and pr.id = o.proveedor_id
  left join anticipo an on an.empresa_id = o.empresa_id and an.orden_id = o.id
  left join facturado_oc f on f.empresa_id = o.empresa_id and f.orden_id = o.id
  cross join lateral (
    -- 0145: la misma cuenta que la guardia de la nómina, con el IVA sobre el neto.
    select case when o.condiciones_pago = 'Contado'
                then public.orden_por_anticipar(o.empresa_id, o.id)
           end as por_anticipar
  ) x
  where o.estado in ('emitida', 'parcial', 'recibida')
    and r.neto > r.facturado

  union all

  /* Servicios (0143). Se pagan enteros, por su líquido: con boleta de
     honorarios, el total menos la retención que se entera al SII. El plazo y el
     vencimiento son los del propio servicio (0072). */
  select
    'S:' || s.id,
    'servicio'::text,
    null::text,
    null::text,
    null::text,
    s.contrato_id,
    ct.nombre,
    s.proveedor_id,
    coalesce(pr.razon_social, s.contratista),
    pr.rut,
    coalesce(pr.estado_cuenta, 'por_validar'),
    pr.banco,
    pr.numero_cuenta,
    s.detalle,
    s.documento,
    s.fecha_factura,
    s.fecha,
    s.neto,
    s.iva,
    (s.total - s.retencion)::bigint,
    s.plazo_dias,  -- smallint, como la columna de la vista (no se le puede cambiar el tipo)
    coalesce(s.fecha_vencimiento, s.fecha_factura + s.plazo_dias::integer),
    null::date,
    s.fecha_pago,
    s.estado_pago,
    case when s.documento is null then greatest(current_date - s.fecha, 0) end,
    0::bigint,
    0::bigint,
    (case when s.estado_pago = 'pagada' then s.total - s.retencion else 0 end)::bigint,
    0::int,
    null::bigint,
    null::int,
    s.id,
    null::bigint
  from public.servicios s
  join public.contratos ct on ct.empresa_id = s.empresa_id and ct.id = s.contrato_id
  left join public.proveedores pr on pr.empresa_id = s.empresa_id and pr.id = s.proveedor_id
  where s.estado_pago <> 'pagada' or s.fecha_pago >= current_date - 60
)
select
  l.id, l.origen, l.compra_id, l.orden_id, l.orden_numero, l.contrato_id, l.contrato,
  l.proveedor_id, l.proveedor, l.rut, l.estado_cuenta, l.banco, l.numero_cuenta, l.detalle,
  l.documento, l.fecha_factura, l.periodo, l.neto, l.iva, l.total, l.plazo_dias, l.vencimiento,
  l.fecha_pago_programada, l.fecha_pago, l.estado_pago, l.dias_sin_facturar,
  (l.vencimiento - current_date) as dias_para_vencer,
  case
    when l.estado_pago = 'pagada'   then 'pagado'
    when l.estado_pago = 'retenida' then 'retenido'
    when l.estado_pago = 'anulada'  then 'anulado'
    when l.documento is null        then 'no_facturado'
    -- Cobra algo que no llegó: no se paga hasta que llegue o venga la NC.
    when l.sin_recibir > 0          then 'retenido'
    when l.vencimiento is null      then 'pendiente'
    when l.vencimiento < current_date then 'vencido'
    when l.vencimiento <= current_date + (select dias_alerta_vencimiento from p) then 'por_vencer'
    else 'pendiente'
  end as estado_documento,
  case
    when l.documento is not null then 'ok'
    when l.estado_pago = 'pagada' then 'pagado_sin_factura'
    when l.dias_sin_facturar > (select dias_maximos_sin_factura from p) then 'factura_atrasada'
    else 'falta_factura'
  end as alerta_documental,
  (l.documento is not null and l.estado_pago = 'pendiente' and l.sin_recibir = 0) as apto_para_pago,
  (date_trunc('week', l.fecha_pago_programada)::date) as semana_pago,
  l.sin_recibir,
  l.nota_credito,
  (l.sin_recibir > 0 and l.fecha_factura <= current_date - 5) as solicitar_nc,
  -- Nuevas (0097): cuotas
  l.pagado,
  /* Lo que falta pagar. Una factura pagada de una vez (sin cuotas) queda en 0. */
  case when l.estado_pago = 'pagada' then 0::bigint
       else greatest(l.total - l.pagado, 0)::bigint end as saldo,
  l.cuotas,
  l.cuota_monto,
  l.cuota_numero,
  -- Nueva (0143): el servicio, si la línea es uno.
  l.servicio_id,
  -- Nueva (0144): de una OC al contado, lo que falta pagar con IVA.
  l.por_anticipar
from lineas l;

comment on view public.cuentas_por_pagar is
  'Lo que se le debe a proveedores: facturas y compras, saldo sin facturar de las OC (las al contado, con lo anticipado, 0144) y servicios (0143), con vencimiento, estado y saldo.';
grant select on public.cuentas_por_pagar to authenticated;

-- ─── 6. Valar, NP-0001: lo que de verdad pagó el banco a ECANOR ─────────────
-- El banco procesó el archivo de la macro, que pagó $942.659 a la OC22-001250
-- (IVA sobre el neto). La plataforma lo había anotado en $942.658: sin esto,
-- cuando llegue la factura quedaría $1 por pagar. Solo si sigue igual.

do $$
begin
  perform set_config('nomina.rpc', 'si', true);
  update public.anticipos_orden set monto = 942659
   where empresa_id = 'valar' and orden_id = 'OCP-ZN86-001250' and nomina_id = 'NP-0001' and monto = 942658;
  if found then
    update public.nominas_pago_lineas set monto = 942659
     where empresa_id = 'valar' and nomina_id = 'NP-0001' and orden_id = 'OCP-ZN86-001250' and monto = 942658;
    update public.nominas_pago set total = total + 1
     where empresa_id = 'valar' and id = 'NP-0001' and total = 4372934;
    update public.nominas_pago_avisos set monto = 942659
     where empresa_id = 'valar' and nomina_id = 'NP-0001' and proveedor_id = 'PRV-0059' and monto = 942658;
  end if;
  perform set_config('nomina.rpc', '', true);
end;
$$;

notify pgrst, 'reload schema';

commit;

-- Comprobación:
--   select orden_numero, por_anticipar from public.cuentas_por_pagar where por_anticipar is not null;
--   (OC22-001133 del demo: 421.736)
