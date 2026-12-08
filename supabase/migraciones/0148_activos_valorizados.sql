-- ============================================================================
-- 0148 · Activos valorizados: depreciación interna, una ficha por unidad,
--        de dónde vino cada activo y dónde está según Pagnol
--
-- CÓMO SE APLICA: Supabase → SQL Editor del proyecto GRUPO VALAR → pegar entero
-- → Run. Idempotente. Va DESPUÉS de la 0147 (usa compras.tarjeta_id).
--
-- Reunión con Ignacio (08-12-2026). Decisiones del usuario:
--   · El activo se marca POR LÍNEA (tipo «activo»), en cualquier forma de
--     compra: OC, contado, rendición, caja chica, tarjeta. Una línea con
--     cantidad 3 son 3 fichas. No se crea otro movimiento: la línea sigue
--     siendo gasto de su contrato (0099) y además es inventario.
--   · Depreciación de GESTIÓN (no tributaria), editable: 0 % al ingreso, 20 % a
--     los 6 meses, 40 % a los 12, proporcional entre medio y fija después del
--     último tramo. El valor de compra nunca se toca; el actual se calcula.
--   · Siempre neto.
--   · Dónde está físicamente lo dice Pagnol (pañol / ubicación / quién lo
--     tiene); Valar dice en qué centro de costo está (Oficina Central o un
--     contrato).
--
-- Piezas:
--   1. `activos_depreciacion`: los tramos, uno por empresa, editables.
--   2. `porcentaje_depreciacion(tramos, desde, corte)`: la misma cuenta que
--      `lib/depreciacion.ts` (meses = años·12 + meses + días/30).
--   3. La copia de Pagnol guarda también la ubicación y quién lo tiene.
--   4. `activos_vista`: una ficha por unidad, con origen, documento,
--      % depreciado y valor actual.
--   5. `resumen_activos()`: suma también el valor actual.
--   6. `marcar_linea_activo()`: marcar o desmarcar una línea ya comprada.
-- ============================================================================

begin;

-- ─── 1. Los tramos de depreciación ──────────────────────────────────────────
create table if not exists public.activos_depreciacion (
  empresa_id text primary key default public.empresa_actual() references public.empresas (id),
  -- [{ "meses": 6, "porcentaje": 20 }, { "meses": 12, "porcentaje": 40 }]: a los N meses, el P %.
  tramos jsonb not null default '[{"meses":6,"porcentaje":20},{"meses":12,"porcentaje":40}]'::jsonb
    check (jsonb_typeof(tramos) = 'array'),
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  creado_por uuid references auth.users (id) on delete set null,
  actualizado_por uuid references auth.users (id) on delete set null
);

comment on table public.activos_depreciacion is
  'Depreciación interna de gestión (0148), no tributaria: a los N meses el activo perdió el P % de su valor de compra; proporcional entre tramos y fija después del último.';

drop trigger if exists activos_depreciacion_actualizado on public.activos_depreciacion;
create trigger activos_depreciacion_actualizado before update on public.activos_depreciacion
  for each row execute function public.tocar_actualizado_en();
drop trigger if exists activos_depreciacion_autoria on public.activos_depreciacion;
create trigger activos_depreciacion_autoria before insert or update on public.activos_depreciacion
  for each row execute function public.marcar_autoria();
drop trigger if exists activos_depreciacion_auditoria on public.activos_depreciacion;
create trigger activos_depreciacion_auditoria after insert or update or delete on public.activos_depreciacion
  for each row execute function public.registrar_auditoria();

alter table public.activos_depreciacion enable row level security;
drop policy if exists "depreciacion: lee" on public.activos_depreciacion;
create policy "depreciacion: lee" on public.activos_depreciacion for select to authenticated
  using (public.ve_empresa(empresa_id) and (select public.tiene_permiso('oficina_central.ver')));
drop policy if exists "depreciacion: crea" on public.activos_depreciacion;
create policy "depreciacion: crea" on public.activos_depreciacion for insert to authenticated
  with check (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('gestion.editar')));
drop policy if exists "depreciacion: modifica" on public.activos_depreciacion;
create policy "depreciacion: modifica" on public.activos_depreciacion for update to authenticated
  using (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('gestion.editar')))
  with check (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('gestion.editar')));
grant select, insert, update on public.activos_depreciacion to authenticated;

