-- ============================================================================
-- 0162 · La tarjeta de crédito también compra para Oficina Central
--
-- CÓMO SE APLICA: Supabase → SQL Editor del proyecto GRUPO VALAR → pegar entero
-- → Run. Idempotente. Va DESPUÉS de la 0161.
--
-- Pedido del 14-12-2026 (rendición de la tarjeta N°1): lo que se compra con la
-- tarjeta es un gasto como cualquier otro —neto + IVA, en su centro de costo y
-- en su mes— y además queda dicho que se pagó con la tarjeta, por el total que
-- cobra el banco. Eso ya pasaba con los contratos (0147/0150), pero NO con
-- Oficina Central: su gasto vive en `egresos_oficina_central`, que no sabía de
-- tarjetas. Una compra de Oficina Central con la tarjeta, o no bajaba el cupo, o
-- no aparecía en los egresos de Oficina Central.
--
-- Ahora un egreso de Oficina Central también puede ir en la tarjeta:
--   1. `egresos_oficina_central`: tarjeta_id, tarjeta_usada_por,
--      tarjeta_revisada_en y tarjeta_cuotas, como `compras`.
--   2. `asignar_tarjeta` y `revisar_compra_tarjeta` aceptan el id de una compra
--      O de un egreso de Oficina Central. El egreso queda pagado.
--   3. `tarjetas_resumen` (cupo) y `tarjeta_cuotas` (estado de cuenta) suman
--      también los egresos de Oficina Central (contrato_id = 'OFICINA').
--
-- Parte de: asignar_tarjeta y tarjeta_cuotas de la 0150; revisar_compra_tarjeta
-- y tarjetas_resumen de la 0147 (las últimas definiciones).
-- ============================================================================

begin;

-- ─── 1. El egreso de Oficina Central en la tarjeta ──────────────────────────
alter table public.egresos_oficina_central add column if not exists tarjeta_id text;
alter table public.egresos_oficina_central add column if not exists tarjeta_usada_por text
  check (tarjeta_usada_por is null or length(tarjeta_usada_por) <= 80);
alter table public.egresos_oficina_central add column if not exists tarjeta_revisada_en timestamptz;
alter table public.egresos_oficina_central add column if not exists tarjeta_cuotas smallint not null default 1;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'egresos_oficina_tarjeta_fkey') then
    alter table public.egresos_oficina_central add constraint egresos_oficina_tarjeta_fkey foreign key (empresa_id, tarjeta_id)
      references public.tarjetas_credito (empresa_id, id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'egresos_oficina_tarjeta_cuotas_rango') then
    alter table public.egresos_oficina_central add constraint egresos_oficina_tarjeta_cuotas_rango check (tarjeta_cuotas between 1 and 48);
  end if;
end $$;
create index if not exists egresos_oficina_tarjeta_idx on public.egresos_oficina_central (empresa_id, tarjeta_id) where tarjeta_id is not null;

comment on column public.egresos_oficina_central.tarjeta_id is
  'Pagado con esta tarjeta de crédito (0162): es gasto de Oficina Central en su mes y nace pagado.';

-- ─── 2. Asignar y revisar: compra o egreso de Oficina Central ───────────────
create or replace function public.asignar_tarjeta(p_compra text, p_tarjeta text, p_usada_por text, p_cuotas int default 1)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_empresa text := public.empresa_actual();
  v_compra record;
  v_egreso record;
begin
  if not (public.tiene_permiso('pagos.marcar') or public.tiene_permiso('gestion.editar')) then
    raise exception 'Tu acceso no permite registrar compras con tarjeta.';
  end if;
  if p_tarjeta is not null then
    if coalesce(p_cuotas, 1) not between 1 and 48 then
      raise exception 'Las cuotas van de 1 a 48.';
    end if;
    if not exists (select 1 from public.tarjetas_credito where empresa_id = v_empresa and id = p_tarjeta) then
      raise exception 'La tarjeta % no existe.', p_tarjeta;
    end if;
  end if;

  select * into v_compra from public.compras where empresa_id = v_empresa and id = p_compra;
  if found then
    if v_compra.orden_id is not null then
      raise exception 'Una factura de orden de compra se paga en Pagos, no con la tarjeta.';
    end if;
    if p_tarjeta is null then
      update public.compras set tarjeta_id = null, tarjeta_usada_por = null, tarjeta_revisada_en = null, tarjeta_cuotas = 1
       where empresa_id = v_empresa and id = p_compra;
      return;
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
    return;
  end if;

  -- 0162: no es una compra; puede ser un egreso de Oficina Central.
  select * into v_egreso from public.egresos_oficina_central where empresa_id = v_empresa and id::text = p_compra;
  if not found then
    raise exception 'La compra % no existe.', p_compra;
  end if;
  if p_tarjeta is null then
    update public.egresos_oficina_central set tarjeta_id = null, tarjeta_usada_por = null, tarjeta_revisada_en = null, tarjeta_cuotas = 1
     where empresa_id = v_empresa and id = v_egreso.id;
    return;
  end if;
  if exists (select 1 from public.nominas_pago_lineas where empresa_id = v_empresa and egreso_oficina_id = v_egreso.id) then
    raise exception 'Ese egreso ya está en una nómina de pago: no se puede pasar a la tarjeta.';
  end if;
  update public.egresos_oficina_central
     set tarjeta_id = p_tarjeta,
         tarjeta_usada_por = nullif(btrim(coalesce(p_usada_por, '')), ''),
         tarjeta_cuotas = coalesce(p_cuotas, 1),
         estado = 'pagado',
         fecha_pago = coalesce(fecha_pago, fecha)
   where empresa_id = v_empresa and id = v_egreso.id;
