-- ============================================================================
-- 0159 · Rendiciones: cada boleta en su centro de costo
--
-- CÓMO SE APLICA: Supabase → SQL Editor del proyecto GRUPO VALAR → pegar entero
-- → Run. Idempotente. Va DESPUÉS de la 0158.
--
-- Pedido del 10-12-2026 (rendición de caja chica de Esteban Miranda). Las tres
-- cosas, definidas con el usuario:
--
--   · CAJA CHICA (fondo por rendir): plata que se le ENTREGA por adelantado a
--     una persona. No es gasto. Tiene saldo.
--   · RENDICIÓN: la persona presenta sus boletas y facturas. CADA DOCUMENTO ES
--     UN GASTO, con su centro de costo (cualquier contrato u Oficina Central),
--     su categoría y su fecha (que decide el mes).
--   · REEMBOLSO: lo que se le PAGA a la persona cuando rindió más de lo que
--     tenía, o cuando pagó de su bolsillo sin caja chica. Es solo un pago: el
--     gasto ya está en los documentos de la rendición.
--
-- Regla: el gasto está en los documentos, nunca en la plata que se entrega o
-- se devuelve. Así cada peso cuenta una sola vez, en su centro de costo.
--
-- Antes, «Rendir boletas» solo admitía el contrato del fondo y un solo mes, y
-- Oficina Central no podía entrar en una rendición. Ahora:
--   1. `rendiciones`: la rendición (persona, caja chica opcional, fecha).
--   2. `guardar_rendicion(...)`: recibe los documentos y los deja como gasto:
--      los de contratos como reembolsos (uno por contrato y mes, una línea por
--      documento) y los de Oficina Central en `egresos_oficina_central`. Las
--      facturas separan el IVA (el costo es el neto); las boletas no.
--   3. `fondos_por_rendir.tipo`: 'caja_chica' o 'reembolso'. El reembolso es
--      una entrega más a la persona (se paga en la nómina como un fondo), sin
--      gasto, enlazada a su rendición.
--   4. `fondos_por_rendir.desde_fondo`: una caja chica que salió de otra (Esteban
--      le pasó $150.000 a Melina): para quien la entregó cuenta como rendida.
--   5. `fondos_por_rendir_saldo`: lo rendido suma también Oficina Central y lo
--      entregado a otra caja chica; el saldo suma los reembolsos.
--   6. `rendiciones_resumen`: cada rendición con su total, dónde quedó y cuánto
--      falta reembolsar.
-- ============================================================================

begin;

-- ─── 1. La rendición ─────────────────────────────────────────────────────────

create table if not exists public.rendiciones (
  empresa_id text not null default public.empresa_actual() references public.empresas (id),
  -- RN-0001, RN-0002… por empresa (lo pone el trigger).
  id text not null,
  persona_rut text not null check (btrim(persona_rut) <> ''),
  persona_nombre text not null check (btrim(persona_nombre) <> ''),
  -- La caja chica contra la que se rinde. Nula: pagó de su bolsillo (todo se reembolsa).
  fondo_id text,
  fecha date not null,
  observaciones text,
  -- Los documentos tal como se rindieron (lo que se edita); los gastos salen de acá.
  documentos jsonb not null default '[]'::jsonb check (jsonb_typeof(documentos) = 'array'),
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  creado_por uuid references auth.users (id) on delete set null,
  actualizado_por uuid references auth.users (id) on delete set null,
  primary key (empresa_id, id),
  constraint rendiciones_fondo_fkey foreign key (empresa_id, fondo_id)
    references public.fondos_por_rendir (empresa_id, id) on delete restrict
);

comment on table public.rendiciones is
  'Una rendición de gastos de una persona: sus documentos quedan como gasto en su centro de costo (compras.rendicion_id, egresos_oficina_central.rendicion_id) (0159).';

create or replace function public.rendiciones_correlativo()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.id is null or btrim(new.id) = '' then
    perform pg_advisory_xact_lock(hashtext('rendiciones:' || new.empresa_id));
    select 'RN-' || lpad((coalesce(max(substring(id from 4)::int), 0) + 1)::text, 4, '0')
      into new.id
      from public.rendiciones
     where empresa_id = new.empresa_id and id ~ '^RN-\d+$';
  end if;
  return new;
