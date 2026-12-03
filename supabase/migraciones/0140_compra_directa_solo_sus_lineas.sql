-- 0140 · Una compra nueva no toma las líneas de otra compra del mismo mes
--
-- El síntoma (03-12-2026): al ingresar una compra pasada en 9500013862,
-- septiembre, la base respondía «Se está facturando más de lo pedido en la
-- línea IT-CO-9500013862-2026-09-I177-001 (pedido 1.00, facturado 2.00)».
--
-- La causa: `guardar_compra_directa` (0068) enlazaba la compra con sus líneas
-- buscando «IT-<id de la compra>-%». La compra nueva del mes recibe el código
-- base, «CO-9500013862-2026-09», y ese patrón también calza con las líneas de
-- las compras cargadas antes en el mismo mes («CO-9500013862-2026-09-I177»,
-- «…-09-2»…). Les agregaba una segunda factura y el control de la 0051 lo
-- impedía. Nada quedó mal guardado: la función es una sola transacción y el
-- error la deshizo entera.
--
-- El arreglo: enlazar exactamente las líneas que la función acaba de crear
-- (IT-<compra>-001 hasta la última). El resto de la función no cambia.
--
-- Idempotente: create or replace.

create or replace function public.guardar_compra_directa(
  p_id text, p_contrato_id text, p_proveedor_id text, p_proveedor text, p_documento text,
  p_fecha date, p_periodo_control date, p_iva bigint, p_datos jsonb, p_lineas jsonb,
  p_origen text default 'proveedor', p_rendido_por text default null,
  p_estado_pago text default null, p_fecha_pago date default null)
returns text
language plpgsql
set search_path to 'public'
as $function$
declare
  existente record;
  neto_total bigint;
  primera record;
  cuantas int;
  empresa text := public.empresa_actual();
  v_origen text := coalesce(nullif(p_origen, ''), 'proveedor');
