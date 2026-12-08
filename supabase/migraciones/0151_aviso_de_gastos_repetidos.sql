-- ============================================================================
-- 0151 · Aviso de gastos posiblemente repetidos
--
-- CÓMO SE APLICA: Supabase → SQL Editor del proyecto GRUPO VALAR → pegar entero
-- → Run. Idempotente. Va DESPUÉS de la 0150. No crea tablas.
--
-- Reunión con Ignacio (08-12-2026): Esteban compra por $1.000.000, lo rinde, y
-- alguien vuelve a cargar la misma compra desde otra sección. El sistema no
-- puede contar $2.000.000. Hasta ahora nadie avisaba al ingresar un gasto.
--
-- SOLO AVISA (decisión del usuario): hay casos válidos que se parecen (dos
-- boletas del mismo monto en el mismo comercio), así que no se bloquea.
--
--   · `documentos_de_gasto`: todos los documentos de gasto en un mismo formato
--     —compras al contado, con tarjeta, facturas de OC y cada boleta de una
--     rendición— con el N° y el nombre normalizados.
--   · `nivel_de_parecido`: la regla, en un solo lugar.
--       seguro  = mismo N° de documento y (mismo proveedor o mismo monto).
--       posible = mismo proveedor, mismo monto y 7 días o menos de diferencia.
--   · `posibles_duplicados(docs, excluir)`: lo que se parece a lo que se está
--     por guardar (la usan los formularios antes de guardar).
--   · `gastos_posibles_repetidos`: los pares que ya están cargados (el filtro
--     «Posibles repetidos» de Egresos).
-- ============================================================================

begin;

-- ─── La regla ───────────────────────────────────────────────────────────────
-- El N° sin letras ni ceros a la izquierda: «B-0015001» y «15001» son el mismo.
create or replace function public.folio_normalizado(t text)
returns text language sql immutable as $$
  select nullif(ltrim(regexp_replace(coalesce(t, ''), '\D', '', 'g'), '0'), '')
$$;

-- El nombre sin espacios, puntos ni mayúsculas: «Sodimac S.A.» → «sodimacsa».
create or replace function public.nombre_normalizado(t text)
returns text language sql immutable as $$
  select nullif(lower(regexp_replace(coalesce(t, ''), '[^[:alnum:]]', '', 'g')), '')
$$;

-- El mismo tercero: el mismo proveedor del maestro, el mismo RUT, o un nombre
-- que empieza como el otro («sodimac» y «sodimacsa»; una boleta de rendición
-- solo trae el nombre del comercio).
create or replace function public.mismo_tercero(
  prov_a text, prov_b text, rut_a text, rut_b text, nom_a text, nom_b text)
returns boolean language sql immutable as $$
  select coalesce(prov_a = prov_b, false)
      or coalesce(rut_a = rut_b, false)
      or (length(nom_a) >= 4 and length(nom_b) >= 4 and (nom_a like nom_b || '%' or nom_b like nom_a || '%'))
$$;

create or replace function public.nivel_de_parecido(
  folio_a text, folio_b text, mismo boolean, total_a bigint, total_b bigint, fecha_a date, fecha_b date)
returns text language sql immutable as $$
  select case
    when folio_a is not null and folio_a = folio_b and (mismo or total_a = total_b) then 'seguro'
    when mismo and total_a > 0 and total_a = total_b and abs(fecha_a - fecha_b) <= 7 then 'posible'
  end
$$;

-- ─── Todos los documentos de gasto, en un mismo formato ─────────────────────
-- Una rendición no es un documento: lo son sus boletas (cada línea, con su N°,
-- comercio y monto pagado). Lo anulado no cuenta.
create or replace view public.documentos_de_gasto
with (security_invoker = true) as
select c.empresa_id,
       c.id as compra_id,
       null::text as linea_id,
       c.orden_id,
       case when c.orden_id is not null then 'factura_oc'
            when c.tarjeta_id is not null then 'tarjeta'
            else 'contado' end as origen,
       c.contrato_id,
       coalesce(c.proveedor_id, o.proveedor_id) as proveedor_id,
       nullif(upper(regexp_replace(coalesce(p.rut, ''), '[^0-9kK]', '', 'g')), '') as rut,
       c.proveedor as nombre,
       public.nombre_normalizado(c.proveedor) as nombre_norm,
       c.documento,
       public.folio_normalizado(c.documento) as folio,
       c.total::bigint as total,
       c.fecha
  from public.compras c
  left join public.ordenes_compra_proveedor o on o.empresa_id = c.empresa_id and o.id = c.orden_id
  left join public.proveedores p on p.empresa_id = c.empresa_id and p.id = coalesce(c.proveedor_id, o.proveedor_id)
 where c.estado_pago <> 'anulada'
   and c.origen is distinct from 'reembolso'
