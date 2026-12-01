-- ============================================================================
-- 0132 — SOLCOT: la solicitud que solo pide precios
--
-- CÓMO SE APLICA: Supabase → SQL Editor del proyecto GRUPO VALAR → pegar
-- entero → Run. Idempotente. Va después de la 0131.
--
-- LO QUE PASABA (30-11-2026):
--
--   Todo entraba como SOLPED. Pero en Valar hay dos pedidos distintos:
--     · SOLPED: «necesito esto», se aprueba, se cotiza, se compra y se recibe.
--     · SOLCOT: «necesito saber cuánto cuesta esto». No se compra: termina
--       cuando Abastecimiento consigue los precios.
--   Una SOLCOT cargada como SOLPED nunca se cerraba, seguía avisando que estaba
--   «sin cotizar» o «en compra», y ensuciaba los números de compras.
--
-- LO QUE CAMBIA:
--
--   1. `solped.tipo` = 'solped' | 'solcot'. Es la MISMA tabla a propósito: el
--      motor de cotizar (pedir cotización SC-…, enviarla, cargar la respuesta,
--      el lector de PDF, el comparativo, lo que aprende el catálogo) cuelga de
--      la solicitud y así sirve para las dos sin duplicarlo. Las solicitudes que
--      ya existen quedan todas como SOLPED (lo confirmó el usuario: todo lo
--      cargado hasta hoy era para comprar).
--
--   2. El ciclo de la SOLCOT:
--        borrador → «Enviar a Abastecimiento» (va directo, SIN aprobación)
--        → por cotizar (estado 'aprobada') → en cotización
--        → cotizada: TERMINA SOLA AL LLEGAR LA TERCERA COTIZACIÓN.
--      Si no se consiguen tres, Abastecimiento la da por terminada con motivo.
--      Nunca pasa por aprobación, compra ni recepción, y nunca lleva una OC:
--      la base lo impide aunque alguien lo intente por fuera de la pantalla.
--
--   3. «Convertir en SOLPED»: cuando con los precios deciden comprar, se crea
--      una SOLPED con los mismos ítems, enlazada a su SOLCOT, que va a
--      aprobación del ADC como cualquier otra. Las cotizaciones RECIBIDAS se
--      copian a la SOLPED: al aprobarla queda «Cotizada» y Abastecimiento elige
--      proveedor y emite la OC sin volver a pedir precios.
--
--   4. Avisos y recordatorios propios: «SOLCOT por cotizar» a quien cotiza, y
--      «Tu SOLCOT ya está cotizada» a quien la pidió. Llevan a la pantalla de
--      SOLCOT, no a la de solicitudes de compra.
-- ============================================================================

-- ─── 1. El tipo de solicitud ────────────────────────────────────────────────

alter table public.solped add column if not exists tipo text not null default 'solped';

do $$
begin
  alter table public.solped add constraint solped_tipo_valido check (tipo in ('solped', 'solcot'));
exception when duplicate_object then null;
end $$;

comment on column public.solped.tipo is
  'solped = solicitud de compra (se aprueba, se compra y se recibe). solcot = solo pedir precios: termina con tres cotizaciones (0132).';

/* La SOLPED que nació de una SOLCOT. Una SOLCOT se convierte una sola vez. */
alter table public.solped add column if not exists origen_solcot_id text;

create unique index if not exists solped_origen_solcot_unico
  on public.solped (empresa_id, origen_solcot_id) where origen_solcot_id is not null;

create index if not exists solped_tipo_idx on public.solped (empresa_id, tipo);

-- ─── 2. Las reglas de la SOLCOT, en la base ─────────────────────────────────
-- En un trigger y no en la pantalla: tienen que valer también para un script,
-- un webhook o alguien que escriba directo por la API.

