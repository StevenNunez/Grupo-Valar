-- ════════════════════════════════════════════════════════════════════════════
-- 0143 — Los servicios se pagan por la nómina
-- ════════════════════════════════════════════════════════════════════════════
--
-- CÓMO SE APLICA: Supabase → SQL Editor → pegar entero → Run. Idempotente.
-- Va después de la 0142.
--
-- Pedido del 04-12-2026, armando la primera nómina real. Lo cargado en
-- Egresos → Servicios (los EDP de Schwager por las torres, la boleta de un
-- prestador) no aparecía en «Agregar pagos»: la vista `cuentas_por_pagar` solo
-- unía compras y órdenes, y una línea de nómina solo podía pagar una compra o
-- un fondo por rendir.
--
--   1. `servicios.proveedor_id`: el servicio se enlaza al maestro de
--      proveedores, igual que una compra. De ahí salen la cuenta bancaria que
--      sugiere la nómina y el aviso de pago. El texto `contratista` se queda:
--      es lo que dice el documento. Los servicios que ya existen se enlazan
--      solos cuando el nombre calza con UN solo proveedor (sin tildes, sin
--      espacios y sin «SpA», «Ltda.», etc.); los demás se eligen en pantalla.
--   2. `nominas_pago_lineas.servicio_id`: una línea paga una compra (o su
--      cuota), un servicio o un fondo por rendir; exactamente una cosa.
--   3. La guardia de las líneas (partiendo de la 0138): un servicio pagado o
--      anulado no entra; tampoco uno que ya está en otra nómina viva. Un
--      servicio no tiene cuotas: se paga entero, por su líquido (total menos
--      la retención de una boleta de honorarios).
--   4. `marcar_nomina_pagada` (partiendo de la 0137): el servicio queda
--      pagado con la fecha de la nómina.
--   5. `cuentas_por_pagar` (partiendo de la 0097) suma los servicios con
--      origen 'servicio' y una columna nueva al final, `servicio_id`. Con eso
--      aparecen también en Pagos y en el flujo por proveedor. La proyección de
--      pagos (0134) NO cambia: filtra por origen y los servicios recurrentes ya
--      entran como pagos mensuales; sumarlos los contaría dos veces.

begin;

-- ─── 1. El servicio, enlazado al maestro de proveedores ─────────────────────

alter table public.servicios add column if not exists proveedor_id text;

alter table public.servicios drop constraint if exists servicios_proveedor_fkey;
alter table public.servicios add constraint servicios_proveedor_fkey foreign key (empresa_id, proveedor_id)
  references public.proveedores (empresa_id, id) on delete set null (proveedor_id);

create index if not exists servicios_proveedor_idx
  on public.servicios (empresa_id, proveedor_id) where proveedor_id is not null;

comment on column public.servicios.proveedor_id is
  'El proveedor del maestro (Abastecimiento). De ahí salen la cuenta para la nómina y el aviso de pago. `contratista` es lo que dice el documento (0143).';

-- Un nombre comparable: minúsculas, sin tildes, solo letras y números, sin la
-- forma jurídica del final. «SCHWAGER POWER TECH SPA» = «Schwager PowerTech».
create or replace function pg_temp.nombre_comparable(t text)
returns text language sql immutable as $$
  select regexp_replace(
           regexp_replace(
             translate(lower(coalesce(t, '')), 'áéíóúüñàèìòù', 'aeiouunaeiou'),
             '[^a-z0-9]', '', 'g'),
           '(spa|ltda|limitada|eirl|sa)$', '')
$$;

with candidatos as (
  select s.empresa_id, s.id as servicio_id, p.id as proveedor_id,
         count(*) over (partition by s.empresa_id, s.id) as calces
    from public.servicios s
    join public.proveedores p
      on p.empresa_id = s.empresa_id
     and pg_temp.nombre_comparable(s.contratista) <> ''
     and pg_temp.nombre_comparable(s.contratista) in (pg_temp.nombre_comparable(p.razon_social),
                                                     pg_temp.nombre_comparable(p.nombre_fantasia))
   where s.proveedor_id is null
)
update public.servicios s
   set proveedor_id = c.proveedor_id
  from candidatos c
 where c.calces = 1
   and s.empresa_id = c.empresa_id
   and s.id = c.servicio_id;

-- ─── 2. La línea de nómina puede pagar un servicio ──────────────────────────

alter table public.nominas_pago_lineas add column if not exists servicio_id text;

alter table public.nominas_pago_lineas drop constraint if exists nominas_pago_lineas_servicio_fkey;
alter table public.nominas_pago_lineas add constraint nominas_pago_lineas_servicio_fkey foreign key (empresa_id, servicio_id)
  references public.servicios (empresa_id, id) on delete restrict;

create index if not exists nominas_pago_lineas_servicio_idx
  on public.nominas_pago_lineas (empresa_id, servicio_id) where servicio_id is not null;

-- Exactamente una cosa por línea; la cuota, solo con su compra.
alter table public.nominas_pago_lineas drop constraint if exists nominas_pago_lineas_que_paga;
alter table public.nominas_pago_lineas add constraint nominas_pago_lineas_que_paga check (
  num_nonnulls(compra_id, servicio_id, fondo_id) = 1
  and (cuota_id is null or compra_id is not null));

comment on column public.nominas_pago_lineas.servicio_id is
  'El servicio (Egresos → Servicios) que paga esta línea. Se paga entero, por su líquido (0143).';

-- ─── 3. La guardia de las líneas (0138 + servicios) ─────────────────────────

