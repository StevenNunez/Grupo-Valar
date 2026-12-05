-- ════════════════════════════════════════════════════════════════════════════
-- 0144 — Las órdenes al contado se pagan por la nómina
-- ════════════════════════════════════════════════════════════════════════════
--
-- CÓMO SE APLICA: Supabase → SQL Editor → pegar entero → Run. Idempotente.
-- Va después de la 0143.
--
-- Pedido del 04-12-2026. El ciclo es solicitud → cotización → OC. Si la OC es
-- AL CONTADO, se le paga al proveedor apenas se emite, antes de que llegue la
-- factura. Pero «Agregar pagos» de la nómina solo ofrecía facturas, servicios
-- y cajas chicas: la OC22-001250 de ECANOR (emitida, al contado, sin factura)
-- no aparecía por ningún lado.
--
--   1. `anticipos_orden`: lo que se le pagó a una OC antes de su factura. Lo
--      escribe solo `marcar_nomina_pagada`.
--   2. `nominas_pago_lineas.orden_id`: una línea puede pagar una OC al
--      contado. Por defecto, lo que falta de su total CON IVA; se puede bajar
--      (un anticipo parcial), nunca subir.
--   3. Cuando llega la factura de esa OC, el anticipo se le aplica solo: queda
--      una cuota pagada (`pagos_factura.anticipo_id`) con la fecha del pago, y
--      la factura queda pagada o con su saldo. No hay que acordarse de nada.
--   4. `cuentas_por_pagar`: la línea «Saldo sin facturar de la orden» resta lo
--      anticipado; si se anticipó todo queda «Pagado sin factura». Columna
--      nueva al final, `por_anticipar` (con IVA): lo que la nómina ofrece.
--
-- Solo las OC con condición «Contado». Las de crédito se siguen pagando con
-- su factura, como siempre.

begin;

-- ─── 1. Los anticipos ───────────────────────────────────────────────────────

create table if not exists public.anticipos_orden (
  empresa_id text not null default public.empresa_actual() references public.empresas (id),
  id uuid not null default gen_random_uuid(),
  orden_id text not null,
  monto bigint not null check (monto > 0),
  fecha_pago date not null,
  referencia text,
  nomina_id text,
  creado_en timestamptz not null default now(),
  creado_por uuid references auth.users (id) on delete set null,
  primary key (empresa_id, id),
  constraint anticipos_orden_orden_fkey foreign key (empresa_id, orden_id)
    references public.ordenes_compra_proveedor (empresa_id, id) on delete restrict,
  constraint anticipos_orden_nomina_fkey foreign key (empresa_id, nomina_id)
    references public.nominas_pago (empresa_id, id) on delete restrict
);

create index if not exists anticipos_orden_orden_idx on public.anticipos_orden (empresa_id, orden_id);

comment on table public.anticipos_orden is
  'Lo pagado a una OC al contado antes de su factura (0144). Al registrarse la factura se le aplica como cuota pagada.';

alter table public.anticipos_orden enable row level security;
drop policy if exists "anticipos: lee" on public.anticipos_orden;
create policy "anticipos: lee" on public.anticipos_orden for select to authenticated
  using (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('pagos.ver')));
-- Sin políticas de escritura: solo lo escriben las funciones de abajo.

alter table public.pagos_factura add column if not exists anticipo_id uuid;
alter table public.pagos_factura drop constraint if exists pagos_factura_anticipo_fkey;
alter table public.pagos_factura add constraint pagos_factura_anticipo_fkey foreign key (empresa_id, anticipo_id)
  references public.anticipos_orden (empresa_id, id) on delete restrict;
create index if not exists pagos_factura_anticipo_idx
  on public.pagos_factura (empresa_id, anticipo_id) where anticipo_id is not null;

comment on column public.pagos_factura.anticipo_id is
  'La cuota salió de un anticipo de la OC (0144): se pagó por la nómina antes de que llegara la factura.';

