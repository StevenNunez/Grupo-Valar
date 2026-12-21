-- ============================================================================
-- 0167 — Un solo «Llegó…» por recepción
--
-- CÓMO SE APLICA: Supabase → SQL Editor del proyecto GRUPO VALAR → pegar
-- entero → Run. Idempotente. Va después de la 0166.
--
-- LO QUE PASABA (16-12-2026):
--
--   Una recepción de varias líneas recalcula la solicitud una vez por línea.
--   Con la primera línea la solicitud queda «parcial» y avisa «Llegó una parte
--   de tu solicitud»; con la última, «por entregar» y avisa «Llegó lo de tu
--   solicitud». Al solicitante le llegaban los dos en el mismo segundo, aunque
--   había llegado todo.
--
-- LO QUE CAMBIA:
--
--   1. El aviso nuevo reemplaza al anterior de la misma solicitud:
--      - el de la misma operación se borra (todavía no salió: el push se manda
--        al confirmar, y sin la fila no hay nada que mandar);
--      - uno anterior sin leer se da por leído: lo que vale es el último.
--   2. Los dobles que ya quedaron: se deja sin leer solo el último de cada
--      solicitud y persona.
-- ============================================================================

begin;

-- ─── 1. El estado de la solicitud (igual que en la 0166, salvo el aviso) ────

create or replace function public.recalcular_estado_solped(p_empresa text, p_solped text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  s record;
  ordenes integer;
  sin_terminar integer;
  con_llegadas integer;
  items_sin_comprar integer;
  falta_entregar boolean;
  nuevo text;
  llegada record;
begin
  if p_solped is null then return; end if;

  select so.id, so.numero, so.estado, so.motivo_cierre, so.solicitante_id, so.empresa_id, so.tipo
    into s
    from public.solped so
   where so.empresa_id = p_empresa and so.id = p_solped;

  /* Solo desde que hay compra. Antes manda el flujo de aprobación y cotización;
     y una solicitud cerrada a mano (con motivo) ya la terminó una persona. */
  if s.id is null
     or s.tipo = 'solcot'
     or s.estado not in ('en-compra', 'parcial', 'por-entregar', 'cerrada')
     or (s.estado = 'cerrada' and s.motivo_cierre is not null) then
    return;
  end if;

  select count(*),
         count(*) filter (where o.estado not in ('recibida', 'cerrada')),
         count(*) filter (where o.estado in ('parcial', 'recibida', 'cerrada'))
    into ordenes, sin_terminar, con_llegadas
    from public.ordenes_compra_proveedor o
   where o.empresa_id = p_empresa and o.solped_id = p_solped and o.estado <> 'anulada';

  /* Lo pedido que todavía no está en ninguna orden vigente. */
  select count(*) into items_sin_comprar
    from public.solped_items i
   where i.empresa_id = p_empresa and i.solped_id = p_solped
     and i.cantidad > coalesce((
       select sum(ic.cantidad)
         from public.items_compra ic
         join public.ordenes_compra_proveedor o
           on o.empresa_id = ic.empresa_id and o.id = ic.orden_id
        where ic.empresa_id = i.empresa_id and ic.solped_item_id = i.id
          and o.estado <> 'anulada'), 0);

  /* Lo que llegó a Valar y quien pidió todavía no confirma (0166). */
  falta_entregar := s.solicitante_id is not null and exists (
    select 1 from public.entrega_por_item(p_empresa, p_solped) e where e.por_entregar > 0);

  nuevo := case
    when ordenes > 0 and sin_terminar = 0 and items_sin_comprar = 0 then
      case when falta_entregar then 'por-entregar' else 'cerrada' end
    when con_llegadas > 0 then 'parcial'
    else 'en-compra'
  end;

  if nuevo = s.estado then return; end if;

  update public.solped set estado = nuevo where empresa_id = p_empresa and id = p_solped;

  if s.solicitante_id is null then return; end if;

  if nuevo = 'cerrada' and s.estado <> 'por-entregar' then
    perform public.avisar_a(array[s.solicitante_id], s.empresa_id, 'solped.recibida',
      'Llegó todo lo de tu solicitud · ' || s.numero,
      'Todas sus órdenes de compra están recibidas. La solicitud quedó cerrada.',
      '/abastecimiento/solped/', s.id, false);
  elsif nuevo in ('parcial', 'por-entregar') and falta_entregar then
    /* Quién lo recibió en Valar y cuándo: la última llegada. */
    select r.fecha, r.recibido_por, r.origen
      into llegada
      from public.recepciones r
     where r.empresa_id = p_empresa
       and r.orden_id in (select public.ordenes_de_solped(p_empresa, p_solped))
     order by r.fecha desc, r.creado_en desc
     limit 1;

    /* El aviso nuevo reemplaza al anterior (0167): una recepción de varias
       líneas pasa por acá una vez por línea. El de esta misma operación se
       borra antes de que salga su push; uno anterior sin leer queda leído. */
    delete from public.notificaciones n
     where n.empresa_id = s.empresa_id and n.referencia = s.id
       and n.usuario_id = s.solicitante_id and n.tipo = 'solped.por_entregar'
       and n.creado_en = now();
    update public.notificaciones n
       set leida_en = now()
     where n.empresa_id = s.empresa_id and n.referencia = s.id
       and n.usuario_id = s.solicitante_id and n.tipo = 'solped.por_entregar'
       and n.leida_en is null;

    perform public.avisar_a(array[s.solicitante_id], s.empresa_id, 'solped.por_entregar',
      case when nuevo = 'por-entregar' then 'Llegó lo de tu solicitud · ' else 'Llegó una parte de tu solicitud · ' end || s.numero,
      coalesce(
        case when llegada.origen = 'pagnol' then 'Lo recibió el pañol'
             when nullif(btrim(coalesce(llegada.recibido_por, '')), '') is not null then 'Lo recibió ' || btrim(llegada.recibido_por)
        end || ' el ' || to_char(llegada.fecha, 'DD-MM') || '. ',
        '')
        || 'Cuando te lo entreguen, confírmalo en la solicitud.',
      '/abastecimiento/solped/', s.id, false);
  end if;
end $$;

revoke all on function public.recalcular_estado_solped(text, text) from public, anon, authenticated;

comment on function public.recalcular_estado_solped(text, text) is
  'Deja la solicitud en «en compra», «recepción parcial», «por entregarte» o «cerrada» según sus órdenes y lo que confirmó quien pidió (0123, 0166). Un solo aviso «Llegó…» vigente por solicitud (0167). No toca una cerrada a mano.';

-- ─── 2. Los dobles que ya quedaron ──────────────────────────────────────────

update public.notificaciones n
   set leida_en = now()
 where n.tipo = 'solped.por_entregar'
   and n.leida_en is null
   and exists (
     select 1 from public.notificaciones o
      where o.tipo = 'solped.por_entregar'
        and o.leida_en is null
        and o.usuario_id = n.usuario_id
        and o.referencia = n.referencia
        and o.id <> n.id
        and (o.creado_en > n.creado_en
             or (o.creado_en = n.creado_en
                 and n.titulo like 'Llegó una parte%'
                 and o.titulo like 'Llegó lo de%')));

notify pgrst, 'reload schema';

commit;
