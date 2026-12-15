-- ════════════════════════════════════════════════════════════════════════════
-- 0165 — Corregir una rendición con el reembolso ya pagado
-- ════════════════════════════════════════════════════════════════════════════
--
-- Pedido del usuario (15-12-2026): «si me equivoco no tengo la opción de
-- corregir, a veces me quedan datos por ingresar». Hasta ahora, una rendición
-- con su reembolso pagado no se podía guardar de nuevo (la RN-0001 de Esteban).
--
-- Ahora se corrige todo lo que no mueve plata: N° y RUT del documento, detalle,
-- fecha, categoría, centro de costo, «Activo», comentario. Lo que sigue
-- bloqueado: cambiar el total (ya se pagó), quién rinde y la caja chica.
-- Los gastos se rehacen como siempre (quitar_gastos_de_rendicion): nada más
-- apunta a ellos (revisado en Valar el 15-12: sin cuotas, nóminas, adjuntos ni activos).
--
-- Misma función de la 0159, salvo ese candado. Se puede volver a correr.

begin;

create or replace function public.guardar_rendicion(
  p_id text, p_persona_rut text, p_persona_nombre text, p_fondo_id text, p_fecha date,
  p_observaciones text, p_documentos jsonb)
returns text
language plpgsql
-- Con el permiso de pagos alcanza: escribe en contratos y en Oficina Central aunque
-- quien rinde no edite esos módulos. El permiso y la empresa se revisan acá.
security definer
set search_path to 'public'
as $function$
declare
  empresa text := public.empresa_actual();
  v_id text := nullif(btrim(coalesce(p_id, '')), '');
  v_fondo record;
  v_malo text;
  g record;
  v_compra text;
  v_lineas jsonb;
  v_iva bigint;
  v_fecha date;
  v_antes record;
  v_total_antes bigint;
  v_total_nuevo bigint;