end;
$$;

drop trigger if exists rendiciones_correlativo on public.rendiciones;
create trigger rendiciones_correlativo before insert on public.rendiciones
  for each row execute function public.rendiciones_correlativo();
drop trigger if exists rendiciones_actualizado on public.rendiciones;
create trigger rendiciones_actualizado before update on public.rendiciones
  for each row execute function public.tocar_actualizado_en();
drop trigger if exists rendiciones_autoria on public.rendiciones;
create trigger rendiciones_autoria before insert or update on public.rendiciones
  for each row execute function public.marcar_autoria();
drop trigger if exists rendiciones_auditoria on public.rendiciones;
create trigger rendiciones_auditoria after insert or update or delete on public.rendiciones
  for each row execute function public.registrar_auditoria();

alter table public.rendiciones enable row level security;
drop policy if exists "rendiciones: lee" on public.rendiciones;
create policy "rendiciones: lee" on public.rendiciones for select to authenticated
  using (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('pagos.ver')));
drop policy if exists "rendiciones: crea" on public.rendiciones;
create policy "rendiciones: crea" on public.rendiciones for insert to authenticated
  with check (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('pagos.programar')));
drop policy if exists "rendiciones: modifica" on public.rendiciones;
create policy "rendiciones: modifica" on public.rendiciones for update to authenticated
  using (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('pagos.programar')))
  with check (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('pagos.programar')));
drop policy if exists "rendiciones: elimina" on public.rendiciones;
create policy "rendiciones: elimina" on public.rendiciones for delete to authenticated
  using (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('pagos.programar')));
grant select, insert, update, delete on public.rendiciones to authenticated;

-- ─── 2. Los documentos de la rendición, donde quedó cada gasto ───────────────

alter table public.compras add column if not exists rendicion_id text;
alter table public.compras drop constraint if exists compras_rendicion_fkey;
alter table public.compras add constraint compras_rendicion_fkey foreign key (empresa_id, rendicion_id)
  references public.rendiciones (empresa_id, id) on delete restrict;
create index if not exists compras_rendicion_idx on public.compras (empresa_id, rendicion_id) where rendicion_id is not null;
comment on column public.compras.rendicion_id is
  'La rendición de la que salió este reembolso (sus líneas son documentos de la rendición) (0159).';

alter table public.egresos_oficina_central add column if not exists rendicion_id text;
alter table public.egresos_oficina_central add column if not exists fondo_id text;
alter table public.egresos_oficina_central drop constraint if exists egresos_oficina_rendicion_fkey;
alter table public.egresos_oficina_central add constraint egresos_oficina_rendicion_fkey foreign key (empresa_id, rendicion_id)
  references public.rendiciones (empresa_id, id) on delete restrict;
alter table public.egresos_oficina_central drop constraint if exists egresos_oficina_fondo_fkey;
alter table public.egresos_oficina_central add constraint egresos_oficina_fondo_fkey foreign key (empresa_id, fondo_id)
  references public.fondos_por_rendir (empresa_id, id) on delete restrict;
create index if not exists egresos_oficina_rendicion_idx
  on public.egresos_oficina_central (empresa_id, rendicion_id) where rendicion_id is not null;
create index if not exists egresos_oficina_fondo_idx
  on public.egresos_oficina_central (empresa_id, fondo_id) where fondo_id is not null;
comment on column public.egresos_oficina_central.fondo_id is
  'Gasto de Oficina Central rendido contra una caja chica: cuenta como rendido del fondo (0159).';

-- ─── 3 y 4. Reembolso como entrega, y caja chica que sale de otra ────────────