begin
  select count(*) into cuantas
    from jsonb_to_recordset(p_lineas) as x(descripcion text, cantidad numeric, precio_unitario bigint)
   where btrim(coalesce(x.descripcion, '')) <> '';
  if cuantas = 0 then
    raise exception 'La compra necesita al menos una línea con descripción.' using errcode = 'check_violation';
  end if;
  if exists (select 1 from jsonb_to_recordset(p_lineas) as x(descripcion text, cantidad numeric, precio_unitario bigint)
              where btrim(coalesce(x.descripcion, '')) <> '' and (coalesce(x.cantidad, 0) <= 0 or coalesce(x.precio_unitario, 0) < 0)) then
    raise exception 'Cada línea necesita una cantidad mayor que cero y un precio que no sea negativo.' using errcode = 'check_violation';
  end if;
  if p_estado_pago is not null and p_estado_pago not in ('pendiente', 'pagada') then
    raise exception 'Estado de pago no válido: %', p_estado_pago using errcode = 'check_violation';
  end if;

  select coalesce(sum(round(x.cantidad * x.precio_unitario)), 0)::bigint into neto_total
    from jsonb_to_recordset(p_lineas) as x(descripcion text, cantidad numeric, precio_unitario bigint)
   where btrim(coalesce(x.descripcion, '')) <> '';

  -- La categoría y el tipo del documento son los de la primera línea, como en la factura de OC.
  select x.descripcion, nullif(x.categoria_id, '') as categoria_id, coalesce(nullif(x.tipo, ''), 'ordinario') as tipo
    into primera
    from jsonb_to_recordset(p_lineas) as x(descripcion text, categoria_id text, tipo text)
   where btrim(coalesce(x.descripcion, '')) <> ''
   limit 1;

  select * into existente from public.compras where empresa_id = empresa and id = p_id;

  if found then
    if existente.orden_id is not null then
      raise exception 'Esta factura viene de una orden de compra: se edita desde el ciclo de la orden.'
        using errcode = 'check_violation';
    end if;

    update public.compras
       set contrato_id = p_contrato_id,
           proveedor_id = nullif(p_proveedor_id, ''),
           proveedor = btrim(p_proveedor),
           documento = nullif(btrim(p_documento), ''),
           detalle = primera.descripcion || case when cuantas > 1 then format(' y %s líneas más', cuantas - 1) else '' end,
           categoria_id = primera.categoria_id,
           tipo = primera.tipo,
           neto = neto_total,
           iva = coalesce(p_iva, 0),
           fecha = p_fecha,
           periodo_control = p_periodo_control,
           datos = coalesce(p_datos, '{}'::jsonb),
           origen = v_origen,
           rendido_por = nullif(btrim(coalesce(p_rendido_por, '')), ''),
           estado_pago = coalesce(p_estado_pago, estado_pago),
           fecha_pago = case when p_estado_pago is null then fecha_pago
                             when p_estado_pago = 'pagada' then coalesce(p_fecha_pago, fecha_pago, current_date)
                             else null end
     where empresa_id = empresa and id = p_id;

    -- Las líneas anteriores de esta compra (sin orden) se reemplazan.
    delete from public.items_compra i
     where i.empresa_id = empresa and i.orden_id is null
       and (i.compra_id = p_id
            or exists (select 1 from public.factura_items fi
                        where fi.empresa_id = i.empresa_id and fi.item_id = i.id and fi.compra_id = p_id));
  else
    insert into public.compras (
      id, contrato_id, proveedor_id, proveedor, documento, detalle, categoria_id, tipo,
      neto, iva, fecha, periodo_control, fecha_factura, estado_pago, fecha_pago, datos, origen, rendido_por
    ) values (
      p_id, p_contrato_id, nullif(p_proveedor_id, ''), btrim(p_proveedor), nullif(btrim(p_documento), ''),
      primera.descripcion || case when cuantas > 1 then format(' y %s líneas más', cuantas - 1) else '' end,
      primera.categoria_id, primera.tipo, neto_total, coalesce(p_iva, 0),
      p_fecha, p_periodo_control, p_fecha, coalesce(p_estado_pago, 'pendiente'),
      case when p_estado_pago = 'pagada' then coalesce(p_fecha_pago, current_date) end,
      coalesce(p_datos, '{}'::jsonb), v_origen, nullif(btrim(coalesce(p_rendido_por, '')), '')
    );
  end if;

  /* Las líneas: recibidas desde ya (al contado) y cubiertas enteras por esta
     compra. El IVA de cada una sigue a su categoría, salvo que la línea diga
     que no es afecta (una boleta de una rendición). */
  insert into public.items_compra (
    id, contrato_id, categoria_id, descripcion, cantidad, unidad, precio_unitario, iva, tipo,
    estado_recepcion, cantidad_recibida, fecha_recepcion,
    tipo_documento, documento, comercio, fecha_documento
  )
  select
    format('IT-%s-%s', p_id, lpad(l.n::text, 3, '0')),
    p_contrato_id,
    nullif(l.categoria_id, ''),
    btrim(l.descripcion),
    l.cantidad,
    coalesce(nullif(btrim(l.unidad), ''), 'UN'),
    l.precio_unitario,
    case when l.afecto is false then 0
         when coalesce(cat.afecta_iva, true) then round(l.cantidad * l.precio_unitario * 0.19)
         else 0 end,
    coalesce(nullif(l.tipo, ''), 'ordinario'),
    'recibido',
    l.cantidad,
    coalesce(l.fecha_documento, p_fecha),
    nullif(l.tipo_documento, ''),
    nullif(btrim(coalesce(l.documento, '')), ''),
    nullif(btrim(coalesce(l.comercio, '')), ''),
    l.fecha_documento
  from (
    select row_number() over () as n, x.*
      from jsonb_to_recordset(p_lineas) as x(
        descripcion text, unidad text, cantidad numeric, precio_unitario bigint, categoria_id text, tipo text,
        afecto boolean, tipo_documento text, documento text, comercio text, fecha_documento date)
     where btrim(coalesce(x.descripcion, '')) <> ''
  ) l
  left join public.categorias_costo cat on cat.empresa_id = empresa and cat.id = nullif(l.categoria_id, '');

  -- En una sentencia aparte: las partes de un WITH no se ven entre sí, y el
  -- trigger que copia el contrato necesita encontrar la línea ya creada.
  /* Exactamente las líneas que se acaban de crear: IT-<compra>-001 … -NNN.
     Antes era «like 'IT-<compra>-%'», y una compra «CO-…-2026-09» también
     agarraba las líneas de «CO-…-2026-09-I177» o «CO-…-2026-09-2»: les ponía
     una segunda factura y la base lo rechazaba («se está facturando más de lo
     pedido»). */
  insert into public.factura_items (compra_id, item_id, contrato_id, cantidad)
  select p_id, i.id, '', i.cantidad
    from public.items_compra i
   where i.empresa_id = empresa
     and i.orden_id is null
     and i.id in (select format('IT-%s-%s', p_id, lpad(g::text, 3, '0')) from generate_series(1, cuantas) g);

  return p_id;
end;
$function$;

grant execute on function public.guardar_compra_directa(text, text, text, text, text, date, date, bigint, jsonb, jsonb, text, text, text, date)
  to authenticated;