-- Cada empresa parte con los tramos de la reunión.
insert into public.activos_depreciacion (empresa_id)
select id from public.empresas
on conflict (empresa_id) do nothing;

-- ─── 2. La cuenta ───────────────────────────────────────────────────────────
create or replace function public.porcentaje_depreciacion(p_tramos jsonb, p_desde date, p_corte date)
returns numeric
language plpgsql
immutable
set search_path = public
as $$
declare
  a interval;
  m numeric;
  prev_m numeric := 0;
  prev_p numeric := 0;
  t record;
begin
  if p_desde is null or p_corte is null or p_corte <= p_desde then
    return 0;
  end if;
  a := age(p_corte, p_desde);
  m := extract(year from a) * 12 + extract(month from a) + extract(day from a) / 30.0;
  for t in
    select (x ->> 'meses')::numeric as meses, least(greatest((x ->> 'porcentaje')::numeric, 0), 100) as pct
      from jsonb_array_elements(coalesce(p_tramos, '[]'::jsonb)) x
     where (x ->> 'meses')::numeric > 0
     order by 1
  loop
    if m <= t.meses then
      return round(prev_p + (t.pct - prev_p) * (m - prev_m) / (t.meses - prev_m), 2);
    end if;
    prev_m := t.meses;
    prev_p := t.pct;
  end loop;
  return prev_p;
end;
$$;
grant execute on function public.porcentaje_depreciacion(jsonb, date, date) to authenticated;

-- ─── 3. Dónde está según Pagnol ─────────────────────────────────────────────
alter table public.activos_valar add column if not exists ubicacion_pagnol text;
alter table public.activos_valar add column if not exists responsable_pagnol text;
comment on column public.activos_valar.ubicacion_pagnol is 'Copia de Pagnol: pañol y/o ubicación descriptiva. Manda Pagnol.';
comment on column public.activos_valar.responsable_pagnol is 'Copia de Pagnol: quién lo tiene en su poder (entrega sin devolución).';

create or replace function public.sincronizar_activos_pagnol(
  p_empresa text,
  p_activos jsonb,
  p_completa boolean default false
) returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  cambiados integer := 0;
  n integer;
begin
  create temporary table if not exists _act_pagnol (
    id uuid, codigo text, nombre text, estado text, ref text,
    valor numeric, fecha date, actualizado timestamptz, lugar text, responsable text
  ) on commit drop;
  truncate _act_pagnol;

  insert into _act_pagnol
  select (x ->> 'id')::uuid,
         x ->> 'codigo',
         x ->> 'nombre',
         x ->> 'estado',
         nullif(x ->> 'external_ref', ''),
         nullif(x ->> 'valor_compra', '')::numeric,
         nullif(x ->> 'fecha_compra', '')::date,
         coalesce(nullif(x ->> 'updated_at', '')::timestamptz, now()),
         nullif(concat_ws(' · ', nullif(btrim(x -> 'panol' ->> 'nombre'), ''), nullif(btrim(x ->> 'ubicacion'), '')), ''),
         nullif(btrim(x ->> 'responsable'), '')
    from jsonb_array_elements(coalesce(p_activos, '[]'::jsonb)) x
   where x ->> 'id' is not null;

  update public.activos_valar a
     set codigo = d.codigo,
         nombre = d.nombre,
         estado = d.estado,
         external_ref = d.ref,
         valor_pagnol = d.valor,
         fecha_pagnol = d.fecha,
         ubicacion_pagnol = d.lugar,
         responsable_pagnol = d.responsable,
         pagnol_actualizado_en = d.actualizado,
         sincronizado_en = now()
    from _act_pagnol d
   where a.empresa_id = p_empresa
     and a.pagnol_activo_id = d.id
     and (a.codigo, a.nombre, a.estado, a.external_ref, a.valor_pagnol, a.fecha_pagnol, a.pagnol_actualizado_en,
          a.ubicacion_pagnol, a.responsable_pagnol)
         is distinct from (d.codigo, d.nombre, d.estado, d.ref, d.valor, d.fecha, d.actualizado, d.lugar, d.responsable);
  get diagnostics n = row_count;
  cambiados := cambiados + n;

  /* Los arriendos de Pagnol no suman patrimonio: se sugiere «arrendado» hasta que alguien lo confirme. */
  insert into public.activos_valar (
    empresa_id, pagnol_activo_id, codigo, nombre, estado, external_ref, valor_pagnol,
    fecha_pagnol, ubicacion_pagnol, responsable_pagnol, pagnol_actualizado_en, sincronizado_en, identificado, propiedad
  )
  select p_empresa, d.id, d.codigo, d.nombre, d.estado, d.ref, d.valor, d.fecha, d.lugar, d.responsable, d.actualizado, now(), false,
         case when d.nombre ~* '^\s*arriendo\M' then 'arrendado' else 'propio' end
    from _act_pagnol d
   where not exists (
     select 1 from public.activos_valar a where a.empresa_id = p_empresa and a.pagnol_activo_id = d.id
   )
  on conflict (empresa_id, pagnol_activo_id) do nothing;
  get diagnostics n = row_count;
  cambiados := cambiados + n;

  insert into public.activos_sincronizacion (empresa_id, ultima_en, completa_en)
  values (p_empresa, now(), case when p_completa then now() end)
  on conflict (empresa_id) do update
    set ultima_en = now(),
        completa_en = case when p_completa then now() else public.activos_sincronizacion.completa_en end;

  return cambiados;