end;
$$;
grant execute on function public.asignar_tarjeta(text, text, text, int) to authenticated;

create or replace function public.revisar_compra_tarjeta(p_compra text, p_revisada boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.tiene_permiso('pagos.marcar') then
    raise exception 'Tu acceso no permite revisar compras con tarjeta.';
  end if;
  update public.compras
     set tarjeta_revisada_en = case when p_revisada then now() end
   where empresa_id = public.empresa_actual() and id = p_compra and tarjeta_id is not null;
  if found then return; end if;
  update public.egresos_oficina_central
     set tarjeta_revisada_en = case when p_revisada then now() end
   where empresa_id = public.empresa_actual() and id::text = p_compra and tarjeta_id is not null;
  if not found then
    raise exception 'La compra % no está pagada con tarjeta.', p_compra;
  end if;
end;
$$;
grant execute on function public.revisar_compra_tarjeta(text, boolean) to authenticated;

-- ─── 3. Cupo y estado de cuenta, con Oficina Central ────────────────────────
-- Se rehacen (no «replace»): cambian de dónde leen. Ninguna otra vista depende de ellas.
drop view if exists public.tarjeta_cuotas;
drop view if exists public.tarjetas_resumen;

-- Lo comprado con la tarjeta, venga de un contrato (compras) o de Oficina Central.
create or replace view public.tarjeta_movimientos
with (security_invoker = true) as
select c.empresa_id, c.tarjeta_id, c.id as compra_id, c.fecha, c.contrato_id, c.proveedor, c.detalle, c.documento,
       c.neto::bigint as neto, c.total::bigint as total, c.tarjeta_usada_por, c.tarjeta_revisada_en, c.tarjeta_cuotas
  from public.compras c
 where c.tarjeta_id is not null and c.estado_pago <> 'anulada'
union all
select e.empresa_id, e.tarjeta_id, e.id::text, e.fecha, 'OFICINA', e.proveedor, e.descripcion, e.documento,
       e.neto::bigint, e.total::bigint, e.tarjeta_usada_por, e.tarjeta_revisada_en, e.tarjeta_cuotas
  from public.egresos_oficina_central e
 where e.tarjeta_id is not null;
comment on view public.tarjeta_movimientos is
  'Lo comprado con cada tarjeta (0162): compras de contratos y egresos de Oficina Central, con su neto y el total que cobra el banco.';
grant select on public.tarjeta_movimientos to authenticated;

create view public.tarjetas_resumen
with (security_invoker = true) as
select t.empresa_id, t.id, t.nombre, t.banco, t.ultimos_digitos, t.encargado, t.cupo, t.dia_cierre, t.activa, t.observaciones,
       coalesce(c.comprado, 0) as comprado,
       coalesce(p.pagado, 0) as pagado,
       greatest(coalesce(c.comprado, 0) - coalesce(p.pagado, 0), 0) as usado,
       t.cupo - greatest(coalesce(c.comprado, 0) - coalesce(p.pagado, 0), 0) as disponible,
       coalesce(c.compras, 0) as compras,
       coalesce(c.por_revisar, 0) as por_revisar,
       coalesce(c.sin_comprobante, 0) as sin_comprobante,
       p.ultimo_pago
  from public.tarjetas_credito t
  left join lateral (
    select sum(x.total) as comprado,
           count(*) as compras,
           count(*) filter (where x.tarjeta_revisada_en is null) as por_revisar,
           count(*) filter (where x.documento is null) as sin_comprobante
      from public.tarjeta_movimientos x
     where x.empresa_id = t.empresa_id and x.tarjeta_id = t.id
  ) c on true
  left join lateral (
    select sum(y.monto) as pagado, max(y.fecha) as ultimo_pago
      from public.tarjeta_pagos y
     where y.empresa_id = t.empresa_id and y.tarjeta_id = t.id
  ) p on true;
grant select on public.tarjetas_resumen to authenticated;

create view public.tarjeta_cuotas
with (security_invoker = true) as
select c.empresa_id,
       c.tarjeta_id,
       c.compra_id,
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
  from public.tarjeta_movimientos c
  join public.tarjetas_credito t on t.empresa_id = c.empresa_id and t.id = c.tarjeta_id
  cross join lateral generate_series(1, c.tarjeta_cuotas::int) as n(numero);
grant select on public.tarjeta_cuotas to authenticated;

commit;

notify pgrst, 'reload schema';
