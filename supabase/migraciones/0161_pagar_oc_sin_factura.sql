-- ════════════════════════════════════════════════════════════════════════════
-- 0161 — Pagar una OC antes de su factura, y el plazo lo manda la OC
-- ════════════════════════════════════════════════════════════════════════════
--
-- CÓMO SE APLICA: Supabase → SQL Editor → pegar entero → Run. Idempotente.
-- Va después de la 0160.
--
-- Pedido del 14-12-2026. PREFABRICADOS DE HORMIGÓN DEL NORTE dio 15 días de
-- plazo y manda la factura DESPUÉS de que se le paga (hay más proveedores así).
-- La OC22-001234 quedó «Crédito 30 días», venció sin que nadie avisara y la
-- nómina no la ofrecía: solo las OC al contado se podían pagar sin factura.
--
--   1. `dias_de_condicion`: los días de «Contado» (0) o «Crédito N días» (N).
--      Se suma «Crédito 15 días» a la lista de la pantalla (sin CHECK en la base).
--   2. El plazo lo manda la OC: el vencimiento de su saldo sin facturar y de
--      sus facturas sale de la condición de la OC; la ficha del proveedor solo
--      cuando la OC no dice nada (medido el 14-12: cambian 10 OC y 1 factura).
--   3. Cualquier OC viva se puede pagar sin factura (anticipo, como en 0144).
--      La nómina ofrece las al contado siempre y las a crédito desde que están
--      por vencer (los días de alerta de Pagos) o vencidas. Cuando llega la
--      factura, el anticipo se le aplica solo y nace pagada.
--   4. Avisos: el recordatorio de 0115 usa el plazo de la OC y dice que se
--      puede pagar sin factura; y una alerta por correo nueva, `oc_vencida`,
--      UN resumen por empresa (eran 53 OC de 24 proveedores: un correo por
--      cada una llenaba la casilla), que se repite mientras quede alguna.
--   5. La OC22-001234 de Valar pasa a «Crédito 15 días».

begin;

-- ─── 1. Los días de una condición ───────────────────────────────────────────

create or replace function public.dias_de_condicion(p_condicion text)
returns integer language sql immutable as $$
  select case
    when p_condicion = 'Contado' then 0
    when p_condicion ~ '[0-9]+' then substring(p_condicion from '([0-9]+)')::integer
  end;
$$;

comment on function public.dias_de_condicion(text) is
  'Días de crédito de una condición de pago de OC: Contado = 0, «Crédito N días» = N, otra cosa = null (0161).';

-- ─── 3a. Lo que falta pagar de una OC: ya no solo al contado ────────────────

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
    -- 0161: cualquier OC viva, al contado o a crédito.
    when o.estado not in ('emitida', 'parcial', 'recibida') then 0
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

-- ─── 3b. La guardia: una OC a crédito también se paga sin factura ──────────

create or replace function public.nominas_pago_lineas_guardia()
returns trigger language plpgsql set search_path = public as $$
declare
  v_empresa text;
  v_nomina text;
  v_estado text;
  v_otra text;
  v_cuotas_abiertas int;
  v_servicio record;
  v_orden record;
  v_egreso record;
  v_falta bigint;