alter table public.fondos_por_rendir add column if not exists tipo text not null default 'caja_chica';
alter table public.fondos_por_rendir drop constraint if exists fondos_por_rendir_tipo_check;
alter table public.fondos_por_rendir add constraint fondos_por_rendir_tipo_check check (tipo in ('caja_chica', 'reembolso'));
alter table public.fondos_por_rendir add column if not exists rendicion_id text;
alter table public.fondos_por_rendir drop constraint if exists fondos_por_rendir_rendicion_fkey;
alter table public.fondos_por_rendir add constraint fondos_por_rendir_rendicion_fkey foreign key (empresa_id, rendicion_id)
  references public.rendiciones (empresa_id, id) on delete restrict;
alter table public.fondos_por_rendir drop constraint if exists fondos_por_rendir_reembolso_con_rendicion;
alter table public.fondos_por_rendir add constraint fondos_por_rendir_reembolso_con_rendicion
  check (tipo <> 'reembolso' or rendicion_id is not null);
alter table public.fondos_por_rendir add column if not exists desde_fondo text;
alter table public.fondos_por_rendir drop constraint if exists fondos_por_rendir_desde_fkey;
alter table public.fondos_por_rendir add constraint fondos_por_rendir_desde_fkey foreign key (empresa_id, desde_fondo)
  references public.fondos_por_rendir (empresa_id, id) on delete restrict;
create index if not exists fondos_por_rendir_rendicion_idx
  on public.fondos_por_rendir (empresa_id, rendicion_id) where rendicion_id is not null;

comment on column public.fondos_por_rendir.tipo is
  'caja_chica: plata por rendir. reembolso: el pago a la persona de lo que rindió de más o pagó de su bolsillo; no es gasto ni se rinde (0159).';
comment on column public.fondos_por_rendir.desde_fondo is
  'Caja chica entregada desde otra (no desde el banco): para el fondo de origen cuenta como rendida (0159).';

-- ─── 5. El saldo de cada fondo ───────────────────────────────────────────────
-- Suma columnas a fondos_por_rendir (f.*): la vista se vuelve a crear. La lee
-- también alertas_vigentes() (0154), que es SQL sin dependencia guardada.
drop view if exists public.fondos_por_rendir_saldo;

create view public.fondos_por_rendir_saldo
with (security_invoker = true) as
select f.*,
       x.rendido::bigint as rendido,
       x.saldo::bigint as saldo,
       coalesce(r.rendiciones, 0)::int as rendiciones,
       case when f.cerrado_en is not null then 'cerrado'
            when f.entregado_en is null then 'por_entregar'
            when f.tipo = 'reembolso' then 'rendido'
            when x.rendido = 0 then 'entregado'
            when x.saldo > 0 then 'rendido_en_parte'
            else 'rendido' end as estado,
       rep.id as repuesto_por,
       /* Caja chica entregada, abierta, sin reponer y con poco (o nada) por gastar. */
       (f.tipo = 'caja_chica' and f.entregado_en is not null and f.cerrado_en is null and rep.id is null
        and x.saldo <= round(f.monto * f.aviso_pct / 100.0)) as por_agotarse,
       coalesce(re.reembolsado, 0)::bigint as reembolsado
  from public.fondos_por_rendir f
  left join lateral (
    select sum(rc.total) as rendido, count(*) as rendiciones
      from public.compras rc
     where rc.empresa_id = f.empresa_id and rc.fondo_id = f.id and rc.estado_pago <> 'anulada'
  ) r on true
  left join lateral (
    select sum(e.neto + e.iva) as rendido
      from public.egresos_oficina_central e
     where e.empresa_id = f.empresa_id and e.fondo_id = f.id
  ) eo on true
  left join lateral (
    select sum(h.monto) as entregado
      from public.fondos_por_rendir h
     where h.empresa_id = f.empresa_id and h.desde_fondo = f.id
  ) hi on true
  left join lateral (
    -- Reembolsos de las rendiciones de este fondo: lo que rindió de más ya se le pagó (o está por pagarse).
    select sum(m.monto) as reembolsado
      from public.fondos_por_rendir m
      join public.rendiciones rn on rn.empresa_id = m.empresa_id and rn.id = m.rendicion_id
     where m.empresa_id = f.empresa_id and m.tipo = 'reembolso' and rn.fondo_id = f.id
  ) re on true
  cross join lateral (
    select case when f.tipo = 'reembolso' then f.monto
                else coalesce(r.rendido, 0) + coalesce(eo.rendido, 0) + coalesce(hi.entregado, 0) end as rendido,
           case when f.tipo = 'reembolso' then 0
                else f.monto + coalesce(re.reembolsado, 0)
                     - (coalesce(r.rendido, 0) + coalesce(eo.rendido, 0) + coalesce(hi.entregado, 0)) end as saldo
  ) x
  left join lateral (
    select n.id from public.fondos_por_rendir n
     where n.empresa_id = f.empresa_id and n.repone_a = f.id
     order by n.creado_en desc
     limit 1
  ) rep on true;