end;
$$;

revoke all on function public.sincronizar_activos_pagnol(text, jsonb, boolean) from public, anon, authenticated;

-- ─── 4. La lista: una ficha por unidad ──────────────────────────────────────
-- Cambian las columnas: se vuelve a crear (resumen_activos se recrea abajo).
drop view if exists public.activos_vista;

create view public.activos_vista
with (security_invoker = true) as
select u.*,
       case
         when u.ubicacion is null then 'sin_identificar'
         when u.ubicacion = 'oficina_central' then 'oficina_central'
         else coalesce(u.contrato_ubicacion, 'sin_identificar')
       end as lugar,
       (u.propiedad = 'propio' and coalesce(u.estado, 'operativo') not in ('de_baja', 'extraviado')) as suma_patrimonio,
       /* Solo lo propio se deprecia: lo arrendado no es de la empresa. */
       case when u.propiedad = 'propio' and u.valor is not null
            then public.porcentaje_depreciacion(dep.tramos, u.fecha, current_date) end as porcentaje_depreciado,
       case when u.propiedad = 'propio' and u.valor is not null
            then round(u.valor * (1 - public.porcentaje_depreciacion(dep.tramos, u.fecha, current_date) / 100)) end as valor_actual
  from (
    /* Activos de Pagnol */
    select a.pagnol_activo_id::text as clave,
           a.pagnol_activo_id as pagnol_id,
           null::text as linea_id,
           a.codigo,
           a.nombre,
           coalesce(a.estado, 'operativo') as estado,
           a.external_ref,
           a.identificado,
           a.propiedad,
           coalesce(a.contrato_origen_id, oc.contrato_id) as origen,
           (a.contrato_origen_id is null and oc.contrato_id is not null) as origen_de_la_orden,
           case when a.identificado then a.ubicacion end as ubicacion,
           case when a.identificado then a.contrato_ubicacion_id end as contrato_ubicacion,
           coalesce(a.valor, a.valor_pagnol) as valor,
           case when a.valor is not null then 'valar' when a.valor_pagnol is not null then 'pagnol' end as valor_de,
           coalesce(a.fecha_compra, a.fecha_pagnol) as fecha,
           coalesce(a.observaciones, '') as observaciones,
           a.sincronizado_en,
           case
             when a.external_ref like 'valar:activo:%' then 'manual'
             when oc.id is not null or a.external_ref like 'valar:oc:%' or a.external_ref like 'valar:recepcion:%' then 'orden_compra'
             when a.external_ref is not null then 'integracion'
             else 'pagnol'
           end as origen_registro,
           a.ubicacion_pagnol,
           a.responsable_pagnol,
           null::text as documento,
           oc.numero as orden_numero,
           null::text as compra_id
      from public.activos_valar a
      /* La recepción manda `valar:recepcion:<id>:item:<línea>`: la OC sale de la línea. */
      left join public.items_compra ri
        on ri.empresa_id = a.empresa_id
       and a.external_ref like 'valar:recepcion:%'
       and ri.id = substring(a.external_ref from ':item:([^:]+)')
      left join public.ordenes_compra_proveedor oc
        on oc.empresa_id = a.empresa_id
       and oc.id = coalesce(substring(a.external_ref from '^valar:oc:([^:]+):item:'), ri.orden_id)
     where a.pagnol_activo_id is not null

    union all

    /* Comprados como «activo» y todavía sin ficha en Pagnol: una ficha por unidad. */
    select 'linea:' || x.clave_linea,
           null::uuid,
           x.clave_linea,
           'Compra a ' || coalesce(x.tercero, 'proveedor'),
           coalesce(nullif(x.detalle, ''), 'Activo comprado')
             || case when x.unidades > 1 then format(' (%s de %s)', x.n, x.unidades) else '' end,
           'operativo',
           null::text,
           (a.id is not null),
           coalesce(a.propiedad, 'propio'),
           coalesce(a.contrato_origen_id, x.contrato_id),
           (a.contrato_origen_id is null),
           /* Un activo gastado en un contrato ya es de la empresa: parte en Oficina Central (0099). */
           coalesce(a.ubicacion, 'oficina_central'),
           a.contrato_ubicacion_id,
           coalesce(a.valor, round(x.neto::numeric / x.unidades)),
           case when a.valor is not null then 'valar' else 'compra' end,
           coalesce(a.fecha_compra, x.fecha),
           coalesce(a.observaciones, ''),
           null::timestamptz,
           x.origen_registro,
           null::text,
           null::text,
           x.documento,
           x.orden_numero,
           x.compra_id
      from (
        select l.*, g.n, k.unidades,
               case when k.unidades > 1 then l.id::text || '#' || g.n else l.id::text end as clave_linea,
               c.documento,
               c.id as compra_id,
               oc.numero as orden_numero,
               case
                 when oc.id is not null then 'orden_compra'
                 when c.tarjeta_id is not null then 'tarjeta'
                 when c.fondo_id is not null then 'caja_chica'
                 when c.origen = 'reembolso' then 'rendicion'
                 else 'contado'
               end as origen_registro
          from (
            select cu.id::text as id, cu.contrato_id, cu.fecha, cu.tercero, cu.detalle, cu.neto
              from public.costos_unificados cu
             where cu.es_activo
            union all
            /* Oficina Central no está en los costos de contratos (0122), pero también compra activos. */
            select d.id, d.contrato_id, d.fecha,
                   coalesce(d.factura_proveedor, d.orden_proveedor, 'Sin proveedor'),
                   d.descripcion, d.neto
              from public.items_detalle d
             where d.contrato_id = 'OFICINA' and d.tipo = 'activo'
               and not exists (select 1 from public.ordenes_compra_proveedor o
                                where o.id = d.orden_id and o.estado in ('borrador', 'anulada'))
          ) l
          left join public.items_compra i
            on i.empresa_id = public.empresa_actual() and i.id = l.id::text
          left join lateral (
            select fi.compra_id from public.factura_items fi
             where fi.empresa_id = public.empresa_actual() and fi.item_id = l.id::text
             limit 1
          ) fi on true
          left join public.compras c
            on c.empresa_id = public.empresa_actual() and c.id = coalesce(fi.compra_id, i.compra_id, l.id::text)
          left join public.ordenes_compra_proveedor oc
            on oc.empresa_id = public.empresa_actual() and oc.id = coalesce(i.orden_id, c.orden_id)
          /* Cantidad entera de 2 a 500: una ficha por unidad. Lo demás (kilos, metros…), una sola. */
          cross join lateral (
            select case when i.cantidad is not null and i.cantidad = trunc(i.cantidad) and i.cantidad between 2 and 500
                        then i.cantidad::int else 1 end as unidades
          ) k
          cross join lateral generate_series(1, k.unidades) as g(n)
         where true
           and not exists (
             select 1 from public.activos_valar p
              where p.empresa_id = public.empresa_actual()
                and p.external_ref is not null
                and position(':item:' || l.id::text || ':' in p.external_ref || ':') > 0
           )
      ) x
      left join public.activos_valar a
        on a.empresa_id = public.empresa_actual() and a.linea_id = x.clave_linea
  ) u
  left join public.activos_depreciacion dep on dep.empresa_id = public.empresa_actual();