begin
  if empresa is null or not public.tiene_permiso('pagos.programar') then
    raise exception 'No tienes permiso para registrar rendiciones.' using errcode = 'insufficient_privilege';
  end if;
  if btrim(coalesce(p_persona_rut, '')) = '' or btrim(coalesce(p_persona_nombre, '')) = '' then
    raise exception '¿Quién rinde? Falta el RUT o el nombre.' using errcode = 'check_violation';
  end if;
  if p_documentos is null or jsonb_typeof(p_documentos) <> 'array' or jsonb_array_length(p_documentos) = 0 then
    raise exception 'La rendición necesita al menos un documento.' using errcode = 'check_violation';
  end if;

  select format('documento %s', n) into v_malo from public.documentos_de_rendicion(empresa, p_documentos)
   where detalle = '' or fecha is null or monto is null or monto <= 0 or centro = ''
      or tipo_documento not in ('boleta', 'factura', 'otro')
   order by n limit 1;
  if v_malo is not null then
    raise exception 'Revisa el %: necesita detalle, fecha, monto mayor que cero, centro de costo y tipo (boleta, factura u otro).', v_malo
      using errcode = 'check_violation';
  end if;
  select format('documento %s («%s»)', d.n, d.centro) into v_malo from public.documentos_de_rendicion(empresa, p_documentos) d
   where d.centro <> 'OFICINA'
     and not exists (select 1 from public.contratos c where c.empresa_id = empresa and c.id = d.centro)
   order by d.n limit 1;
  if v_malo is not null then
    raise exception 'El centro de costo del % no existe.', v_malo using errcode = 'check_violation';
  end if;
  select format('documento %s', d.n) into v_malo from public.documentos_de_rendicion(empresa, p_documentos) d
   where d.categoria is not null and (
         (d.centro = 'OFICINA' and not exists (select 1 from public.categorias_oficina co where co.empresa_id = empresa and co.id = d.categoria))
      or (d.centro <> 'OFICINA' and not exists (select 1 from public.categorias_costo cc
                                                 where cc.empresa_id = empresa and cc.id = d.categoria and cc.contrato_id = d.centro)))
   order by d.n limit 1;
  if v_malo is not null then
    raise exception 'La categoría del % no es de su centro de costo.', v_malo using errcode = 'check_violation';
  end if;
  select format('documento %s', d.n) into v_malo from public.documentos_de_rendicion(empresa, p_documentos) d
   where d.centro = 'OFICINA' and d.categoria is null order by d.n limit 1;
  if v_malo is not null then
    raise exception 'El % es de Oficina Central y necesita su categoría.', v_malo using errcode = 'check_violation';
  end if;


  if p_fondo_id is not null then
    select * into v_fondo from public.fondos_por_rendir where empresa_id = empresa and id = p_fondo_id;
    if not found or v_fondo.tipo <> 'caja_chica' then
      raise exception 'La caja chica % no existe.', p_fondo_id using errcode = 'check_violation';
    end if;
    if v_fondo.entregado_en is null then
      raise exception 'La caja chica % todavía no se entrega: no se puede rendir.', p_fondo_id using errcode = 'check_violation';
    end if;
  end if;

  if v_id is null then
    insert into public.rendiciones (persona_rut, persona_nombre, fondo_id, fecha, observaciones, documentos)
    values (btrim(p_persona_rut), btrim(p_persona_nombre), p_fondo_id, coalesce(p_fecha, current_date), nullif(btrim(coalesce(p_observaciones, '')), ''), p_documentos)
    returning id into v_id;
  else
    /* 0165: con el reembolso ya pagado se puede corregir todo (N°, RUT, detalle,
       fecha, categoría, centro, activo) menos lo que mueve plata: el total, la
       persona y la caja chica. Lo que falte va en una rendición nueva. */
    if exists (select 1 from public.fondos_por_rendir
                where empresa_id = empresa and tipo = 'reembolso' and rendicion_id = v_id and entregado_en is not null) then
      select * into v_antes from public.rendiciones where empresa_id = empresa and id = v_id;
      select coalesce(sum((x->>'monto')::bigint), 0) into v_total_antes from jsonb_array_elements(v_antes.documentos) x;
      select coalesce(sum((x->>'monto')::bigint), 0) into v_total_nuevo from jsonb_array_elements(p_documentos) x;
      if v_total_nuevo <> v_total_antes then
        raise exception 'El reembolso de esta rendición ya se pagó: puedes corregir los documentos, pero el total tiene que seguir siendo $% (ahora suma $%). Si faltan boletas, van en una rendición nueva.',
          replace(to_char(v_total_antes, 'FM999,999,999,999'), ',', '.'), replace(to_char(v_total_nuevo, 'FM999,999,999,999'), ',', '.')
          using errcode = 'check_violation';
      end if;
      if btrim(p_persona_rut) is distinct from v_antes.persona_rut or p_fondo_id is distinct from v_antes.fondo_id then
        raise exception 'El reembolso de esta rendición ya se pagó: no se puede cambiar quién rinde ni la caja chica.'
          using errcode = 'check_violation';
      end if;
    end if;
    update public.rendiciones
       set persona_rut = btrim(p_persona_rut), persona_nombre = btrim(p_persona_nombre), fondo_id = p_fondo_id,
           fecha = coalesce(p_fecha, fecha), observaciones = nullif(btrim(coalesce(p_observaciones, '')), ''),
           documentos = p_documentos
     where empresa_id = empresa and id = v_id;
    if not found then
      raise exception 'La rendición % no existe.', v_id using errcode = 'no_data_found';
    end if;
    perform public.quitar_gastos_de_rendicion(empresa, v_id);
  end if;

  -- Contratos: un reembolso por contrato y mes, una línea por documento.
  for g in
    select centro, date_trunc('month', fecha)::date as mes
      from public.documentos_de_rendicion(empresa, p_documentos) where centro <> 'OFICINA'
     group by 1, 2 order by 1, 2
  loop
    v_compra := format('RE-%s-%s-%s', g.centro, to_char(g.mes, 'YYYY-MM'), replace(v_id, '-', ''));
    select jsonb_agg(jsonb_build_object(
             'descripcion', d.detalle, 'unidad', 'UN', 'cantidad', 1, 'precio_unitario', d.neto,
             'categoria_id', d.categoria, 'tipo', case when d.es_activo then 'activo' else 'ordinario' end,
             'afecto', d.iva > 0, 'tipo_documento', d.tipo_documento, 'documento', d.documento,
             'comercio', coalesce(d.comercio, '') || case when d.rut is not null then format(' (%s)', d.rut) else '' end,
             'fecha_documento', d.fecha) order by d.fecha, d.n),
           sum(d.iva), max(d.fecha)
      into v_lineas, v_iva, v_fecha
      from public.documentos_de_rendicion(empresa, p_documentos) d where d.centro = g.centro and date_trunc('month', d.fecha)::date = g.mes;

    perform public.guardar_compra_directa(
      v_compra, g.centro, null, btrim(p_persona_nombre), 'Rendición ' || v_id, v_fecha, g.mes, v_iva, '{}'::jsonb,
      v_lineas, 'reembolso', btrim(p_persona_nombre), 'pagada', v_fecha);

    -- El IVA exacto de cada documento (lo pagado menos el neto) y sus observaciones.
    update public.items_compra i
       set iva = d.iva, observaciones = d.observaciones
      from (select dd.*, row_number() over (order by dd.fecha, dd.n) as k
              from public.documentos_de_rendicion(empresa, p_documentos) dd where dd.centro = g.centro and date_trunc('month', dd.fecha)::date = g.mes) d
     where i.empresa_id = empresa and i.id = format('IT-%s-%s', v_compra, lpad(d.k::text, 3, '0'));

    update public.compras
       set rendicion_id = v_id, fondo_id = p_fondo_id, iva = v_iva,
           observaciones = format('Rendición %s de %s.', v_id, btrim(p_persona_nombre))
     where empresa_id = empresa and id = v_compra;
  end loop;

  -- Oficina Central: cada documento en sus egresos, pagado.
  insert into public.egresos_oficina_central (
    empresa_id, categoria, centro_costo, fecha, proveedor, descripcion, documento, neto, iva, estado, fecha_pago,
    observaciones, fondo_id, rendicion_id)
  select empresa, d.categoria, coalesce(d.centro_costo, 'general'), d.fecha, coalesce(d.comercio, btrim(p_persona_nombre)),
         d.detalle, d.documento, d.neto, d.iva, 'pagado', d.fecha,
         concat_ws(' ', format('Rendición %s de %s.', v_id, btrim(p_persona_nombre)),
                   case d.tipo_documento when 'factura' then 'Factura.' when 'boleta' then 'Boleta.' else 'Sin documento.' end,
                   case when d.rut is not null then format('RUT %s.', d.rut) end,
                   d.observaciones),
         p_fondo_id, v_id
    from public.documentos_de_rendicion(empresa, p_documentos) d where d.centro = 'OFICINA'
   order by d.fecha, d.n;

  return v_id;
end;
$function$;

grant execute on function public.guardar_rendicion(text, text, text, text, date, text, jsonb) to authenticated;

commit;

notify pgrst, 'reload schema';
