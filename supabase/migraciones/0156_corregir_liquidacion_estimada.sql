-- 0156 · Corregir la liquidación de una OC de valor estimado (08-12-2026)
--
-- Probado en el demo: «Corregir liquidación» no dejaba bajar lo cobrado, porque
-- la liquidación anterior ya había dejado todo como recibido y la función se lo
-- prohibía («ya se recibieron …»). Ahora, antes de volver a liquidar, se deshace
-- la recepción que dejó la liquidación anterior (y solo esa).
--
-- De paso, el permiso queda igual al de recibir: antes también aceptaba
-- «ordenes.emitir», pero quien solo emite OC fallaba más adelante, al registrar
-- la recepción, con un error menos claro.
--
-- Redefine solo liquidar_orden_estimada (0153). Se puede correr más de una vez.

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
  -- Liquidar deja lo cobrado como recibido: pide el mismo permiso que recibir.
  if not (public.puede('recepcion.registrar', o.contrato_id) or public.puede('gestion.editar', o.contrato_id)) then
    raise exception 'No tienes permiso para liquidar órdenes en este contrato: se necesita poder registrar recepciones.' using errcode = 'insufficient_privilege';
  end if;

  -- Corregir una liquidación: lo que dejó recibido la anterior se deshace y se
  -- vuelve a registrar con las cantidades nuevas. Las recepciones de verdad
  -- (guía, fuera de ciclo) no se tocan y siguen limitando cuánto se puede bajar.
  delete from public.recepcion_items ri
   using public.recepciones r
   where r.empresa_id = o.empresa_id and r.orden_id = o.id
     and r.observaciones like 'Liquidación con el estado de pago%'
     and ri.empresa_id = r.empresa_id and ri.recepcion_id = r.id;
  delete from public.recepciones r
   where r.empresa_id = o.empresa_id and r.orden_id = o.id
     and r.observaciones like 'Liquidación con el estado de pago%';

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
