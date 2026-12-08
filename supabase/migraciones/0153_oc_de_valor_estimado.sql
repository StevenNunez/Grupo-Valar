-- 0153 · OC de valor estimado: se liquida con el estado de pago final
--
-- La OC de un arriendo o un servicio cobrado por unidad (días, horas, meses)
-- es la petición formal con un valor ESTIMADO: si el equipo se devuelve antes,
-- se paga menos; si se devuelve después, más. Lo que se paga de verdad lo dice
-- el estado de pago (EDP) final del proveedor.
--
--   · Mientras no se liquida, el costo del contrato es lo estimado, en el mes
--     de la OC (la regla de siempre, 0080).
--   · «Liquidar con el EDP» anota, por línea, lo que cobró el proveedor:
--       menos → lo no usado se cierra solo (cantidad_cerrada) y deja de ser costo;
--       más   → la OC suma una línea «Mayor uso según EDP» (lo extra al mismo
--               precio), que es costo del mismo mes de la OC y se puede facturar.
--     El EDP es la conformidad del servicio: lo liquidado queda recibido.
--   · Se puede volver a liquidar para corregir (los mismos pasos, con los
--     números nuevos), mientras no choque con lo ya facturado o recibido.
--
-- Decidido con el usuario el 08-12-2026.

alter table public.ordenes_compra_proveedor
  add column if not exists valor_estimado boolean not null default false,
  add column if not exists periodo_desde date,
  add column if not exists periodo_hasta date,
  add column if not exists liquidada_en date,
  add column if not exists edp_referencia text;

do $$ begin
  alter table public.ordenes_compra_proveedor
    add constraint ordenes_valor_estimado_periodo check (
      not valor_estimado
      or (periodo_hasta is not null and (periodo_desde is null or periodo_desde <= periodo_hasta))
    );
exception when duplicate_object then null; end $$;

comment on column public.ordenes_compra_proveedor.valor_estimado is
  'OC de arriendo o servicio por unidad (0153): su monto es estimado y se liquida con el estado de pago final del proveedor.';

alter table public.items_compra add column if not exists ajuste_de text;
comment on column public.items_compra.ajuste_de is
  'Línea «Mayor uso según EDP» (0153): la línea de la OC cuyo exceso cobra.';
create index if not exists items_compra_ajuste_idx on public.items_compra (empresa_id, ajuste_de) where ajuste_de is not null;

-- ─── El mayor uso no pide firmar de nuevo ───────────────────────────────────
-- Lo dice el EDP del proveedor: es un hecho, no una compra nueva que autorizar.
-- (Misma función que la 0127, con la línea de ajuste exenta.)
create or replace function public.exigir_autorizacion_al_subir_monto()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_estado text;
  v jsonb;
begin
  if auth.uid() is null or new.orden_id is null then return new; end if;
  if new.ajuste_de is not null then return new; end if;
  select estado into v_estado from public.ordenes_compra_proveedor
   where empresa_id = new.empresa_id and id = new.orden_id;
  if v_estado is null or v_estado in ('borrador', 'anulada') then return new; end if;
  if not exists (select 1 from public.aprobaciones a
                  where a.empresa_id = new.empresa_id and a.documento = 'compra'
                    and a.registro_id = new.orden_id and a.accion = 'aprobado') then
    return new;
  end if;
  v := public._autorizacion_compra(new.empresa_id, new.orden_id);
  if v is not null and not (v->>'completa')::boolean then
    raise exception 'Esta orden se autorizó por un monto menor (ahora suma % neto). Para subirlo, pásala a borrador y vuelve a pedir la autorización.',
      public._pesos((v->>'neto')::bigint);
  end if;
  return new;
end;
$$;