create or replace function public.reglas_de_solcot()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.tipo is distinct from old.tipo then
    raise exception 'Una solicitud no cambia de tipo. Para comprar lo cotizado, usa «Convertir en SOLPED».';
  end if;

  if new.tipo = 'solcot' then
    if new.estado in ('en-aprobacion', 'en-compra', 'parcial', 'rechazada', 'cerrada') then
      raise exception 'Una SOLCOT solo pide precios: no pasa por aprobación, compra ni recepción.';
    end if;
    if new.origen_solcot_id is not null then
      raise exception 'Solo una SOLPED puede venir de una SOLCOT.';
    end if;
    return new;
  end if;

  /* Una SOLPED que se aprueba y ya trae cotizaciones (la que viene de una
     SOLCOT, o una que se reabrió después de cotizar) no vuelve a «por cotizar»:
     sigue desde donde está. Si no, el recordatorio pediría cotizar algo que ya
     tiene precios. */
  if new.estado = 'aprobada' and (tg_op = 'INSERT' or old.estado is distinct from 'aprobada') then
    if exists (select 1 from public.cotizaciones c
                where c.empresa_id = new.empresa_id and c.solped_id = new.id
                  and c.recibida_en is not null and c.estado <> 'descartada') then
      new.estado := 'cotizada';
    elsif exists (select 1 from public.cotizaciones c
                   where c.empresa_id = new.empresa_id and c.solped_id = new.id) then
      new.estado := 'en-cotizacion';
    end if;
  end if;

  return new;
end $$;

drop trigger if exists solped_reglas_de_solcot on public.solped;
create trigger solped_reglas_de_solcot
  before insert or update of tipo, estado, origen_solcot_id on public.solped
  for each row execute function public.reglas_de_solcot();

/* Una OC nunca sale de una SOLCOT. */
create or replace function public.orden_no_sale_de_solcot()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.solped_id is not null and exists (
    select 1 from public.solped s
     where s.empresa_id = new.empresa_id and s.id = new.solped_id and s.tipo = 'solcot'
  ) then
    raise exception 'Una SOLCOT no genera órdenes de compra. Conviértela en SOLPED para comprar.';
  end if;
  return new;
end $$;

drop trigger if exists ordenes_no_salen_de_solcot on public.ordenes_compra_proveedor;
create trigger ordenes_no_salen_de_solcot
  before insert or update of solped_id on public.ordenes_compra_proveedor
  for each row execute function public.orden_no_sale_de_solcot();

-- ─── 3. La SOLCOT termina con la tercera cotización ─────────────────────────