-- Lo que falta anticipar de una OC al contado, con IVA: su total vigente,
-- menos lo ya facturado (neto de NC), menos lo anticipado que todavía no se
-- aplicó a ninguna factura. 0 si la OC no es al contado o no está viva.
create or replace function public.orden_por_anticipar(p_empresa text, p_orden text)
returns bigint language sql stable set search_path = public as $$
  select case
    when o.condiciones_pago is distinct from 'Contado' or o.estado not in ('emitida', 'parcial', 'recibida') then 0
    else greatest(
      coalesce((select r.total from public.ordenes_proveedor_resumen r
                 where r.id = o.id and r.contrato_id = o.contrato_id), 0)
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

grant execute on function public.orden_por_anticipar(text, text) to authenticated;

-- ─── 2. La línea de nómina puede pagar una OC al contado ────────────────────

alter table public.nominas_pago_lineas add column if not exists orden_id text;

alter table public.nominas_pago_lineas drop constraint if exists nominas_pago_lineas_orden_fkey;
alter table public.nominas_pago_lineas add constraint nominas_pago_lineas_orden_fkey foreign key (empresa_id, orden_id)
  references public.ordenes_compra_proveedor (empresa_id, id) on delete restrict;

create index if not exists nominas_pago_lineas_orden_idx
  on public.nominas_pago_lineas (empresa_id, orden_id) where orden_id is not null;

alter table public.nominas_pago_lineas drop constraint if exists nominas_pago_lineas_que_paga;
alter table public.nominas_pago_lineas add constraint nominas_pago_lineas_que_paga check (
  num_nonnulls(compra_id, servicio_id, fondo_id, orden_id) = 1
  and (cuota_id is null or compra_id is not null));

comment on column public.nominas_pago_lineas.orden_id is
  'La OC al contado que se paga antes de su factura (0144). Al marcar pagada la nómina queda como anticipo.';

-- La guardia (0143 + órdenes al contado).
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

  -- Una OC: solo al contado y viva, y hasta lo que falta de su total con IVA (0144).
  -- Pasado el borrador (nomina.rpc) ya no se revisa el monto: al marcar pagada
  -- lo que vale es lo que dice el archivo que procesó el banco.
  if new.orden_id is not null and coalesce(current_setting('nomina.rpc', true), '') <> 'si' then
    select numero, condiciones_pago, estado into v_orden
      from public.ordenes_compra_proveedor where empresa_id = new.empresa_id and id = new.orden_id;
    if v_orden.condiciones_pago is distinct from 'Contado' then
      raise exception 'La orden % no es al contado: se paga con su factura.', v_orden.numero;
    end if;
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
               else l.fondo_id = new.fondo_id end)
   limit 1;
  if v_otra is not null then
    raise exception 'Este pago ya está en la nómina %.', v_otra;
  end if;
  return new;
end;
$$;

-- ─── 3. Marcar pagada (0143 + órdenes al contado) ───────────────────────────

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
    elsif l.orden_id is not null then
      -- La OC al contado: queda el anticipo, que se aplica cuando llegue su factura (0144).
      insert into public.anticipos_orden (empresa_id, orden_id, monto, fecha_pago, referencia, nomina_id, creado_por)
      values (v_emp, l.orden_id, l.monto, p_fecha, v_ref, p_id, auth.uid());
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

-- ─── 4. La factura llega: se le aplica el anticipo ──────────────────────────

-- Quien registra la factura (Abastecimiento) no tiene por qué poder marcar
-- pagos: la cuota que sale del anticipo ya la pagó la nómina. (0097 + 0144)
create or replace function public.pagos_factura_permiso()
returns trigger language plpgsql set search_path = public as $$
begin
  if coalesce(current_setting('pagos.anticipo', true), '') = 'si' then return new; end if;
  if auth.uid() is not null and not public.tiene_permiso('pagos.marcar') then
    if (tg_op = 'INSERT' and new.fecha_pago is not null)
       or (tg_op = 'UPDATE' and new.fecha_pago is distinct from old.fecha_pago) then
      raise exception 'Tu acceso no permite registrar pagos.';
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.aplicar_anticipos_orden()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  a record;
  v_saldo bigint;
  v_monto bigint;
begin
  if new.orden_id is null or new.estado_pago = 'anulada' then return null; end if;

  perform set_config('pagos.anticipo', 'si', true);
  for a in
    select x.id, x.fecha_pago, x.referencia,
           x.monto - coalesce((select sum(pf.monto) from public.pagos_factura pf
                                where pf.empresa_id = x.empresa_id and pf.anticipo_id = x.id), 0) as disponible
      from public.anticipos_orden x
     where x.empresa_id = new.empresa_id and x.orden_id = new.orden_id
     order by x.fecha_pago, x.creado_en
  loop
    continue when a.disponible <= 0;
    select c.total - coalesce((select sum(pf.monto) from public.pagos_factura pf
                                where pf.empresa_id = c.empresa_id and pf.compra_id = c.id), 0)
      into v_saldo
      from public.compras c where c.empresa_id = new.empresa_id and c.id = new.id;
    exit when coalesce(v_saldo, 0) <= 0;
    v_monto := least(a.disponible, v_saldo);
    insert into public.pagos_factura (empresa_id, compra_id, numero, monto, fecha_pago, referencia, anticipo_id)
    select new.empresa_id, new.id, coalesce(max(numero), 0) + 1, v_monto, a.fecha_pago,
           concat_ws(' · ', 'Pagado antes de la factura', a.referencia), a.id
      from public.pagos_factura where empresa_id = new.empresa_id and compra_id = new.id;
  end loop;
  perform set_config('pagos.anticipo', '', true);
  return null;
end;
$$;

drop trigger if exists compras_aplica_anticipos on public.compras;
create trigger compras_aplica_anticipos after insert on public.compras
  for each row execute function public.aplicar_anticipos_orden();

-- ─── 5. Cuentas por pagar (0143 + anticipos) ────────────────────────────────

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
    select case when o.condiciones_pago = 'Contado'
                then greatest(r.total - coalesce(f.total, 0) - coalesce(an.disponible, 0), 0)::bigint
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

notify pgrst, 'reload schema';

commit;

-- Comprobación (debe salir la OC22-001250 de ECANOR con 942.658 por anticipar):
--   select orden_numero, proveedor, total, saldo, por_anticipar, estado_documento
--     from public.cuentas_por_pagar where origen = 'orden' and por_anticipar is not null;