begin
  if tg_op = 'DELETE' then
    v_empresa := old.empresa_id; v_nomina := old.nomina_id;
  else
    v_empresa := new.empresa_id; v_nomina := new.nomina_id;
  end if;
  select estado into v_estado from public.nominas_pago where empresa_id = v_empresa and id = v_nomina;
  -- Sin nómina: se está borrando un borrador entero (cascada).
  if tg_op = 'DELETE' and v_estado is null then return old; end if;
  if v_estado is distinct from 'borrador' and coalesce(current_setting('nomina.rpc', true), '') <> 'si' then
    raise exception 'La nómina % no está en borrador.', v_nomina;
  end if;
  if tg_op = 'DELETE' then return old; end if;

  -- Lo ya pagado (o anulado) no se vuelve a pagar; un fondo se entrega una vez.
  if new.compra_id is not null and exists (
      select 1 from public.compras
       where empresa_id = new.empresa_id and id = new.compra_id and estado_pago in ('pagada', 'anulada')) then
    raise exception 'Esa factura ya está pagada o anulada.';
  end if;
  if new.fondo_id is not null and exists (
      select 1 from public.fondos_por_rendir
       where empresa_id = new.empresa_id and id = new.fondo_id and entregado_en is not null) then
    raise exception 'Ese fondo ya se entregó.';
  end if;

  -- Un servicio no tiene cuotas ni abonos: se paga entero, por su líquido.
  if new.servicio_id is not null then
    select estado_pago, total - retencion as liquido into v_servicio
      from public.servicios where empresa_id = new.empresa_id and id = new.servicio_id;
    if v_servicio.estado_pago in ('pagada', 'anulada') then
      raise exception 'Ese servicio ya está pagado o anulado.';
    end if;
    if new.monto <> v_servicio.liquido then
      raise exception 'Un servicio se paga entero: % y no %.', v_servicio.liquido, new.monto;
    end if;
  end if;

  -- Un egreso de Oficina Central, igual que un servicio: entero, por su líquido (0146).
  -- Pasado el borrador (nomina.rpc) no se revisa: al marcar pagada vale lo que procesó el banco.
  if new.egreso_oficina_id is not null and coalesce(current_setting('nomina.rpc', true), '') <> 'si' then
    select estado, (total - retencion)::bigint as liquido into v_egreso
      from public.egresos_oficina_central where empresa_id = new.empresa_id and id = new.egreso_oficina_id;
    if v_egreso.estado = 'pagado' then
      raise exception 'Ese egreso de Oficina Central ya está pagado.';
    end if;
    if new.monto <> v_egreso.liquido then
      raise exception 'Un egreso de Oficina Central se paga entero: % y no %.', v_egreso.liquido, new.monto;
    end if;
  end if;

  -- Una OC viva (al contado o, desde 0161, a crédito), hasta lo que falta de su total con IVA (0144).
  -- Pasado el borrador (nomina.rpc) ya no se revisa el monto: al marcar pagada
  -- lo que vale es lo que dice el archivo que procesó el banco.
  if new.orden_id is not null and coalesce(current_setting('nomina.rpc', true), '') <> 'si' then
    select numero, condiciones_pago, estado into v_orden
      from public.ordenes_compra_proveedor where empresa_id = new.empresa_id and id = new.orden_id;
    -- 0161: ya no solo al contado; una OC a crédito también se paga antes de su factura.
    if v_orden.estado not in ('emitida', 'parcial', 'recibida') then
      raise exception 'La orden % está %: no se paga.', v_orden.numero, v_orden.estado;
    end if;
    v_falta := public.orden_por_anticipar(new.empresa_id, new.orden_id);
    if new.monto > v_falta then
      raise exception 'De la orden % falta pagar % y no %.', v_orden.numero, v_falta, new.monto;
    end if;
  end if;

  if new.cuota_id is not null and not exists (
      select 1 from public.pagos_factura
       where empresa_id = new.empresa_id and id = new.cuota_id and compra_id = new.compra_id and fecha_pago is null) then
    raise exception 'Esa cuota no es de esta compra o ya está pagada.';
  end if;

  if new.compra_id is not null and new.cuota_id is null then
    select count(*) into v_cuotas_abiertas from public.pagos_factura
     where empresa_id = new.empresa_id and compra_id = new.compra_id and fecha_pago is null;
    if v_cuotas_abiertas > 0 then
      raise exception 'Esta factura tiene un plan de cuotas: elige qué cuota se paga.';
    end if;
  end if;

  select l.nomina_id into v_otra
    from public.nominas_pago_lineas l
    join public.nominas_pago n on n.empresa_id = l.empresa_id and n.id = l.nomina_id
   where l.empresa_id = new.empresa_id
     and l.id <> new.id
     and n.estado in ('borrador', 'generada')
     and (case when new.cuota_id is not null then l.cuota_id = new.cuota_id
               when new.compra_id is not null then l.compra_id = new.compra_id and l.cuota_id is null
               when new.servicio_id is not null then l.servicio_id = new.servicio_id
               when new.orden_id is not null then l.orden_id = new.orden_id
               when new.egreso_oficina_id is not null then l.egreso_oficina_id = new.egreso_oficina_id
               else l.fondo_id = new.fondo_id end)
   limit 1;
  if v_otra is not null then
    raise exception 'Este pago ya está en la nómina %.', v_otra;
  end if;
  return new;
end;
$$;

