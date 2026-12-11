-- ============================================================================
-- 0160 · Una ficha por equipo, y las fechas las pone el acta
--
-- CÓMO SE APLICA: Supabase → SQL Editor del proyecto GRUPO VALAR → pegar entero
-- → Run. Idempotente. Va DESPUÉS de la 0159.
--
-- Caso del 11-12-2026: la OC22-001214 (Tecno Fast, ZN116) pidió 5 contenedores
-- en una sola OC. Llegaron 4, en días distintos, y cada uno necesita su acta,
-- su número y su fecha. Una ficha con «5 ×» no sirve para eso.
--
--   1. `separar_arriendo(id)`: una ficha con N equipos queda en N fichas de 1,
--      cada una con los mismos documentos que la pagan (OC, contado o EDP).
--      La ficha original se queda con sus actas y adjuntos.
--   2. Al firmar un acta:
--        · de ENTREGA → «Arrendado desde» pasa a ser la fecha de la primera
--          entrega firmada (el día en que de verdad llegó, no el de la OC);
--        · de DEVOLUCIÓN → «Devuelto el» pasa a ser la fecha de la devolución.
--      Si la fecha choca con la ficha (entrega después del término o de la
--      devolución; devolución antes del inicio), la ficha no se toca.
--
-- No cambia costos: el costo sigue en la OC. Mismos permisos que la ficha
-- (lo hace quien puede emitir órdenes, 0135).
-- ============================================================================

begin;

-- ─── 1. Separar una ficha en una por equipo ─────────────────────────────────

create or replace function public.separar_arriendo(p_id text)
returns text[]
language plpgsql
security invoker
set search_path = public
as $$
declare
  a public.arriendos;
  n integer;
  nuevo text;
  nuevos text[] := '{}';
begin
  if not public.tiene_permiso('ordenes.emitir') then
    raise exception 'Solo Abastecimiento puede separar un arriendo.';
  end if;

  select * into a from public.arriendos
   where empresa_id = public.empresa_actual() and id = p_id
   for update;
  if not found then raise exception 'No se encontró el arriendo %.', p_id; end if;

  if a.cantidad <> trunc(a.cantidad) then
    raise exception 'La ficha tiene % equipos: solo se separa una cantidad entera.', a.cantidad;
  end if;
  n := a.cantidad::integer;
  if n < 2 then raise exception 'La ficha ya es de un solo equipo.'; end if;
  if n > 50 then raise exception 'Son % equipos: sepáralos en grupos más chicos (máximo 50).', n; end if;

  for i in 2..n loop
    insert into public.arriendos (
      empresa_id, tipo, descripcion, identificador, cantidad, proveedor_id, proveedor, referencia,
      contrato_id, anexo_id, faena, modalidad, moneda, tarifa, unidades_mes, con_operador,
      con_combustible, inicio, termino, devuelto_el, observaciones, estado_operacion
    ) values (
      a.empresa_id, a.tipo, a.descripcion, null, 1, a.proveedor_id, a.proveedor, a.referencia,
      a.contrato_id, a.anexo_id, a.faena, a.modalidad, a.moneda, a.tarifa, a.unidades_mes, a.con_operador,
      a.con_combustible, a.inicio, a.termino, a.devuelto_el,
      concat_ws(E'\n', a.observaciones, format('Separada de %s (equipo %s de %s).', a.id, i, n)),
      a.estado_operacion
    ) returning id into nuevo;

    insert into public.arriendo_respaldos (empresa_id, arriendo_id, orden_id, compra_id, servicio_id, desde, hasta, observaciones)
    select r.empresa_id, nuevo, r.orden_id, r.compra_id, r.servicio_id, r.desde, r.hasta, r.observaciones
      from public.arriendo_respaldos r
     where r.empresa_id = a.empresa_id and r.arriendo_id = a.id;

    nuevos := nuevos || nuevo;
  end loop;

  update public.arriendos
     set cantidad = 1,
         observaciones = concat_ws(E'\n', observaciones, format('Equipo 1 de %s (separada el %s).', n, to_char(current_date, 'DD-MM-YYYY')))
   where empresa_id = a.empresa_id and id = a.id;

  return nuevos;
end;
$$;

comment on function public.separar_arriendo(text) is
  'Deja una ficha de N equipos en N fichas de 1, con los mismos respaldos. La original conserva actas y adjuntos (0160).';

revoke all on function public.separar_arriendo(text) from public, anon;
grant execute on function public.separar_arriendo(text) to authenticated;

-- ─── 2. El acta firmada pone las fechas de la ficha ─────────────────────────

create or replace function public.fechas_del_acta()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  primera date;
begin
  -- Solo cuando el acta queda firmada (al crearla firmada o al firmarla después).
  if new.firmado_en is null or (tg_op = 'UPDATE' and old.firmado_en is not null) then
    return new;
  end if;

  if new.tipo = 'entrega' then
    select min(fecha) into primera
      from public.arriendo_actas
     where empresa_id = new.empresa_id and arriendo_id = new.arriendo_id
       and tipo = 'entrega' and firmado_en is not null;
    update public.arriendos
       set inicio = primera
     where empresa_id = new.empresa_id and id = new.arriendo_id
       and inicio is distinct from primera
       and (termino is null or termino >= primera)
       and (devuelto_el is null or devuelto_el >= primera);
  else
    update public.arriendos
       set devuelto_el = new.fecha
     where empresa_id = new.empresa_id and id = new.arriendo_id
       and devuelto_el is distinct from new.fecha
       and inicio <= new.fecha;
  end if;
  return new;
end;
$$;

drop trigger if exists arriendo_actas_fechas on public.arriendo_actas;
create trigger arriendo_actas_fechas after insert or update of firmado_en on public.arriendo_actas
  for each row execute function public.fechas_del_acta();

commit;

notify pgrst, 'reload schema';