create or replace function public.recalcular_estado_solcot(p_empresa text, p_solped text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  /* Las cotizaciones con que se da por cotizada. Lo definió el usuario el
     30-11-2026: tres. */
  meta constant integer := 3;
  s record;
  recibidas integer;
  pedidas integer;
  nuevo text;
begin
  if p_solped is null then return; end if;

  select so.id, so.estado, so.motivo_cierre
    into s
    from public.solped so
   where so.empresa_id = p_empresa and so.id = p_solped and so.tipo = 'solcot';

  /* Solo mientras está en manos de Abastecimiento. Una terminada a mano (con
     motivo) ya la cerró una persona y no se toca. */
  if s.id is null
     or s.estado not in ('aprobada', 'en-cotizacion', 'cotizada')
     or (s.estado = 'cotizada' and s.motivo_cierre is not null) then
    return;
  end if;

  select count(*) filter (where c.recibida_en is not null and c.estado <> 'descartada'),
         count(*)
    into recibidas, pedidas
    from public.cotizaciones c
   where c.empresa_id = p_empresa and c.solped_id = p_solped;

  nuevo := case
    when recibidas >= meta then 'cotizada'
    when pedidas > 0 then 'en-cotizacion'
    else 'aprobada'
  end;

  if nuevo <> s.estado then
    update public.solped set estado = nuevo where empresa_id = p_empresa and id = p_solped;
  end if;
end $$;

revoke all on function public.recalcular_estado_solcot(text, text) from public, anon, authenticated;

comment on function public.recalcular_estado_solcot(text, text) is
  'Deja la SOLCOT en «por cotizar», «en cotización» o «cotizada» (desde la tercera cotización recibida) (0132). No toca una terminada a mano.';

create or replace function public.cotizacion_mueve_solcot()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.recalcular_estado_solcot(coalesce(new.empresa_id, old.empresa_id), coalesce(new.solped_id, old.solped_id));
  return coalesce(new, old);
exception when others then
  -- El estado de la SOLCOT es un derivado: nunca debe impedir guardar la cotización.
  raise warning 'cotizacion_mueve_solcot: %', sqlerrm;
  return coalesce(new, old);
end $$;

drop trigger if exists cotizaciones_mueven_solcot on public.cotizaciones;
create trigger cotizaciones_mueven_solcot
  after insert or delete or update of recibida_en, estado on public.cotizaciones
  for each row execute function public.cotizacion_mueve_solcot();

-- ─── 4. Cambiar los ítems de una SOLCOT no la manda a aprobación ────────────
-- Misma función de la 0107, con la SOLCOT afuera: no se aprueba nunca.

create or replace function public.reabrir_solped_modificada()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  cual text := coalesce(new.solped_id, old.solped_id);
  estado_actual text;
  tipo_actual text;
begin
  /* Una corrección que no toca la necesidad no reabre nada. `is distinct from`
     para que un null no esconda un cambio. */
  if tg_op = 'UPDATE'
     and new.solped_id is not distinct from old.solped_id
     and new.cantidad is not distinct from old.cantidad
     and new.unidad is not distinct from old.unidad
     and new.categoria_id is not distinct from old.categoria_id
     and new.articulo_id is not distinct from old.articulo_id then
    return new;
  end if;

  select estado, tipo into estado_actual, tipo_actual from public.solped where id = cual;

  /* Solo importa mientras esté aprobada y todavía no se haya comprado nada.
     Después de que hay órdenes emitidas, cambiar la solicitud es otro problema
     —el de la orden— y devolverla a aprobación no arreglaría nada. */
  if tipo_actual = 'solped' and estado_actual in ('aprobada', 'en-cotizacion', 'cotizada') then
    update public.solped
    set estado = 'en-aprobacion',
        version = version + 1
    where id = cual;
  end if;

  return coalesce(new, old);
end;
$$;

-- ─── 5. Los avisos ──────────────────────────────────────────────────────────
-- Misma función de la 0105, más las ramas de la SOLCOT y la de la SOLPED que se
-- aprueba ya cotizada.

create or replace function public.avisar_cambio_de_solped()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  contrato_nombre text;
  detalle text;
  urgente boolean := new.prioridad = 'urgente'
    or (new.fecha_requerida is not null
        and new.fecha_requerida <= (now() at time zone 'America/Santiago')::date);
  entrada boolean := tg_op = 'INSERT' or old.estado is distinct from new.estado;
  url_solcot text := '/abastecimiento/solcot/?solped=' || new.id;
  mejor record;
begin
  if not entrada then return new; end if;

  select c.nombre into contrato_nombre from public.contratos c where c.id = new.contrato_id;
  detalle := coalesce(new.solicitante_nombre, 'Alguien') || ' · ' || coalesce(contrato_nombre, 'sin contrato')
             || public.texto_de_vencimiento(new.fecha_requerida);

  -- ── SOLCOT ──
  if new.tipo = 'solcot' then
    if new.estado = 'aprobada' then
      perform public.avisar_a(
        array(select public.personas_con_permiso('cotizacion.gestionar', new.empresa_id, new.contrato_id)),
        new.empresa_id, 'solcot.por_cotizar',
        'SOLCOT por cotizar · ' || new.numero, detalle,
        url_solcot, new.id, urgente);

    elsif new.estado = 'cotizada' and new.solicitante_id is not null then
      select cc.proveedor, cc.costo_puesto into mejor
        from public.comparativo_cotizaciones cc
       where cc.solped_id = new.id and cc.recibida_en is not null and cc.estado <> 'descartada'
       order by cc.costo_puesto
       limit 1;
      perform public.avisar_a(array[new.solicitante_id], new.empresa_id, 'solcot.cotizada',
        'Tu SOLCOT ya está cotizada · ' || new.numero,
        case when mejor.proveedor is not null
             then 'Mejor precio: $' || replace(to_char(mejor.costo_puesto, 'FM999,999,999,999'), ',', '.') || ' neto puesto en obra (' || mejor.proveedor || '). Si se compra, conviértela en SOLPED.'
             else coalesce(new.motivo_cierre, 'Revisa las cotizaciones en la SOLCOT.') end,
        url_solcot, new.id, false);
    end if;
    return new;
  end if;

  -- ── SOLPED ──
  if new.estado = 'en-aprobacion' then
    perform public.avisar_a(
      array(select public.personas_con_permiso('solped.aprobar', new.empresa_id, new.contrato_id)),
      new.empresa_id, 'solped.por_aprobar',
      'Solicitud por aprobar · ' || new.numero, detalle,
      '/abastecimiento/solped/', new.id, urgente);

  elsif new.estado = 'borrador' and tg_op = 'INSERT' and new.pagnol_solicitud_id is not null then
    perform public.avisar_a(
      array(select public.personas_con_permiso('solped.crear', new.empresa_id, new.contrato_id)),
      new.empresa_id, 'solped.desde_pagnol',
      'Llegó una solicitud desde Pagnol · ' || new.numero, detalle || ' · revísala y envíala a aprobación',
      '/abastecimiento/solped/', new.id, urgente);

  elsif new.estado = 'aprobada'
     or (new.estado in ('cotizada', 'en-cotizacion') and tg_op = 'UPDATE' and old.estado = 'en-aprobacion') then
    /* Aprobada ya con cotizaciones (la que viene de una SOLCOT): lo que falta
       no es cotizar sino elegir proveedor y emitir la orden. */
    perform public.avisar_a(
      array(select public.personas_con_permiso('cotizacion.gestionar', new.empresa_id, new.contrato_id)),
      new.empresa_id, 'solped.aprobada',
      case new.estado
        when 'cotizada' then 'Solicitud aprobada y ya cotizada: elige proveedor · '
        when 'en-cotizacion' then 'Solicitud aprobada, con cotizaciones pendientes · '
        else 'Solicitud aprobada: hay que cotizar · '
      end || new.numero,
      detalle,
      '/abastecimiento/solped/', new.id, urgente);
    if new.solicitante_id is not null then
      perform public.avisar_a(array[new.solicitante_id], new.empresa_id, 'solped.aprobada_solicitante',
        'Tu solicitud fue aprobada · ' || new.numero, 'Abastecimiento ya puede comprarla.',
        '/abastecimiento/solped/', new.id, false);
    end if;

  elsif new.estado = 'rechazada' and new.solicitante_id is not null then
    perform public.avisar_a(array[new.solicitante_id], new.empresa_id, 'solped.rechazada',
      'Tu solicitud fue rechazada · ' || new.numero, coalesce(new.motivo_cierre, 'Revisa el motivo en la solicitud.'),
      '/abastecimiento/solped/', new.id, false);
  end if;

  return new;
exception when others then
  -- Pase lo que pase con el aviso, la solicitud se guarda.
  raise warning 'avisar_cambio_de_solped: %', sqlerrm;
  return new;
end $$;

-- ─── 6. El recordatorio ─────────────────────────────────────────────────────
-- Misma función de la 0105; la SOLCOT por cotizar también recuerda, con su
-- propio título y su propia dirección.

create or replace function public.recordar_solpeds()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  ahora timestamp := now() at time zone 'America/Santiago';
  s record;
  quienes uuid[];
  cuantas integer := 0;
  clave text;
  titulo text;
  tipo_aviso text;
  url text;
  espera interval;
  urgente boolean;
begin
  -- Solo de 8:00 a 20:00 de Chile.
  if extract(hour from ahora) < 8 or extract(hour from ahora) >= 20 then
    return 0;
  end if;

  for s in
    select so.id, so.numero, so.empresa_id, so.contrato_id, so.estado, so.prioridad, so.tipo,
           so.fecha_requerida, so.solicitante_nombre, c.nombre as contrato
      from public.solped so
      left join public.contratos c on c.id = so.contrato_id
     where so.estado in ('en-aprobacion', 'aprobada')
  loop
    urgente := s.prioridad = 'urgente'
               or (s.fecha_requerida is not null and s.fecha_requerida <= ahora::date);
    espera := case when urgente then interval '2 hours' else interval '4 hours' end;

    if s.tipo = 'solcot' then
      clave := 'cotizacion.gestionar';
      titulo := 'SOLCOT SIN COTIZAR · ' || s.numero;
      tipo_aviso := 'solcot.recordatorio';
      url := '/abastecimiento/solcot/?solped=' || s.id;
    elsif s.estado = 'en-aprobacion' then
      clave := 'solped.aprobar';
      titulo := 'SIGUE POR APROBAR · ' || s.numero;
      tipo_aviso := 'solped.recordatorio';
      url := '/abastecimiento/solped/';
    else
      clave := 'cotizacion.gestionar';
      titulo := 'SIGUE SIN COTIZAR · ' || s.numero;
      tipo_aviso := 'solped.recordatorio';
      url := '/abastecimiento/solped/';
    end if;

    /* A quien le toca y no ha recibido NINGÚN aviso de esta solicitud en el
       tiempo de espera (ni el primero ni un recordatorio). */
    select array_agg(p) into quienes
      from public.personas_con_permiso(clave, s.empresa_id, s.contrato_id) as p
     where not exists (
       select 1 from public.notificaciones n
        where n.usuario_id = p and n.referencia = s.id
          and n.tipo in ('solped.por_aprobar', 'solped.aprobada', 'solped.recordatorio',
                         'solcot.por_cotizar', 'solcot.recordatorio')
          and n.creado_en > now() - espera);

    if quienes is not null then
      perform public.avisar_a(
        quienes, s.empresa_id, tipo_aviso, titulo,
        coalesce(s.solicitante_nombre, 'Alguien') || ' · ' || coalesce(s.contrato, 'sin contrato')
          || public.texto_de_vencimiento(s.fecha_requerida),
        url, s.id, urgente);
      cuantas := cuantas + cardinality(quienes);
    end if;
  end loop;

  return cuantas;
end $$;

revoke all on function public.recordar_solpeds() from public, anon, authenticated;

-- ─── 7. La lista: el tipo y el enlace entre SOLCOT y SOLPED ─────────────────
-- `create or replace` y las columnas nuevas AL FINAL: `expediente_solped` y
-- otras cuelgan de esta vista (la lección de la 0026/0028).

create or replace view public.solped_resumen
with (security_invoker = true) as
  select
    s.id, s.numero, s.contrato_id, c.nombre as contrato, s.solicitante_nombre, s.solicitante_cargo,
    s.area, s.fecha_emision, s.fecha_requerida, s.tipo_gasto, s.prioridad, s.estado,
    count(i.id)::integer as items,
    coalesce(sum(i.cantidad), 0::numeric) as cantidad_pedida,
    coalesce(sum(ic.cantidad), 0::numeric) as cantidad_comprada,
    coalesce(sum(ic.cantidad_recibida), 0::numeric) as cantidad_recibida,
    coalesce(sum(ic.neto), 0::numeric)::bigint as comprado_neto,
    current_date - s.fecha_emision as dias_abierta,
    s.anexo_id,
    -- Nuevas (0132)
    s.tipo,
    s.origen_solcot_id,
    (select o.numero from public.solped o
      where o.empresa_id = s.empresa_id and o.id = s.origen_solcot_id) as origen_solcot_numero,
    (select g.id from public.solped g
      where g.empresa_id = s.empresa_id and g.origen_solcot_id = s.id) as solped_generada_id,
    (select g.numero from public.solped g
      where g.empresa_id = s.empresa_id and g.origen_solcot_id = s.id) as solped_generada_numero,
    (select count(*) from public.cotizaciones q
      where q.empresa_id = s.empresa_id and q.solped_id = s.id
        and q.recibida_en is not null and q.estado <> 'descartada')::integer as cotizaciones_recibidas,
    s.motivo_cierre
  from public.solped s
  join public.contratos c on c.id = s.contrato_id
  left join public.solped_items i on i.solped_id = s.id
  left join public.items_compra ic on ic.solped_item_id = i.id
  group by s.empresa_id, s.id, c.nombre;

-- ─── 8. Convertir una SOLCOT en SOLPED ──────────────────────────────────────
--
-- p_solcot   la SOLCOT
-- p_id       el código de la SOLPED nueva (SP-<contrato>-<n>), lo propone la app
-- p_numero   su número (SOLPED-<código>-<n>), lo propone la app con la serie del
--            contrato, igual que al crear una a mano
--
-- Todo en una transacción: o queda la SOLPED con sus ítems y sus cotizaciones,
-- o no queda nada. Corre con los permisos de quien la llama (security invoker):
-- quien no puede escribir solicitudes de ese contrato no puede convertir.

create or replace function public.convertir_solcot_en_solped(p_solcot text, p_id text, p_numero text)
returns text
language plpgsql
security invoker
set search_path = public
as $$
declare
  empresa text := public.empresa_actual();
  s public.solped;
  fila jsonb;
  columnas text;
  q record;
  qi record;
  nueva_cot text;
  n_cot integer := 0;
  n_item integer;
  /* Las columnas calculadas (el `neto` de cada línea) no se insertan: las
     calcula la base. Se leen del catálogo para no depender de cuáles son hoy. */
  generadas_cot text[] := coalesce((select array_agg(column_name::text) from information_schema.columns
    where table_schema = 'public' and table_name = 'cotizaciones' and is_generated = 'ALWAYS'), '{}');
  generadas_item text[] := coalesce((select array_agg(column_name::text) from information_schema.columns
    where table_schema = 'public' and table_name = 'cotizacion_items' and is_generated = 'ALWAYS'), '{}');
begin
  if coalesce(btrim(p_id), '') = '' or coalesce(btrim(p_numero), '') = '' then
    raise exception 'Falta el número de la SOLPED nueva.';
  end if;

  select * into s from public.solped where empresa_id = empresa and id = p_solcot for update;
  if s.id is null or s.tipo <> 'solcot' then
    raise exception 'No se encontró la SOLCOT %.', p_solcot;
  end if;
  if s.estado in ('borrador', 'anulada') then
    raise exception 'La SOLCOT % todavía no se ha cotizado (está en %).', s.numero, s.estado;
  end if;
  if exists (select 1 from public.solped g where g.empresa_id = empresa and g.origen_solcot_id = s.id) then
    raise exception 'La SOLCOT % ya se convirtió en SOLPED.', s.numero;
  end if;

  /* La cabecera: lo mismo que pidió quien hizo la SOLCOT, como SOLPED nueva
     que va a aprobación. Se quitan las columnas que son propias de cada
     documento o que pone la base. */
  fila := (to_jsonb(s) - array['creado_en', 'actualizado_en', 'creado_por', 'actualizado_por',
                               'motivo_cierre', 'version', 'pagnol_solicitud_id', 'pagnol_solicitud_codigo', 'origen'])
          || jsonb_build_object(
               'id', p_id, 'numero', p_numero, 'tipo', 'solped', 'estado', 'en-aprobacion',
               'origen_solcot_id', s.id, 'fecha_emision', current_date,
               'observaciones', btrim(coalesce(s.observaciones, '') || E'\n' || 'Desde ' || s.numero || '.'));
  select string_agg(quote_ident(k), ', ') into columnas
    from jsonb_object_keys(fila) as k
   where k in (select column_name from information_schema.columns
                where table_schema = 'public' and table_name = 'solped' and is_generated = 'NEVER');
  execute format('insert into public.solped (%1$s) select %1$s from jsonb_populate_record(null::public.solped, $1)', columnas)
    using fila;

  /* Los ítems, con la misma línea: así se reconocen en las cotizaciones. */
  insert into public.solped_items (empresa_id, id, solped_id, linea, articulo_id, pagnol_material_id, descripcion,
                                   unidad, cantidad, categoria_id, categoria_oficina, observacion)
  select i.empresa_id, 'SPI-' || p_id || '-' || lpad(i.linea::text, 3, '0'), p_id, i.linea, i.articulo_id,
         i.pagnol_material_id, i.descripcion, i.unidad, i.cantidad, i.categoria_id, i.categoria_oficina, i.observacion
    from public.solped_items i
   where i.empresa_id = empresa and i.solped_id = s.id;

  /* Las cotizaciones que ya respondieron, con sus precios. Las que siguen
     esperando se quedan en la SOLCOT: el proveedor responde a esa. */
  for q in
    select * from public.cotizaciones c
     where c.empresa_id = empresa and c.solped_id = s.id
       and c.recibida_en is not null and c.estado <> 'descartada'
     order by c.id
  loop
    n_cot := n_cot + 1;
    nueva_cot := 'COT-' || p_id || '-' || lpad(n_cot::text, 2, '0');
    perform interno.insertar_fila('cotizaciones',
      (to_jsonb(q) - array['creado_en', 'actualizado_en', 'creado_por', 'actualizado_por'] - generadas_cot)
      || jsonb_build_object('id', nueva_cot, 'solped_id', p_id, 'estado', 'recibida',
                            'seleccionada', false, 'motivo_seleccion', null));

    n_item := 0;
    for qi in
      select ci.*, i.linea
        from public.cotizacion_items ci
        join public.solped_items i on i.empresa_id = ci.empresa_id and i.id = ci.solped_item_id
       where ci.empresa_id = empresa and ci.cotizacion_id = q.id
       order by i.linea, ci.id
    loop
      n_item := n_item + 1;
      perform interno.insertar_fila('cotizacion_items',
        (to_jsonb(qi) - array['linea', 'creado_en', 'actualizado_en', 'creado_por', 'actualizado_por'] - generadas_item)
        || jsonb_build_object('id', nueva_cot || '-' || lpad(n_item::text, 3, '0'),
                              'cotizacion_id', nueva_cot,
                              'solped_item_id', 'SPI-' || p_id || '-' || lpad(qi.linea::text, 3, '0')));
    end loop;
  end loop;

  return p_id;
end $$;

revoke all on function public.convertir_solcot_en_solped(text, text, text) from public, anon;
grant execute on function public.convertir_solcot_en_solped(text, text, text) to authenticated;

comment on function public.convertir_solcot_en_solped(text, text, text) is
  'Crea una SOLPED en aprobación con los ítems y las cotizaciones recibidas de una SOLCOT, enlazada a ella (0132).';

notify pgrst, 'reload schema';