-- ─── 2 y 3c. Cuentas por pagar: plazo de la OC y qué ofrece la nómina ──────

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
    -- 0161: el plazo lo manda la OC; la ficha del proveedor, solo si la OC no dice nada.
    coalesce(public.dias_de_condicion(o.condiciones_pago), nullif(pr.dias_credito, 0), (select plazo_pago_dias from p), 30)::smallint as plazo_dias,
    coalesce(c.fecha_vencimiento,
             c.fecha_factura + coalesce(public.dias_de_condicion(o.condiciones_pago), nullif(pr.dias_credito, 0),
                                        (select plazo_pago_dias from p), 30)::integer) as vencimiento,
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
    null::bigint as por_anticipar,
    null::uuid as egreso_oficina_id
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

  /* El saldo sin facturar de una OC. Lo anticipado por la nómina (0144) se
     descuenta (en proporción neta) y, si cubre lo que falta, queda «pagada» sin
     factura. `por_anticipar` es lo que la nómina ofrece: al contado siempre; a
     crédito (0161), desde que el plazo de la OC está por vencer o vencido. */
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
    x.plazo,
    null::date,
    null::date,
    case when x.falta = 0 and coalesce(an.disponible, 0) > 0 then an.ultimo end,
    case when x.falta = 0 and coalesce(an.disponible, 0) > 0 then 'pagada' else 'pendiente' end::text,
    greatest(current_date - o.fecha_emision, 0),
    0::bigint,
    0::bigint,
    least(r.neto - r.facturado,
          case when r.total > 0 then round(coalesce(an.disponible, 0)::numeric * r.neto / r.total) else 0 end)::bigint,
    0::int,
    null::bigint,
    null::int,
    null::text,
    case when x.plazo = 0
           or o.fecha_emision + x.plazo <= current_date + coalesce((select dias_alerta_vencimiento from p), 7)
         then x.falta end,
    null::uuid
  from public.ordenes_compra_proveedor o
  join public.ordenes_proveedor_resumen r on r.id = o.id and r.contrato_id = o.contrato_id
  join public.contratos ct on ct.empresa_id = o.empresa_id and ct.id = o.contrato_id
  left join public.proveedores pr on pr.empresa_id = o.empresa_id and pr.id = o.proveedor_id
  left join anticipo an on an.empresa_id = o.empresa_id and an.orden_id = o.id
  left join facturado_oc f on f.empresa_id = o.empresa_id and f.orden_id = o.id
  cross join lateral (
    -- 0145: la misma cuenta que la guardia de la nómina, con el IVA sobre el neto.
    -- 0161: para toda OC, y el plazo es el de la OC (la ficha, si la OC no dice nada).
    select public.orden_por_anticipar(o.empresa_id, o.id) as falta,
           coalesce(public.dias_de_condicion(o.condiciones_pago), nullif(pr.dias_credito, 0),
                    (select plazo_pago_dias from p), 30)::smallint as plazo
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
    null::bigint,
    null::uuid
  from public.servicios s
  join public.contratos ct on ct.empresa_id = s.empresa_id and ct.id = s.contrato_id
  left join public.proveedores pr on pr.empresa_id = s.empresa_id and pr.id = s.proveedor_id
  where s.estado_pago <> 'pagada' or s.fecha_pago >= current_date - 60

  union all

  /* Egresos de Oficina Central (0146). Se pagan enteros, por su líquido, como
     un servicio. Son gastos al contado: vencen en su fecha. Sin proveedor del
     maestro (un reembolso), la nómina lo paga a la cuenta de una persona. */
  select
    'E:' || e.id::text,
    'oficina'::text,
    null::text,
    null::text,
    null::text,
    'OFICINA'::text,
    coalesce(ct.nombre, 'Oficina Central'),
    e.proveedor_id,
    coalesce(pr.razon_social, e.proveedor),
    pr.rut,
    coalesce(pr.estado_cuenta, 'por_validar'),
    pr.banco,
    pr.numero_cuenta,
    e.descripcion,
    e.documento,
    case when e.documento is not null then e.fecha end,
    e.fecha,
    e.neto::bigint,
    e.iva::bigint,
    (e.total - e.retencion)::bigint,
    0::smallint,
    e.fecha,
    null::date,
    e.fecha_pago,
    case when e.estado = 'pagado' then 'pagada' else 'pendiente' end::text,
    case when e.documento is null then greatest(current_date - e.fecha, 0) end,
    0::bigint,
    0::bigint,
    (case when e.estado = 'pagado' then e.total - e.retencion else 0 end)::bigint,
    0::int,
    null::bigint,
    null::int,
    null::text,
    null::bigint,
    e.id
  from public.egresos_oficina_central e
  left join public.contratos ct on ct.empresa_id = e.empresa_id and ct.id = 'OFICINA'
  left join public.proveedores pr on pr.empresa_id = e.empresa_id and pr.id = e.proveedor_id
  where e.estado = 'pendiente' or e.fecha_pago >= current_date - 60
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
  -- Nueva (0144): lo que la nómina ofrece pagar de una OC sin factura, con IVA (0161: también a crédito).
  l.por_anticipar,
  -- Nueva (0146): el egreso de Oficina Central, si la línea es uno.
  l.egreso_oficina_id
from lineas l;

comment on view public.cuentas_por_pagar is
  'Lo que se le debe a proveedores: facturas y compras, saldo sin facturar de las OC (con lo anticipado, 0144; plazo de la OC y pago sin factura, 0161), servicios (0143) y egresos de Oficina Central (0146), con vencimiento, estado y saldo.';
grant select on public.cuentas_por_pagar to authenticated;

-- ─── 4a. El recordatorio de 0115, con el plazo de la OC ───────────────────

create or replace function public.recordar_facturas_pendientes()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  ahora timestamp := now() at time zone 'America/Santiago';
  hoy date := (now() at time zone 'America/Santiago')::date;
  plazo_general integer;
  o record;
  p record;
  persona uuid;
  cuantas integer := 0;
  titulo text;
  cuerpo text;
  ejemplos text;
begin
  -- Solo de 8:00 a 20:00 de Chile.
  if extract(hour from ahora) < 8 or extract(hour from ahora) >= 20 then
    return 0;
  end if;

  select plazo_pago_dias into plazo_general from public.parametros_pago where id;
  plazo_general := coalesce(plazo_general, 30);

  create temp table if not exists _facturas_pendientes (
    persona uuid, empresa_id text, orden_id text, orden text, proveedor text,
    cobro date, atraso integer, saldo bigint
  ) on commit drop;
  truncate _facturas_pendientes;

  for o in
    select r.id, r.numero, r.contrato_id, r.proveedor, r.fecha_emision,
           r.neto - r.facturado as saldo,
           oc.empresa_id,
           oc.fecha_emision + coalesce(public.dias_de_condicion(oc.condiciones_pago), nullif(pr.dias_credito, 0), plazo_general) as cobro
      from public.ordenes_proveedor_resumen r
      join public.ordenes_compra_proveedor oc on oc.id = r.id
      left join public.proveedores pr on pr.empresa_id = oc.empresa_id and pr.id = oc.proveedor_id
     where r.estado in ('emitida', 'parcial', 'recibida')
       and r.neto > r.facturado
       and oc.fecha_emision + coalesce(public.dias_de_condicion(oc.condiciones_pago), nullif(pr.dias_credito, 0), plazo_general) <= hoy + 5
       -- 0161: la que ya se pagó entera sin factura no se recuerda como deuda.
       and public.orden_por_anticipar(oc.empresa_id, oc.id) > 0
  loop
    insert into _facturas_pendientes
    select quien, o.empresa_id, o.id, o.numero, o.proveedor, o.cobro, hoy - o.cobro, o.saldo
      from public.personas_con_permiso('ordenes.emitir', o.empresa_id, o.contrato_id) as quien;
  end loop;

  for p in
    select persona, empresa_id,
           count(*)::int as ordenes,
           count(*) filter (where atraso > 0)::int as vencidas,
           coalesce(sum(saldo), 0)::bigint as saldo,
           max(atraso) as peor
      from _facturas_pendientes
     group by persona, empresa_id
  loop
    -- Un resumen cada 2 días como máximo por persona.
    continue when exists (
      select 1 from public.notificaciones n
       where n.usuario_id = p.persona and n.tipo = 'facturas.pendientes'
         and n.creado_en > now() - interval '2 days');

    titulo := case
      when p.vencidas > 0 then p.vencidas || ' orden' || case when p.vencidas = 1 then '' else 'es' end
             || ' de compra sin factura ya ' || case when p.vencidas = 1 then 'pasó' else 'pasaron' end || ' su plazo'
      else p.ordenes || ' orden' || case when p.ordenes = 1 then '' else 'es' end
             || ' de compra por cumplir el plazo sin factura'
    end;

    select string_agg(orden || ' ' || left(coalesce(proveedor, ''), 24)
                      || case when atraso > 0 then ' (' || atraso || ' d de atraso)'
                              else ' (cobra el ' || to_char(cobro, 'DD-MM') || ')' end,
                      ' · ' order by atraso desc)
      into ejemplos
      from (select * from _facturas_pendientes f
             where f.persona = p.persona and f.empresa_id = p.empresa_id
             order by atraso desc limit 3) top3;

    cuerpo := ejemplos
      || case when p.ordenes > 3 then ' · y ' || (p.ordenes - 3) || ' más' else '' end
      || ' · saldo sin facturar $' || replace(to_char(p.saldo, 'FM999G999G999G999'), ',', '.')
      || '. Pídele la factura al proveedor y cárgala en Pagos. Si factura después del pago, págala sin factura desde la nómina.';

    perform public.avisar_a(
      array[p.persona], p.empresa_id, 'facturas.pendientes', titulo, cuerpo,
      '/abastecimiento/pagos/', 'facturas-pendientes', p.peor >= 30);
    cuantas := cuantas + 1;
  end loop;

  return cuantas;
end $$;

-- ─── 4b. La alerta por correo de OC vencidas sin factura ──────────────────

alter table public.alertas_correo drop constraint if exists alertas_correo_tipo_check;
alter table public.alertas_correo add constraint alertas_correo_tipo_check
  check (tipo in ('caja_chica', 'oc_estimada', 'arriendo', 'oc_vencida'));

create or replace function public.alertas_vigentes()
returns table (
  empresa_id text,
  clave text,
  tipo text,
  referencia text,
  titulo text,
  detalle text,
  url text,
  para text[]
)
language sql
stable
security definer
set search_path = public
as $$
  with admins as (
    select p.empresa_id, array_agg(distinct u.email::text) as correos
      from public.perfiles p
      join auth.users u on u.id = p.id
     where p.acceso_general = 'administrador' and u.email is not null
     group by p.empresa_id
  ),
  casos as (
    /* Caja chica por agotarse */
    select f.empresa_id,
           'caja_chica:' || f.id as clave,
           'caja_chica' as tipo,
           f.id as referencia,
           format('%s de %s se está agotando', f.concepto, f.persona_nombre) as titulo,
           format('Le quedan %s de los %s entregados (%s). El aviso salta bajo el %s %%. Repónlo o ciérralo en Pagos › Fondos por rendir.',
                  public.pesos_cl(greatest(f.saldo, 0)), public.pesos_cl(f.monto), f.id, f.aviso_pct) as detalle,
           '/abastecimiento/pagos/fondos/' as url,
           u.email::text as responsable
      from public.fondos_por_rendir_saldo f
      left join auth.users u on u.id = f.creado_por
     where f.por_agotarse

    union all

    /* OC de valor estimado: terminó su período y falta el estado de pago final */
    select e.empresa_id,
           'oc_estimada:' || e.id,
           'oc_estimada',
           e.id,
           format('Falta liquidar la OC %s con el estado de pago final', e.numero),
           format('%s · %s · período hasta el %s · estimado %s neto. Liquídala con el EDP del proveedor (lo usado de verdad): si fue menos, se cierra lo que sobra; si fue más, se agrega el mayor uso.',
                  e.proveedor, e.contrato_id, to_char(e.hasta, 'DD-MM-YYYY'), public.pesos_cl(e.estimado)),
           '/abastecimiento/ordenes/',
           nullif(btrim(o.emisor_correo), '')
      from public.ordenes_estimadas e
      join public.ordenes_compra_proveedor o on o.empresa_id = e.empresa_id and o.id = e.id
     where e.situacion = 'por_liquidar'

    union all

    /* Arriendos por renovar o sin OC al día (como estadoDe en lib/arriendos.ts) */
    select a.empresa_id,
           'arriendo:' || a.id || ':' || e.estado,
           'arriendo',
           a.id,
           case e.estado
             when 'por_renovar' then format('El arriendo de %s se cubre hasta el %s', a.descripcion, to_char(r.hasta, 'DD-MM-YYYY'))
             else format('El arriendo de %s está sin OC desde el %s', a.descripcion, to_char(r.hasta, 'DD-MM-YYYY'))
           end,
           format('%s · %s%s. Enlaza la OC (o el pago) del período siguiente, o registra la devolución si ya no se usa.',
                  a.proveedor, a.contrato_id, case when a.identificador is not null then ' · ' || a.identificador else '' end),
           '/abastecimiento/arriendos/',
           u.email::text
      from public.arriendos a
      cross join lateral (
        select max(x.hasta) as hasta from public.arriendo_respaldos x
         where x.empresa_id = a.empresa_id and x.arriendo_id = a.id
      ) r
      cross join lateral (
        select case when r.hasta < current_date then 'sin_oc' else 'por_renovar' end as estado
      ) e
      left join auth.users u on u.id = a.creado_por
     where a.devuelto_el is null and r.hasta is not null and r.hasta - current_date <= 7

    union all

    /* OC vencidas sin factura (0161): UN resumen por empresa, con las más
       atrasadas. Vencida = emisión + días de la condición de la OC (la ficha
       del proveedor si la OC no dice nada). Sale cuando llega la factura o se
       paga entera sin factura. */
    select v.empresa_id,
           'oc_vencida:resumen',
           'oc_vencida',
           'resumen',
           format('%s %s de compra %s sin factura', v.n,
                  case when v.n = 1 then 'orden' else 'órdenes' end,
                  case when v.n = 1 then 'vencida' else 'vencidas' end),
           format('Saldo sin facturar %s neto. Las más atrasadas: %s. Pídele la factura al proveedor; si factura después del pago, págala sin factura desde la nómina (queda como anticipo y la factura nace pagada).',
                  public.pesos_cl(v.neto), v.top),
           '/abastecimiento/pagos/',
           null::text
      from (
        select o.empresa_id,
               count(*)::int as n,
               sum(o.saldo)::bigint as neto,
               array_to_string((array_agg(format('%s %s (%s, %s d)', o.numero, left(o.proveedor, 30), public.pesos_cl(o.saldo), o.atraso)
                                          order by o.atraso desc))[1:5], ' · ') as top
          from (
            select oc.empresa_id, oc.numero, coalesce(pr.razon_social, oc.proveedor) as proveedor,
                   (r.neto - r.facturado) as saldo,
                   current_date - (oc.fecha_emision + coalesce(public.dias_de_condicion(oc.condiciones_pago),
                                                               nullif(pr.dias_credito, 0), 30)) as atraso
              from public.ordenes_compra_proveedor oc
              join public.ordenes_proveedor_resumen r on r.id = oc.id and r.contrato_id = oc.contrato_id
              left join public.proveedores pr on pr.empresa_id = oc.empresa_id and pr.id = oc.proveedor_id
             where oc.estado in ('emitida', 'parcial', 'recibida')
               and r.neto > r.facturado
               and public.orden_por_anticipar(oc.empresa_id, oc.id) > 0
          ) o
         where o.atraso > 0
         group by o.empresa_id
      ) v
  )
  select c.empresa_id, c.clave, c.tipo, c.referencia, c.titulo, c.detalle, c.url,
         array(select distinct x from unnest(array_remove(array[c.responsable], null) || coalesce(ad.correos, '{}')) x
                where x is not null and x <> '') as para
    from casos c
    left join admins ad on ad.empresa_id = c.empresa_id;
$$;

revoke all on function public.alertas_vigentes() from public, anon, authenticated;
grant execute on function public.alertas_vigentes() to service_role;

-- ─── 5. La OC de Prefabricados de Hormigón del Norte: 15 días ───────────────

update public.ordenes_compra_proveedor
   set condiciones_pago = 'Crédito 15 días'
 where empresa_id = 'valar' and numero = 'OC22-001234' and condiciones_pago is distinct from 'Crédito 15 días';

notify pgrst, 'reload schema';

commit;

-- Comprobación:
--   select numero, condiciones_pago, public.dias_de_condicion(condiciones_pago) from public.ordenes_compra_proveedor where numero = 'OC22-001234';
--   select orden_numero, proveedor, plazo_dias, dias_sin_facturar, por_anticipar from public.cuentas_por_pagar where origen = 'orden' and por_anticipar > 0 order by dias_sin_facturar desc;