union all
select c.empresa_id,
       c.id,
       i.id,
       null::text,
       'rendicion'::text,
       i.contrato_id,
       null::text,
       null::text,
       coalesce(nullif(btrim(i.comercio), ''), i.descripcion),
       public.nombre_normalizado(coalesce(nullif(btrim(i.comercio), ''), i.descripcion)),
       i.documento,
       public.folio_normalizado(i.documento),
       (i.neto + i.iva)::bigint,
       coalesce(i.fecha_documento, c.fecha)
  from public.compras c
  join public.factura_items fi on fi.empresa_id = c.empresa_id and fi.compra_id = c.id
  join public.items_compra i on i.empresa_id = fi.empresa_id and i.id = fi.item_id
 where c.origen = 'reembolso'
   and c.estado_pago <> 'anulada';

grant select on public.documentos_de_gasto to authenticated;

-- ─── Antes de guardar: ¿se parece a algo ya cargado? ────────────────────────
-- `p_docs`: [{ clave, proveedor_id, nombre, documento, total, fecha }], uno por
-- documento que se está por guardar (una compra es uno; una rendición, uno por
-- boleta). `p_excluir`: la compra que se está editando (no se compara consigo).
create or replace function public.posibles_duplicados(p_docs jsonb, p_excluir text default null)
returns table (
  clave text, compra_id text, orden_id text, origen text, contrato_id text,
  nombre text, documento text, total bigint, fecha date, nivel text)
language sql
stable
set search_path = public
as $$
  with d as (
    select x.clave,
           nullif(x.proveedor_id, '') as proveedor_id,
           (select nullif(upper(regexp_replace(coalesce(p.rut, ''), '[^0-9kK]', '', 'g')), '')
              from public.proveedores p
             where p.empresa_id = public.empresa_actual() and p.id = nullif(x.proveedor_id, '')) as rut,
           public.nombre_normalizado(x.nombre) as nombre_norm,
           public.folio_normalizado(x.documento) as folio,
           coalesce(x.total, 0) as total,
           coalesce(x.fecha, current_date) as fecha
      from jsonb_to_recordset(coalesce(p_docs, '[]'::jsonb))
           as x(clave text, proveedor_id text, nombre text, documento text, total bigint, fecha date)
  )
  select d.clave, g.compra_id, g.orden_id, g.origen, g.contrato_id, g.nombre, g.documento, g.total, g.fecha, n.nivel
    from d
    join public.documentos_de_gasto g
      on g.empresa_id = public.empresa_actual()
     and g.compra_id is distinct from p_excluir
     and (g.folio = d.folio or (g.total = d.total and abs(g.fecha - d.fecha) <= 7))
   cross join lateral (
     select public.nivel_de_parecido(d.folio, g.folio,
              public.mismo_tercero(d.proveedor_id, g.proveedor_id, d.rut, g.rut, d.nombre_norm, g.nombre_norm),
              d.total, g.total, d.fecha, g.fecha) as nivel
   ) n
   where n.nivel is not null
   order by (n.nivel = 'seguro') desc, g.fecha desc
   limit 20
$$;

grant execute on function public.posibles_duplicados(jsonb, text) to authenticated;

-- ─── Lo ya cargado: los pares que se parecen ────────────────────────────────
-- Una fila por documento y su parecido. Dentro de una misma rendición solo
-- cuenta lo «seguro» (dos taxis del mismo precio el mismo día son normales),
-- y dos facturas de una misma OC por el mismo monto no son repetidas (una OC
-- se factura en partes).
create or replace view public.gastos_posibles_repetidos
with (security_invoker = true) as
select a.empresa_id,
       a.compra_id,
       a.orden_id,
       b.compra_id as otro_compra_id,
       b.orden_id as otra_orden_id,
       b.origen as otro_origen,
       b.nombre as otro_nombre,
       b.documento as otro_documento,
       b.total as otro_total,
       b.fecha as otra_fecha,
       n.nivel
  from public.documentos_de_gasto a
  join public.documentos_de_gasto b
    on b.empresa_id = a.empresa_id
   and (b.compra_id <> a.compra_id or b.linea_id is distinct from a.linea_id)
   and (b.folio = a.folio or (b.total = a.total and abs(b.fecha - a.fecha) <= 7))
 cross join lateral (
   select public.nivel_de_parecido(a.folio, b.folio,
            public.mismo_tercero(a.proveedor_id, b.proveedor_id, a.rut, b.rut, a.nombre_norm, b.nombre_norm),
            a.total, b.total, a.fecha, b.fecha) as nivel
 ) n
 where n.nivel is not null
   and (a.compra_id <> b.compra_id or n.nivel = 'seguro')
   and not (n.nivel = 'posible' and a.orden_id is not null and a.orden_id = b.orden_id);

grant select on public.gastos_posibles_repetidos to authenticated;

commit;

notify pgrst, 'reload schema';