-- ─── Liquidar con el EDP ────────────────────────────────────────────────────
-- p_lineas: [{ "item_id": "IT-…-001", "cantidad": 22 }] — lo que cobró el
-- proveedor, para CADA línea original de la OC (no las de ajuste).
create or replace function public.liquidar_orden_estimada(
  p_orden text,
  p_lineas jsonb,
  p_fecha date default current_date,
  p_referencia text default null
) returns void
language plpgsql
set search_path = public
as $$
declare
  o record;
  l record;
  a record;
  aj record;
  aj_av record;
  r numeric;
  base numeric;
  extra numeric;
  n int;
  nuevo_id text;
  recibir jsonb := '[]'::jsonb;
begin
  select * into o from public.ordenes_compra_proveedor
   where empresa_id = public.empresa_actual() and id = p_orden;
  if not found then
    raise exception 'No se encontró la orden %.', p_orden;
  end if;
  if not o.valor_estimado then
    raise exception 'La orden % no es de valor estimado: se factura como cualquier compra.', o.numero using errcode = 'check_violation';
  end if;
  if o.estado in ('borrador', 'anulada') then
    raise exception 'La orden % está en %: no hay nada que liquidar.', o.numero, o.estado using errcode = 'check_violation';
  end if;
  if not (public.puede('recepcion.registrar', o.contrato_id) or public.puede('gestion.editar', o.contrato_id)
          or public.tiene_permiso('ordenes.emitir')) then
    raise exception 'No tienes permiso para liquidar órdenes en este contrato.' using errcode = 'insufficient_privilege';
  end if;

  for l in
    select i.* from public.items_compra i
     where i.empresa_id = o.empresa_id and i.orden_id = o.id and i.ajuste_de is null
     order by i.id
  loop
    select x.cantidad into r
      from jsonb_to_recordset(coalesce(p_lineas, '[]'::jsonb)) as x(item_id text, cantidad numeric)
     where x.item_id = l.id;
    if r is null or r < 0 then
      raise exception 'Falta cuánto cobró el proveedor por «%».', l.descripcion using errcode = 'check_violation';
    end if;

    select * into a from public.items_avance where empresa_id = l.empresa_id and id = l.id;
    base := least(r, l.cantidad - a.acreditada);
    extra := greatest(r - (l.cantidad - a.acreditada), 0);

    if a.facturada_neta > base then
      raise exception 'De «%» ya se facturaron % y el estado de pago dice %: registra primero la nota de crédito.', l.descripcion, a.facturada_neta, r
        using errcode = 'check_violation';
    end if;
    if a.recibida > base then
      raise exception 'De «%» ya se recibieron % y el estado de pago dice %: anula primero esa recepción.', l.descripcion, a.recibida, r
        using errcode = 'check_violation';
    end if;

    update public.items_compra
       set cantidad_cerrada = greatest(l.cantidad - a.acreditada - base, 0)
     where empresa_id = l.empresa_id and id = l.id;
    if base - a.recibida > 0 then
      recibir := recibir || jsonb_build_object('item_id', l.id, 'cantidad', base - a.recibida);
    end if;

    -- La línea de mayor uso de esta línea, si ya existía.
    select * into aj from public.items_compra
     where empresa_id = l.empresa_id and ajuste_de = l.id
     limit 1;

    if extra > 0 then
      if found then
        select * into aj_av from public.items_avance where empresa_id = aj.empresa_id and id = aj.id;
        if aj_av.facturada_neta > extra or aj_av.recibida > extra then
          raise exception 'El mayor uso de «%» ya se facturó o recibió por más de %: corrige eso primero.', l.descripcion, extra
            using errcode = 'check_violation';
        end if;
        update public.items_compra
           set cantidad = extra,
               cantidad_cerrada = 0,
               iva = case when l.iva > 0 then round(extra * l.precio_unitario * 0.19) else 0 end
         where empresa_id = aj.empresa_id and id = aj.id;
        if extra - aj_av.recibida > 0 then
          recibir := recibir || jsonb_build_object('item_id', aj.id, 'cantidad', extra - aj_av.recibida);
        end if;
      else
        select coalesce(max(nullif(substring(i.id from '-(\d+)$'), '')::int), 0) + 1 into n
          from public.items_compra i
         where i.empresa_id = o.empresa_id and i.id like 'IT-' || o.id || '-%';
        nuevo_id := 'IT-' || o.id || '-' || lpad(n::text, 3, '0');
        insert into public.items_compra (
          id, contrato_id, orden_id, categoria_id, categoria_oficina, descripcion, unidad,
          cantidad, precio_unitario, iva, tipo, ajuste_de
        ) values (
          nuevo_id, l.contrato_id, o.id, l.categoria_id, l.categoria_oficina,
          'Mayor uso según EDP · ' || l.descripcion, l.unidad,
          extra, l.precio_unitario,
          case when l.iva > 0 then round(extra * l.precio_unitario * 0.19) else 0 end,
          l.tipo, l.id
        );
        recibir := recibir || jsonb_build_object('item_id', nuevo_id, 'cantidad', extra);
      end if;
    elsif found then
      select * into aj_av from public.items_avance where empresa_id = aj.empresa_id and id = aj.id;
      if aj_av.facturada > 0 or aj_av.recibida > 0 then
        raise exception 'El mayor uso de «%» ya se facturó o recibió: no se puede quitar. Corrige eso primero.', l.descripcion
          using errcode = 'check_violation';
      end if;
      delete from public.items_compra where empresa_id = aj.empresa_id and id = aj.id;
    end if;
  end loop;

  -- El EDP es la conformidad del servicio: lo liquidado queda recibido.
  if jsonb_array_length(recibir) > 0 then
    perform public.registrar_recepcion(
      o.id, coalesce(p_fecha, current_date), null, null,
      'Liquidación con el estado de pago' || coalesce(' ' || nullif(btrim(p_referencia), ''), ''),
      recibir);
  end if;

  update public.ordenes_compra_proveedor
     set liquidada_en = coalesce(p_fecha, current_date),
         edp_referencia = nullif(btrim(p_referencia), '')
   where empresa_id = o.empresa_id and id = o.id;