grant select on public.activos_vista to authenticated;

-- ─── 5. Las cifras de arriba ────────────────────────────────────────────────
create or replace function public.resumen_activos()
returns jsonb
language sql
stable
set search_path = public
as $$
  with v as (select * from public.activos_vista)
  select jsonb_build_object(
    'total', (select count(*) from v),
    'propios', (select count(*) from v where suma_patrimonio),
    'arrendados', (select count(*) from v where propiedad = 'arrendado'),
    'del_cliente', (select count(*) from v where propiedad = 'del_cliente'),
    'patrimonio', (select coalesce(sum(valor), 0) from v where suma_patrimonio and valor > 0),
    'valor_actual', (select coalesce(sum(valor_actual), 0) from v where suma_patrimonio and valor > 0),
    'con_valor', (select count(*) from v where suma_patrimonio and valor > 0),
    'sin_valor', (select count(*) from v where suma_patrimonio and coalesce(valor, 0) = 0),
    'costo_arriendos', (select coalesce(sum(valor), 0) from v where propiedad = 'arrendado'),
    'por_identificar', (select count(*) from v where not identificado),
    'ultima_sync', (select max(ultima_en) from public.activos_sincronizacion),
    'completa_sync', (select max(completa_en) from public.activos_sincronizacion),
    'tramos', (select tramos from public.activos_depreciacion where empresa_id = public.empresa_actual()),
    'lugares', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', lugar, 'cantidad', cantidad, 'valor', valor, 'valor_actual', valor_actual))
        from (
          select lugar, count(*) as cantidad,
                 coalesce(sum(valor) filter (where suma_patrimonio), 0) as valor,
                 coalesce(sum(valor_actual) filter (where suma_patrimonio), 0) as valor_actual
            from v group by lugar
        ) t), '[]'::jsonb),
    'origenes', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', origen, 'cantidad', cantidad, 'valor', valor, 'valor_actual', valor_actual,
               'en_oficina', en_oficina, 'en_su_contrato', en_su_contrato,
               'en_otro', en_otro, 'sin_ubicar', sin_ubicar))
        from (
          select origen, count(*) as cantidad,
                 coalesce(sum(valor) filter (where suma_patrimonio), 0) as valor,
                 coalesce(sum(valor_actual) filter (where suma_patrimonio), 0) as valor_actual,
                 count(*) filter (where ubicacion = 'oficina_central') as en_oficina,
                 count(*) filter (where ubicacion = 'contrato' and contrato_ubicacion = origen) as en_su_contrato,
                 count(*) filter (where ubicacion = 'contrato' and contrato_ubicacion is distinct from origen) as en_otro,
                 count(*) filter (where ubicacion is null) as sin_ubicar
            from v where origen is not null group by origen
        ) t), '[]'::jsonb),
    'por_registro', coalesce((
      select jsonb_object_agg(origen_registro, cantidad)
        from (select origen_registro, count(*) as cantidad from v group by origen_registro) t), '{}'::jsonb)
  );