create or replace function public.nominas_pago_lineas_guardia()
returns trigger language plpgsql set search_path = public as $$
declare
  v_empresa text;
  v_nomina text;
  v_estado text;
  v_otra text;
  v_cuotas_abiertas int;
  v_servicio record;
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
               else l.fondo_id = new.fondo_id end)
   limit 1;
  if v_otra is not null then
    raise exception 'Este pago ya está en la nómina %.', v_otra;
  end if;
  return new;
end;
$$;

-- ─── 4. Marcar pagada (0137 + servicios) ────────────────────────────────────

/* El banco procesó todo: cada línea queda pagada con esa fecha.
     · factura con cuota elegida → la cuota se da por pagada;
     · factura sin plan → se anota una cuota pagada por el monto (si cubre el
       saldo, la factura queda pagada; si no, queda el saldo, como un abono);
     · servicio → queda pagado con esa fecha (0143);
     · fondo por rendir → queda entregado.
   Pide pagos.marcar, el mismo permiso de «Pagar» una factura. */
create or replace function public.marcar_nomina_pagada(p_id text, p_fecha date, p_referencia text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_emp text := public.empresa_actual();
  v_estado text;
  v_fecha_pago date;
  v_ref text;
  l record;
begin
  if not public.tiene_permiso('pagos.marcar') then raise exception 'Tu acceso no permite registrar pagos.'; end if;
  select estado, fecha_pago into v_estado, v_fecha_pago
    from public.nominas_pago where empresa_id = v_emp and id = p_id for update;
  if v_estado is null then raise exception 'No existe la nómina %.', p_id; end if;
  if v_estado <> 'generada' then raise exception 'Solo se marca pagada una nómina generada (esta está %).', v_estado; end if;
  if p_fecha is null or p_fecha > current_date then raise exception 'La fecha de pago no puede ser futura.'; end if;

  v_ref := concat_ws(' · ', 'Nómina ' || p_id, nullif(btrim(coalesce(p_referencia, '')), ''));
  perform set_config('nomina.rpc', 'si', true);

  for l in select * from public.nominas_pago_lineas where empresa_id = v_emp and nomina_id = p_id order by orden loop
    if l.cuota_id is not null then
      update public.pagos_factura
         set fecha_pago = p_fecha, referencia = coalesce(nullif(referencia, ''), v_ref)
       where empresa_id = v_emp and id = l.cuota_id and fecha_pago is null;
      if not found then raise exception 'Una cuota de la nómina ya estaba pagada (compra %).', l.compra_id; end if;
    elsif l.compra_id is not null then
      insert into public.pagos_factura (empresa_id, compra_id, numero, monto, fecha_programada, fecha_pago, referencia)
      select v_emp, l.compra_id, coalesce(max(numero), 0) + 1, l.monto, v_fecha_pago, p_fecha, v_ref
        from public.pagos_factura where empresa_id = v_emp and compra_id = l.compra_id;
    elsif l.servicio_id is not null then
      update public.servicios set estado_pago = 'pagada', fecha_pago = p_fecha
       where empresa_id = v_emp and id = l.servicio_id and estado_pago = 'pendiente';
      if not found then raise exception 'El servicio % ya no estaba pendiente.', l.servicio_id; end if;
    else
      update public.fondos_por_rendir set entregado_en = p_fecha
       where empresa_id = v_emp and id = l.fondo_id and entregado_en is null;
    end if;
  end loop;

  update public.nominas_pago
     set estado = 'pagada', pagada_en = p_fecha, marcada_pagada_por = auth.uid(),
         referencia = nullif(btrim(coalesce(p_referencia, '')), '')
   where empresa_id = v_emp and id = p_id;
  perform set_config('nomina.rpc', '', true);
end;
$$;

revoke all on function public.marcar_nomina_pagada(text, date, text) from public, anon;
grant execute on function public.marcar_nomina_pagada(text, date, text) to authenticated;

-- ─── 5. Cuentas por pagar (0097 + servicios) ────────────────────────────────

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
    null::text as servicio_id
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
    'Saldo sin facturar de la orden',
    null::text,
    null::date,
    o.fecha_emision,
    r.neto - r.facturado,
    0::bigint,
    r.neto - r.facturado,
    coalesce(nullif(pr.dias_credito, 0), (select plazo_pago_dias from p)),
    null::date,
    null::date,
    null::date,
    'pendiente'::text,
    greatest(current_date - o.fecha_emision, 0),
    0::bigint,
    0::bigint,
    0::bigint,
    0::int,
    null::bigint,
    null::int,
    null::text
  from public.ordenes_compra_proveedor o
  join public.ordenes_proveedor_resumen r on r.id = o.id and r.contrato_id = o.contrato_id
  join public.contratos ct on ct.empresa_id = o.empresa_id and ct.id = o.contrato_id
  left join public.proveedores pr on pr.empresa_id = o.empresa_id and pr.id = o.proveedor_id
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
    s.id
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
  l.servicio_id
from lineas l;

comment on view public.cuentas_por_pagar is
  'Lo que se le debe a proveedores: facturas y compras, saldo sin facturar de las OC y servicios (0143), con vencimiento, estado y saldo.';
grant select on public.cuentas_por_pagar to authenticated;

notify pgrst, 'reload schema';

commit;

-- Comprobación:
--   select id, contratista, proveedor_id from public.servicios where estado_pago = 'pendiente' order by id;
--   select origen, estado_documento, count(*), sum(saldo) from public.cuentas_por_pagar group by 1, 2 order by 1, 2;