comment on view public.fondos_por_rendir_saldo is
  'Cada fondo con lo rendido (compras, Oficina Central y cajas chicas entregadas desde él) y el saldo (más los reembolsos): positivo = falta rendir o devolver; negativo = hay que reembolsar (0159).';
grant select on public.fondos_por_rendir_saldo to authenticated;

-- ─── 6. Cada rendición, resumida ─────────────────────────────────────────────

create or replace view public.rendiciones_resumen
with (security_invoker = true) as
select r.*,
       (coalesce(c.total, 0) + coalesce(o.total, 0))::bigint as total,
       jsonb_array_length(r.documentos)::int as cantidad_documentos,
       coalesce(c.total, 0)::bigint as en_contratos,
       coalesce(o.total, 0)::bigint as en_oficina,
       coalesce(m.reembolsado, 0)::bigint as reembolsado,
       coalesce(m.entregado, 0)::bigint as reembolso_entregado,
       -- Sin caja chica, todo lo rendido se le reembolsa. Con caja chica, lo dice el saldo del fondo.
       case when r.fondo_id is null
            then greatest(coalesce(c.total, 0) + coalesce(o.total, 0) - coalesce(m.reembolsado, 0), 0)
            else 0 end::bigint as por_reembolsar
  from public.rendiciones r
  left join lateral (
    select sum(cp.total) as total
      from public.compras cp
     where cp.empresa_id = r.empresa_id and cp.rendicion_id = r.id and cp.estado_pago <> 'anulada'
  ) c on true
  left join lateral (
    select sum(e.neto + e.iva) as total
      from public.egresos_oficina_central e
     where e.empresa_id = r.empresa_id and e.rendicion_id = r.id
  ) o on true
  left join lateral (
    select sum(f.monto) as reembolsado, sum(f.monto) filter (where f.entregado_en is not null) as entregado
      from public.fondos_por_rendir f
     where f.empresa_id = r.empresa_id and f.tipo = 'reembolso' and f.rendicion_id = r.id
  ) m on true;

comment on view public.rendiciones_resumen is
  'Cada rendición con su total, cuánto quedó en contratos y en Oficina Central, y cuánto falta reembolsar (0159).';
grant select on public.rendiciones_resumen to authenticated;

-- ─── 2b. Guardar la rendición: cada documento a su centro de costo ───────────