$$;

grant execute on function public.resumen_activos() to authenticated;

-- ─── 6. Marcar o desmarcar una línea ya comprada ────────────────────────────
-- Para lo que se compró antes y no se marcó (las señaléticas de Lince) o al
-- revés. Solo cambia el tipo de la línea: el gasto del contrato no se mueve
-- (el activo también es costo, 0099). Lo reembolsable no se toca.
create or replace function public.marcar_linea_activo(p_linea text, p_activo boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_empresa text := public.empresa_actual();
  v_nuevo text := case when p_activo then 'activo' else 'ordinario' end;
  v_tipo text;
begin
  if not public.tiene_permiso('gestion.editar') then
    raise exception 'Tu acceso no permite cambiar qué es activo.';
  end if;

  select tipo into v_tipo from public.items_compra where empresa_id = v_empresa and id = p_linea;
  if found then
    if v_tipo = 'reembolsable' then
      raise exception 'La línea es un gasto reembolsable: se le cobra al mandante, no puede ser activo de la empresa.';
    end if;
    update public.items_compra set tipo = v_nuevo where empresa_id = v_empresa and id = p_linea;
    return;
  end if;

  -- Una compra sin líneas propias es su propia línea.
  select tipo into v_tipo from public.compras where empresa_id = v_empresa and id = p_linea;
  if found then
    if v_tipo = 'reembolsable' then
      raise exception 'La compra es un gasto reembolsable: se le cobra al mandante, no puede ser activo de la empresa.';
    end if;
    update public.compras set tipo = v_nuevo where empresa_id = v_empresa and id = p_linea;
    return;
  end if;

  raise exception 'No encontré la línea %.', p_linea;
end;
$$;
grant execute on function public.marcar_linea_activo(text, boolean) to authenticated;

commit;

notify pgrst, 'reload schema';
