-- ============================================================================
-- 0157 — El número de la OC lo asigna la base: correlativo de toda la empresa
--
-- CÓMO SE APLICA: Supabase → SQL Editor del proyecto GRUPO VALAR → pegar
-- entero → Run. Idempotente. Va después de la 0156.
--
-- POR QUÉ. El número lo proponía la pantalla al abrir el formulario (el mayor
-- + 1) y se podía cambiar a mano. La base solo impedía repetirlo dentro del
-- mismo contrato. Así nació la OC22-001250 dos veces (Misceláneos y ZN86, el
-- 04-12-2026): un formulario abierto con un número que otra persona ya había
-- usado, en otro contrato.
--
-- AHORA.
--   · Al crear una OC, la base le pone el siguiente número de la empresa
--     (OC22-001258, OC22-001259…), con un candado por empresa: dos personas
--     guardando a la vez no sacan el mismo. Lo que mande la pantalla se ignora.
--   · El código interno (OCP-<contrato>-<6 dígitos>) se arma con ese número.
--   · El número ya no se cambia después de creada la OC.
--   · Una OC ya no se borra: se anula o se modifica.
--   · Un índice único impide repetir un número dentro de la empresa. La pareja
--     OC22-001250 ya emitida queda como única excepción (las dos son válidas).
--   · Los scripts con la clave de servicio (el demo) pueden seguir poniendo su
--     número; si no lo traen, también se les asigna.
--
-- Cada empresa (Valar, demo) lleva su propio correlativo.
-- ============================================================================

create or replace function interno.numerar_orden_de_compra()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  ultimo integer;
  prefijo text;
  digitos integer;
  base text;
  v_id text;
  sufijo integer := 2;
begin
  -- Scripts con la clave de servicio o el SQL Editor: respetan el número que traen.
  if coalesce(auth.role(), '') <> 'authenticated' and coalesce(new.numero, '') <> '' then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtext('oc-numero:' || coalesce(new.empresa_id, '')));

  -- El mayor número de la empresa, comparando la parte numérica (no el texto).
  select (regexp_match(o.numero, '^(.*-)(\d+)$'))[1],
         length((regexp_match(o.numero, '^(.*-)(\d+)$'))[2]),
         ((regexp_match(o.numero, '^(.*-)(\d+)$'))[2])::integer
    into prefijo, digitos, ultimo
    from public.ordenes_compra_proveedor o
   where o.empresa_id = new.empresa_id
     and o.numero ~ '^.*-\d+$'
   order by ((regexp_match(o.numero, '^(.*-)(\d+)$'))[2])::integer desc
   limit 1;

  new.numero := coalesce(prefijo, 'OC22-')
             || lpad((coalesce(ultimo, 1128) + 1)::text, greatest(coalesce(digitos, 6), 6), '0');

  -- El código interno sale del contrato y de los últimos 6 dígitos del número.
  base := 'OCP-' || regexp_replace(new.contrato_id, '^C-', '') || '-' || right(regexp_replace(new.numero, '\D', '', 'g'), 6);
  v_id := base;
  while exists (select 1 from public.ordenes_compra_proveedor where id = v_id) loop
    v_id := base || '-' || sufijo;
    sufijo := sufijo + 1;
  end loop;
  new.id := v_id;

  -- Para que crear_orden_desde_cotizacion sepa con qué código quedó.
  perform set_config('valar.ultima_oc', v_id, true);
  return new;
end;
$$;

drop trigger if exists numerar_orden_de_compra on public.ordenes_compra_proveedor;
create trigger numerar_orden_de_compra
  before insert on public.ordenes_compra_proveedor
  for each row execute function interno.numerar_orden_de_compra();

-- El número no se cambia después (salvo con la clave de servicio o desde el SQL Editor).
create or replace function interno.numero_de_oc_no_se_cambia()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.numero is distinct from old.numero and coalesce(auth.role(), '') = 'authenticated' then
    raise exception 'El número de la OC lo asigna la plataforma y no se cambia (% sigue siendo %).', old.id, old.numero;
  end if;
  return new;
end;
$$;

drop trigger if exists numero_de_oc_no_se_cambia on public.ordenes_compra_proveedor;
create trigger numero_de_oc_no_se_cambia
  before update of numero on public.ordenes_compra_proveedor
  for each row execute function interno.numero_de_oc_no_se_cambia();

-- Una OC no se borra: se anula o se modifica (decisión del 09-12-2026). Borrarla
-- dejaba un hueco en el correlativo y se perdía la historia. Desde la plataforma
-- nadie puede, ni Soporte; queda solo el SQL Editor para un caso extremo.
create or replace function interno.oc_no_se_borra()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') = 'authenticated' then
    raise exception 'Las órdenes de compra no se borran: anúlala (estado «Anulada») o modifícala. % sigue en la serie.', old.numero;
  end if;
  return old;
end;
$$;

drop trigger if exists oc_no_se_borra on public.ordenes_compra_proveedor;
create trigger oc_no_se_borra
  before delete on public.ordenes_compra_proveedor
  for each row execute function interno.oc_no_se_borra();

-- Ya no hay botón que la llame (0087).
drop function if exists public.eliminar_orden_completa(text);

-- Un número, una OC por empresa. La OC22-001250 de ZN86 queda fuera: ya se emitió.
create unique index if not exists ordenes_compra_numero_por_empresa
  on public.ordenes_compra_proveedor (empresa_id, numero)
  where id <> 'OCP-ZN86-001250';

-- ─── OC desde una cotización ────────────────────────────────────────────────
-- Igual que en la 0120, pero el número y el código los pone la base: ya no se
-- comprueba el número que trae la pantalla (podía estar ocupado sin culpa de
-- nadie) y el código se lee de lo que dejó el disparador.

create or replace function public.crear_orden_desde_cotizacion(p_orden jsonb, p_items jsonb, p_solped text)
returns text
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_id text;
  item jsonb;
  n integer := 0;
begin
  if coalesce(jsonb_array_length(p_items), 0) = 0 then
    raise exception 'La orden no trae ítems.';
  end if;

  perform set_config('valar.ultima_oc', '', true);
  perform interno.insertar_fila('ordenes_compra_proveedor', p_orden - 'numero');
  v_id := nullif(current_setting('valar.ultima_oc', true), '');
  if v_id is null then
    raise exception 'No se pudo numerar la orden. ¿Está aplicada la 0157?';
  end if;

  for item in select * from jsonb_array_elements(p_items) loop
    if coalesce((item->>'es_flete')::boolean, false) then
      perform interno.insertar_fila('items_compra',
        (item - 'es_flete') || jsonb_build_object('id', 'IT-' || v_id || '-FLETE', 'orden_id', v_id));
    else
      n := n + 1;
      perform interno.insertar_fila('items_compra',
        (item - 'es_flete') || jsonb_build_object('id', 'IT-' || v_id || '-' || lpad(n::text, 3, '0'), 'orden_id', v_id));
    end if;
  end loop;

  update public.solped set estado = 'en-compra' where id = p_solped;

  return v_id;
end;
$$;

revoke all on function public.crear_orden_desde_cotizacion(jsonb, jsonb, text) from public, anon;
grant execute on function public.crear_orden_desde_cotizacion(jsonb, jsonb, text) to authenticated;

comment on column public.ordenes_compra_proveedor.numero is
  'Correlativo de toda la empresa (OC22-001258). Lo asigna la base al crear la OC (0157) y no se cambia.';

notify pgrst, 'reload schema';