end;
$$;

grant execute on function public.liquidar_orden_estimada(text, jsonb, date, text) to authenticated;

-- ─── Cómo va cada OC estimada ───────────────────────────────────────────────
--   en_curso      el período no ha terminado
--   por_liquidar  el período terminó y falta el estado de pago final
--   liquidada     ya se liquidó con el EDP
create or replace view public.ordenes_estimadas
with (security_invoker = true) as
select o.empresa_id,
       o.id,
       o.contrato_id,
       o.numero,
       o.proveedor,
       o.estado,
       o.periodo_desde as desde,
       o.periodo_hasta as hasta,
       o.liquidada_en,
       o.edp_referencia,
       coalesce(t.estimado, 0)::bigint as estimado,
       coalesce(t.vigente, 0)::bigint as liquidado,
       case
         when o.estado in ('borrador', 'anulada') then o.estado
         when o.liquidada_en is not null then 'liquidada'
         when o.periodo_hasta < current_date then 'por_liquidar'
         else 'en_curso'
       end as situacion,
       o.periodo_hasta - current_date as dias
  from public.ordenes_compra_proveedor o
  left join lateral (
    select sum(round(i.cantidad * i.precio_unitario)) filter (where i.ajuste_de is null) as estimado,
           sum(round(av.vigente * i.precio_unitario)) as vigente
      from public.items_compra i
      join public.items_avance av on av.empresa_id = i.empresa_id and av.id = i.id
     where i.empresa_id = o.empresa_id and i.orden_id = o.id
  ) t on true
 where o.valor_estimado;

comment on view public.ordenes_estimadas is
  'OC de valor estimado (0153): lo estimado, lo que quedó al liquidar con el EDP y si falta liquidar.';
grant select on public.ordenes_estimadas to authenticated;