/* Quita los gastos que dejó una rendición, para volver a crearlos o borrarla. */
create or replace function public.quitar_gastos_de_rendicion(p_empresa text, p_id text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_compras text[];
begin
  if p_empresa is distinct from public.empresa_actual() or not public.tiene_permiso('pagos.programar') then
    raise exception 'No tienes permiso para cambiar rendiciones.' using errcode = 'insufficient_privilege';
  end if;
  select coalesce(array_agg(id), '{}') into v_compras
    from public.compras where empresa_id = p_empresa and rendicion_id = p_id;
  delete from public.items_compra i
   where i.empresa_id = p_empresa and i.orden_id is null
     and exists (select 1 from public.factura_items fi
                  where fi.empresa_id = i.empresa_id and fi.item_id = i.id and fi.compra_id = any (v_compras));
  delete from public.factura_items where empresa_id = p_empresa and compra_id = any (v_compras);
  delete from public.compras where empresa_id = p_empresa and id = any (v_compras);
  delete from public.egresos_oficina_central where empresa_id = p_empresa and rendicion_id = p_id;
end;
$$;
revoke all on function public.quitar_gastos_de_rendicion(text, text) from public, anon, authenticated;

/* Los documentos de una rendición, leídos y con su neto e IVA. Factura: el IVA
   se recupera y el costo es el neto (si la categoría está afecta). Boleta u
   otro: todo lo pagado es costo. Es una función (y no una tabla temporal) para
   que el plan guardado de guardar_rendicion no apunte a una tabla ya borrada. */
create or replace function public.documentos_de_rendicion(p_empresa text, p_documentos jsonb)
returns table (
  n int, centro text, categoria text, centro_costo text, fecha date, comercio text, rut text,
  tipo_documento text, documento text, detalle text, monto bigint, observaciones text,
  iva bigint, neto bigint, es_activo boolean)
language sql stable set search_path to 'public' as $$
  select x.n::int,
         btrim(coalesce(x.d->>'centro', '')),
         nullif(btrim(coalesce(x.d->>'categoria', '')), ''),
         nullif(btrim(coalesce(x.d->>'centro_costo', '')), ''),
         (x.d->>'fecha')::date,
         nullif(btrim(coalesce(x.d->>'comercio', '')), ''),
         nullif(btrim(coalesce(x.d->>'rut', '')), ''),
         coalesce(nullif(x.d->>'tipo_documento', ''), 'boleta'),
         nullif(btrim(coalesce(x.d->>'documento', '')), ''),
         btrim(coalesce(x.d->>'detalle', '')),
         (x.d->>'monto')::bigint,
         nullif(btrim(coalesce(x.d->>'observaciones', '')), ''),
         i.iva,
         (x.d->>'monto')::bigint - i.iva,
         coalesce(cc.es_activo, false)
    from jsonb_array_elements(p_documentos) with ordinality as x(d, n)
    left join public.categorias_costo cc
      on cc.empresa_id = p_empresa and cc.id = nullif(btrim(coalesce(x.d->>'categoria', '')), '')
         and btrim(coalesce(x.d->>'centro', '')) <> 'OFICINA'
    cross join lateral (
      select case when x.d->>'tipo_documento' = 'factura' and coalesce(cc.afecta_iva, true)
                  then round((x.d->>'monto')::bigint * 19 / 119.0)::bigint else 0::bigint end as iva
    ) i;
$$;
grant execute on function public.documentos_de_rendicion(text, jsonb) to authenticated;

/*
  p_documentos: [{ centro, categoria, centro_costo, fecha, comercio, rut,
                   tipo_documento, documento, detalle, monto, observaciones }]
  · centro: id de contrato, u 'OFICINA'.
  · categoria: id de categorias_costo (contratos) o de categorias_oficina.
  · monto: lo que se pagó, en pesos (con IVA si es factura).
*/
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
    if exists (select 1 from public.fondos_por_rendir
                where empresa_id = empresa and tipo = 'reembolso' and rendicion_id = v_id and entregado_en is not null) then
      raise exception 'Esta rendición ya tiene su reembolso pagado: no se cambia. Si hay más boletas, van en una rendición nueva.'
        using errcode = 'check_violation';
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

create or replace function public.eliminar_rendicion(p_id text)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  empresa text := public.empresa_actual();
begin
  if empresa is null or not public.tiene_permiso('pagos.programar') then
    raise exception 'No tienes permiso para eliminar rendiciones.' using errcode = 'insufficient_privilege';
  end if;
  if exists (select 1 from public.fondos_por_rendir where empresa_id = empresa and rendicion_id = p_id) then
    raise exception 'Esta rendición tiene un reembolso: elimina primero el reembolso (si aún no se paga).'
      using errcode = 'check_violation';
  end if;
  perform public.quitar_gastos_de_rendicion(empresa, p_id);
  delete from public.rendiciones where empresa_id = empresa and id = p_id;
end;
$$;

grant execute on function public.eliminar_rendicion(text) to authenticated;

notify pgrst, 'reload schema';

commit;
