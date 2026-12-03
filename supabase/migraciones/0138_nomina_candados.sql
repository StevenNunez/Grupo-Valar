-- ════════════════════════════════════════════════════════════════════════════
-- 0138 — Nómina de pago: dos candados que faltaban
-- ════════════════════════════════════════════════════════════════════════════
--
-- CÓMO SE APLICA: Supabase → SQL Editor → pegar entero → Run. Idempotente.
-- Va después de la 0137.
--
-- Salieron al probar la 0137 en el demo (02-12-2026):
--   · La base dejaba poner en una nómina nueva una factura ya pagada (la
--     pantalla no la ofrece, pero la base tiene que impedirlo igual), o un
--     fondo por rendir ya entregado.
--   · Una nómina pagada decía «reábrela para cambiarla», y una pagada no se
--     reabre.
--
-- Las dos funciones se reescriben desde su definición de la 0137.

begin;

create or replace function public.nominas_pago_guardia()
returns trigger language plpgsql set search_path = public as $$
begin
  if coalesce(current_setting('nomina.rpc', true), '') = 'si' then return new; end if;
  if tg_op = 'INSERT' then
    if new.estado <> 'borrador' then raise exception 'Una nómina nace en borrador.'; end if;
    new.archivo_nombre := null; new.archivo_txt := null; new.generada_en := null; new.generada_por := null;
    new.pagada_en := null; new.marcada_pagada_por := null;
    return new;
  end if;
  if old.estado = 'pagada' then
    raise exception 'La nómina % ya está pagada: no se cambia.', old.id;
  elsif old.estado = 'anulada' then
    raise exception 'La nómina % está anulada: no se cambia.', old.id;
  elsif old.estado <> 'borrador' then
    raise exception 'La nómina % ya se generó: reábrela para cambiarla.', old.id;
  end if;
  if (new.estado, new.archivo_nombre, new.archivo_txt, new.total, new.transferencias, new.generada_en,
      new.generada_por, new.pagada_en, new.marcada_pagada_por)
     is distinct from
     (old.estado, old.archivo_nombre, old.archivo_txt, old.total, old.transferencias, old.generada_en,
      old.generada_por, old.pagada_en, old.marcada_pagada_por) then
    raise exception 'El estado de la nómina cambia al generarla, marcarla pagada, reabrirla o anularla.';
  end if;
  return new;
end;
$$;


create or replace function public.nominas_pago_lineas_guardia()
returns trigger language plpgsql set search_path = public as $$
declare
  v_empresa text;
  v_nomina text;
  v_estado text;
  v_otra text;
  v_cuotas_abiertas int;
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
               else l.fondo_id = new.fondo_id end)
   limit 1;
  if v_otra is not null then
    raise exception 'Este pago ya está en la nómina %.', v_otra;
  end if;
  return new;
end;
$$;


commit;
