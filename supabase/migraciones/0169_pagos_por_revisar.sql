-- ============================================================================
-- 0169 — Pagos por revisar: lo pagado de más y lo pagado sin factura
--
-- CÓMO SE APLICA: Supabase → SQL Editor del proyecto GRUPO VALAR → pegar
-- entero → Run. Idempotente. Va después de la 0168.
--
-- DE DÓNDE SALE (24-12-2026): a Barnet se le pagaron $3.848.500 por la
-- OC22-001270 y su factura fue de $3.748.500. Nadie se habría enterado.
--
-- LA CUENTA ES POR ORDEN COMPLETA, no factura por factura: una OC puede tener
-- muchas facturas y muchos pagos.
--
--     pagado    = anticipos + pagos de todas sus facturas
--     esperado  = todas sus facturas (menos NC) + lo que falta por facturar
--
--   · de_mas        pagado supera el total de la OC (contra = orden) o lo
--                   esperado (contra = factura). Con solo una parte facturada,
--                   el resto es «falta facturar» y no «de más».
--   · sin_factura   lo pagado antes de la factura que sigue sin ella 7 días
--                   después del pago.
--
-- Además se mira el SII: si la factura de esa OC está ahí sin registrar y es
-- menor que lo pagado, se avisa como POSIBLE. Y una factura ya registrada y
-- pagada (sumando todas las compras que la reparten) por más de lo que dice el
-- SII también es «de más» (contra = sii).
--
-- Diferencias de hasta $1.000 no se avisan.
--
-- RESOLVER no mueve plata ni toca la factura: deja quién, cuándo, el motivo y
-- una nota. Si después la diferencia crece, el caso vuelve a aparecer.
-- ============================================================================

begin;

-- ─── 1. Las revisiones ──────────────────────────────────────────────────────

create table if not exists public.pagos_revisiones (
  empresa_id text not null default public.empresa_actual() references public.empresas (id),
  id uuid not null default gen_random_uuid(),
  /* El caso: 'orden:<id>:de_mas', 'orden:<id>:sin_factura' o 'sii:<rut>:<folio>'. */
  clave text not null,
  tipo text not null check (tipo in ('de_mas', 'sin_factura')),
  /* Cuánto era la diferencia al resolverla. */
  monto bigint not null,
  motivo text not null check (motivo in ('devolucion', 'saldo_a_favor', 'nota_credito', 'correcto')),
  nota text not null check (char_length(btrim(nota)) >= 5),
  resuelto_en timestamptz not null default now(),
  resuelto_por uuid references auth.users (id) on delete set null,
  resuelto_por_nombre text,
  reabierto_en timestamptz,
  reabierto_por uuid references auth.users (id) on delete set null,
  primary key (empresa_id, id)
);

create unique index if not exists pagos_revisiones_vigente_idx
  on public.pagos_revisiones (empresa_id, clave) where reabierto_en is null;

comment on table public.pagos_revisiones is
  'Cómo se resolvió cada pago por revisar (0169): motivo, nota, quién y cuándo. Solo la escriben resolver_pago_por_revisar y reabrir_pago_por_revisar.';

alter table public.pagos_revisiones enable row level security;
drop policy if exists "revisiones de pago: lee" on public.pagos_revisiones;
create policy "revisiones de pago: lee" on public.pagos_revisiones for select to authenticated
  using (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('pagos.ver')));
-- Sin políticas de escritura: solo las funciones de abajo.
revoke insert, update, delete on public.pagos_revisiones from authenticated, anon;
grant select on public.pagos_revisiones to authenticated;

drop trigger if exists pagos_revisiones_auditoria on public.pagos_revisiones;
create trigger pagos_revisiones_auditoria after insert or update or delete on public.pagos_revisiones
  for each row execute function public.registrar_auditoria();

-- ─── 2. Los casos ───────────────────────────────────────────────────────────

create or replace view public.pagos_por_revisar
with (security_invoker = true) as
with
/* Cada factura o compra viva: cuánto vale hoy y cuánto se pagó sin contar anticipos. */
compra as materialized (
  select c.empresa_id, c.id, c.orden_id, c.contrato_id, c.proveedor_id, c.proveedor, c.documento, c.iva, c.fecha_pago,
         c.total - coalesce(nc.total, 0) as vale,
         p.con_anticipo,
         case
           when p.n > 0 then p.monto
           -- Pagada entera, sin detalle de pagos: el total menos las NC que ya estaban ese día.
           when c.estado_pago = 'pagada' then c.total - coalesce(nc.antes, 0)
           else 0
         end as pagado
    from public.compras c
    left join lateral (
      select sum(n.neto + n.iva) as total,
             sum(n.neto + n.iva) filter (where c.fecha_pago is null or n.fecha <= c.fecha_pago) as antes
        from public.notas_credito n
       where n.empresa_id = c.empresa_id and n.compra_id = c.id
    ) nc on true
    left join lateral (
      select count(*) as n,
             coalesce(sum(pf.monto) filter (where pf.anticipo_id is null), 0) as monto,
             coalesce(sum(pf.monto) filter (where pf.anticipo_id is not null), 0) as con_anticipo
        from public.pagos_factura pf
       where pf.empresa_id = c.empresa_id and pf.compra_id = c.id and pf.fecha_pago is not null
    ) p on true
   where c.estado_pago <> 'anulada'
),
facturado as (
  select empresa_id, orden_id, count(*)::int as facturas, sum(vale)::bigint as total,
         sum(pagado)::bigint as pagado, max(fecha_pago) as ultimo, bool_or(iva > 0) as con_iva
    from compra
   where orden_id is not null
   group by empresa_id, orden_id
),
/* Lo pagado antes de la factura, y cuánto de eso todavía no tiene factura. */
anticipo as (
  select a.empresa_id, a.orden_id, sum(a.monto)::bigint as pagado,
         sum(a.monto - x.aplicado)::bigint as libre,
         min(a.fecha_pago) filter (where a.monto > x.aplicado) as desde,
         max(a.fecha_pago) as ultimo
    from public.anticipos_orden a
    cross join lateral (
      select coalesce(sum(pf.monto), 0) as aplicado
        from public.pagos_factura pf
       where pf.empresa_id = a.empresa_id and pf.anticipo_id = a.id
    ) x
   group by a.empresa_id, a.orden_id
),
/* Solo las órdenes con plata pagada; sus líneas, de una vez. */
pagadas as materialized (
  select empresa_id, orden_id from facturado where pagado > 0
  union
  select empresa_id, orden_id from anticipo
),
lineas as (
  select av.empresa_id, av.orden_id,
         sum(round(av.vigente * av.precio_unitario)) as neto,
         sum(round(greatest(av.vigente - av.facturada_neta, 0) * av.precio_unitario)) as por_facturar,
         bool_or(av.iva > 0) as con_iva
    from pagadas p
    join public.items_avance av on av.empresa_id = p.empresa_id and av.orden_id = p.orden_id
   group by av.empresa_id, av.orden_id
),
/* La orden entera: lo que vale hoy, lo facturado y lo pagado. */
orden as materialized (
  select o.empresa_id, o.id as orden_id, o.numero, o.contrato_id, o.proveedor_id, o.fecha_emision,
         coalesce(pr.razon_social, o.proveedor) as proveedor,
         upper(regexp_replace(coalesce(pr.rut, o.rut_proveedor, ''), '[^0-9kK]', '', 'g')) as rut,
         coalesce(f.facturas, 0) as facturas,
         coalesce(f.total, 0) as facturado,
         coalesce(a.pagado, 0) + coalesce(f.pagado, 0) as pagado,
         coalesce(a.libre, 0) as libre,
         a.desde,
         greatest(a.ultimo, f.ultimo) as ultimo,
         -- Como la orden impresa: el IVA sobre el neto total. Si la factura trajo IVA, la OC también.
         round(l.neto * i.factor)::bigint as total,
         round(l.por_facturar * i.factor)::bigint as por_facturar
    from pagadas pg
    join public.ordenes_compra_proveedor o on o.empresa_id = pg.empresa_id and o.id = pg.orden_id
    left join lineas ln on ln.empresa_id = o.empresa_id and ln.orden_id = o.id
    left join facturado f on f.empresa_id = o.empresa_id and f.orden_id = o.id
    left join anticipo a on a.empresa_id = o.empresa_id and a.orden_id = o.id
    left join public.proveedores pr on pr.empresa_id = o.empresa_id and pr.id = o.proveedor_id
    cross join lateral (
      select case when o.estado = 'anulada' then 0 else coalesce(ln.neto, 0) end as neto,
             case when o.estado = 'anulada' then 0 else coalesce(ln.por_facturar, 0) end as por_facturar,
             coalesce(ln.con_iva, false) as con_iva
    ) l
    cross join lateral (
      select case when l.con_iva or coalesce(f.con_iva, false) then 1.19 else 1 end as factor
    ) i
   where o.estado <> 'borrador'
),
/* Los documentos del SII que cobran algo (no guías, boletas ni notas). */
sii as materialized (
  select s.id, s.empresa_id, upper(regexp_replace(s.rut_emisor, '[^0-9kK]', '', 'g')) as rut, s.folio, s.fecha_emision, s.total,
         s.compra_id, s.datos -> 'oc' as oc
    from public.facturas_sii s
   where s.estado = 'detectada' and s.tipo_documento in (30, 32, 33, 34, 45, 46) and s.total > 0
),
/* Todos los números de documento ya registrados, con el RUT de su proveedor
   («14502 / 14571» son dos). */
numeros as (
  select distinct d.empresa_id, upper(regexp_replace(p.rut, '[^0-9kK]', '', 'g')) as rut, ltrim(x.folio, '0') as folio
    from (
      select empresa_id, proveedor_id, documento from public.compras where documento is not null
      union all
      select empresa_id, proveedor_id, documento from public.servicios where documento is not null
    ) d
    join public.proveedores p on p.empresa_id = d.empresa_id and p.id = d.proveedor_id and p.rut is not null
    cross join lateral regexp_split_to_table(d.documento, '\D+') as x(folio)
   where x.folio <> ''
),
/* Las que están en el SII y nadie registró. */
sueltas as materialized (
  select s.*
    from sii s
    left join numeros n on n.empresa_id = s.empresa_id and n.rut = s.rut and n.folio = s.folio
   where s.compra_id is null and n.folio is null
),
/* Para cada orden que espera factura: las sueltas de su proveedor desde que se emitió. */
candidatas as (
  select w.*, bool_or(w.citada) over (partition by w.empresa_id, w.orden_id) as alguna
    from (
      select o.empresa_id, o.orden_id, s.id, s.folio, s.fecha_emision, s.total,
             coalesce(s.oc ?| array[n.anio || n.correlativo, '*' || n.correlativo], false) as citada
        from orden o
        join sueltas s on s.empresa_id = o.empresa_id and s.rut = o.rut and s.fecha_emision >= o.fecha_emision
        cross join lateral (
          select substring(o.numero from '(\d{2})\D?\d{3,6}\s*$') as anio,
                 (substring(o.numero from '\d{2}\D?(\d{3,6})\s*$'))::int::text as correlativo
        ) n
       where o.rut <> '' and least(o.libre, o.por_facturar) > 1000
    ) w
),
/* Lo que la orden todavía espera de factura. Si alguna del SII la cita, valen solo esas. */
espera as materialized (
  select o.*, least(o.libre, o.por_facturar) as sin_factura,
         coalesce(k.citadas, false) as citadas, coalesce(k.n, 0) as sii_n, coalesce(k.total, 0) as sii_total, k.lista
    from orden o
    left join (
      select z.empresa_id, z.orden_id, bool_or(z.citada) as citadas, count(*)::int as n, sum(z.total)::bigint as total,
             jsonb_agg(jsonb_build_object('id', z.id, 'folio', z.folio, 'fecha', z.fecha_emision, 'total', z.total, 'citada', z.citada)
                       order by z.fecha_emision desc) as lista
        from candidatas z
       where z.citada or not z.alguna
       group by z.empresa_id, z.orden_id
    ) k on k.empresa_id = o.empresa_id and k.orden_id = o.orden_id
),
/* Una factura registrada, sumando todas las compras y servicios que la reparten. */
registrada as (
  select t.empresa_id, t.rut, t.folio, sum(t.pagado)::bigint as pagado, max(t.fecha_pago) as ultimo,
         min(t.contrato_id) as contrato_id, min(t.proveedor_id) as proveedor_id, min(t.proveedor) as proveedor,
         case when count(distinct t.orden_id) = 1 and bool_and(t.orden_id is not null) then min(t.orden_id) end as orden_id
    from (
      select c.empresa_id, upper(regexp_replace(p.rut, '[^0-9kK]', '', 'g')) as rut,
             ltrim(regexp_replace(c.documento, '\D', '', 'g'), '0') as folio,
             c.pagado + c.con_anticipo as pagado, c.fecha_pago, c.contrato_id, c.proveedor_id, p.razon_social as proveedor, c.orden_id
        from compra c
        join public.proveedores p on p.empresa_id = c.empresa_id and p.id = c.proveedor_id
       where c.documento ~ '^\D*\d+\D*$' and p.rut is not null
      union all
      select s.empresa_id, upper(regexp_replace(p.rut, '[^0-9kK]', '', 'g')),
             ltrim(regexp_replace(s.documento, '\D', '', 'g'), '0'),
             case when s.estado_pago = 'pagada' then s.total else 0 end, s.fecha_pago, s.contrato_id, s.proveedor_id, p.razon_social, null
        from public.servicios s
        join public.proveedores p on p.empresa_id = s.empresa_id and p.id = s.proveedor_id
       where s.documento ~ '^\D*\d+\D*$' and p.rut is not null and s.estado_pago <> 'anulada'
    ) t
   group by t.empresa_id, t.rut, t.folio
),
casos as (
  /* De más, seguro: contra la orden o contra sus facturas, la diferencia mayor. */
  select e.empresa_id, 'orden:' || e.orden_id || ':de_mas' as clave, 'de_mas'::text as tipo,
         case when e.pagado - e.total >= e.pagado - e.facturado - e.por_facturar then 'orden' else 'factura' end as contra,
         false as posible, e.orden_id, e.numero as orden_numero, null::text as documento,
         e.contrato_id, e.proveedor_id, e.proveedor, e.pagado,
         least(e.total, e.facturado + e.por_facturar) as comparado,
         e.pagado - least(e.total, e.facturado + e.por_facturar) as monto,
         e.facturas, e.facturado, e.por_facturar, e.ultimo as fecha_pago, null::jsonb as sii
    from espera e
   where e.pagado - least(e.total, e.facturado + e.por_facturar) > 1000

  union all

  /* De más, posible: la factura que falta está en el SII y es por menos. Con
     varias sin citar la orden no se adivina; sola, tiene que parecerse (10 %):
     si es mucho menor puede ser la primera de varias. */
  select e.empresa_id, 'orden:' || e.orden_id || ':de_mas', 'de_mas', 'sii', true, e.orden_id, e.numero, null,
         e.contrato_id, e.proveedor_id, e.proveedor, e.pagado,
         e.pagado - e.sin_factura + e.sii_total, e.sin_factura - e.sii_total,
         e.facturas, e.facturado, e.por_facturar, e.ultimo, e.lista
    from espera e
   where e.pagado - least(e.total, e.facturado + e.por_facturar) <= 1000
     and (e.citadas or e.sii_n = 1)
     and e.sin_factura - e.sii_total > 1000
     and e.sii_total >= e.sin_factura * 0.9

  union all

  /* Pagada y sin factura hace 7 días o más. */
  select e.empresa_id, 'orden:' || e.orden_id || ':sin_factura', 'sin_factura', null, false, e.orden_id, e.numero, null,
         e.contrato_id, e.proveedor_id, e.proveedor, e.pagado, e.facturado, e.sin_factura,
         e.facturas, e.facturado, e.por_facturar, e.desde, e.lista
    from espera e
   where e.sin_factura > 1000 and e.desde <= current_date - 7

  union all

  /* Registrada y pagada por más de lo que dice el SII. */
  select r.empresa_id, 'sii:' || r.rut || ':' || r.folio, 'de_mas', 'sii', false, r.orden_id,
         (select o.numero from public.ordenes_compra_proveedor o where o.empresa_id = r.empresa_id and o.id = r.orden_id), r.folio,
         r.contrato_id, r.proveedor_id, r.proveedor, r.pagado, s.total, r.pagado - s.total,
         1, r.pagado, 0::bigint, r.ultimo, null
    from registrada r
    join (
      select empresa_id, rut, folio, max(total) as total from sii group by empresa_id, rut, folio
    ) s on s.empresa_id = r.empresa_id and s.rut = r.rut and s.folio = r.folio
   where r.pagado - s.total > 1000
)
select c.empresa_id, c.clave, c.tipo, c.contra, c.posible, c.orden_id, c.orden_numero, c.documento,
       c.contrato_id, ct.nombre as contrato, c.proveedor_id, c.proveedor,
       c.pagado::bigint as pagado, c.comparado::bigint as comparado, c.monto::bigint as monto,
       c.facturas, c.facturado::bigint as facturado, c.por_facturar::bigint as por_facturar,
       c.fecha_pago, (current_date - c.fecha_pago) as dias, c.sii,
       r.id as revision_id, r.motivo, r.nota, r.resuelto_por_nombre, r.resuelto_en
  from casos c
  left join public.contratos ct on ct.empresa_id = c.empresa_id and ct.id = c.contrato_id
  -- Resuelto, mientras la diferencia no crezca.
  left join public.pagos_revisiones r
    on r.empresa_id = c.empresa_id and r.clave = c.clave and r.reabierto_en is null and c.monto <= r.monto + 1000;

comment on view public.pagos_por_revisar is
  'Pagos de más y OC pagadas sin factura (0169). Suma por OC todas sus facturas y pagos; con resuelto_en, ya se revisó.';
revoke all on public.pagos_por_revisar from anon;
grant select on public.pagos_por_revisar to authenticated, service_role;

-- ─── 3. Resolver y reabrir ──────────────────────────────────────────────────

create or replace function public.resolver_pago_por_revisar(p_clave text, p_motivo text, p_nota text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_emp text := public.empresa_actual();
  x record;
  quien text;
begin
  if v_emp is null or not (public.tiene_permiso('pagos.marcar') or public.tiene_permiso('pagos.programar')) then
    raise exception 'Tu acceso no permite resolver pagos por revisar.' using errcode = 'insufficient_privilege';
  end if;
  if p_motivo is null or p_motivo not in ('devolucion', 'saldo_a_favor', 'nota_credito', 'correcto') then
    raise exception 'Elige cómo se resolvió.' using errcode = 'check_violation';
  end if;
  if char_length(btrim(coalesce(p_nota, ''))) < 5 then
    raise exception 'Cuenta cómo se resolvió (al menos 5 caracteres).' using errcode = 'check_violation';
  end if;
  select tipo, monto, resuelto_en into x from public.pagos_por_revisar where empresa_id = v_emp and clave = p_clave;
  if not found then raise exception 'Ese caso ya no está por revisar.'; end if;
  if x.resuelto_en is not null then raise exception 'Ese caso ya está resuelto.'; end if;

  -- La diferencia creció después de resolverla: la revisión anterior queda en el historial.
  update public.pagos_revisiones set reabierto_en = now(), reabierto_por = auth.uid()
   where empresa_id = v_emp and clave = p_clave and reabierto_en is null;
  select p.nombre into quien from public.perfiles p where p.id = auth.uid() limit 1;
  insert into public.pagos_revisiones (empresa_id, clave, tipo, monto, motivo, nota, resuelto_por, resuelto_por_nombre)
  values (v_emp, p_clave, x.tipo, x.monto, p_motivo, btrim(p_nota), auth.uid(), quien);
end;
$$;
revoke all on function public.resolver_pago_por_revisar(text, text, text) from public, anon;
grant execute on function public.resolver_pago_por_revisar(text, text, text) to authenticated;

create or replace function public.reabrir_pago_por_revisar(p_clave text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not (public.tiene_permiso('pagos.marcar') or public.tiene_permiso('pagos.programar')) then
    raise exception 'Tu acceso no permite reabrir pagos por revisar.' using errcode = 'insufficient_privilege';
  end if;
  update public.pagos_revisiones set reabierto_en = now(), reabierto_por = auth.uid()
   where empresa_id = public.empresa_actual() and clave = p_clave and reabierto_en is null;
  if not found then raise exception 'Ese caso no estaba resuelto.'; end if;
end;
$$;
revoke all on function public.reabrir_pago_por_revisar(text) from public, anon;
grant execute on function public.reabrir_pago_por_revisar(text) to authenticated;

-- ─── 4. El correo: un solo resumen por empresa ──────────────────────────────
-- alertas_vigentes() de la 0161, igual, con un caso más al final.

alter table public.alertas_correo drop constraint if exists alertas_correo_tipo_check;
alter table public.alertas_correo add constraint alertas_correo_tipo_check
  check (tipo in ('caja_chica', 'oc_estimada', 'arriendo', 'oc_vencida', 'pago_revisar'));

create or replace function public.alertas_vigentes()
returns table (
  empresa_id text,
  clave text,
  tipo text,
  referencia text,
  titulo text,
  detalle text,
  url text,
  para text[]
)
language sql
stable
security definer
set search_path = public
as $$
  with admins as (
    select p.empresa_id, array_agg(distinct u.email::text) as correos
      from public.perfiles p
      join auth.users u on u.id = p.id
     where p.acceso_general = 'administrador' and u.email is not null
     group by p.empresa_id
  ),
  casos as (
    /* Caja chica por agotarse */
    select f.empresa_id,
           'caja_chica:' || f.id as clave,
           'caja_chica' as tipo,
           f.id as referencia,
           format('%s de %s se está agotando', f.concepto, f.persona_nombre) as titulo,
           format('Le quedan %s de los %s entregados (%s). El aviso salta bajo el %s %%. Repónlo o ciérralo en Pagos › Fondos por rendir.',
                  public.pesos_cl(greatest(f.saldo, 0)), public.pesos_cl(f.monto), f.id, f.aviso_pct) as detalle,
           '/abastecimiento/pagos/fondos/' as url,
           u.email::text as responsable
      from public.fondos_por_rendir_saldo f
      left join auth.users u on u.id = f.creado_por
     where f.por_agotarse

    union all

    /* OC de valor estimado: terminó su período y falta el estado de pago final */
    select e.empresa_id,
           'oc_estimada:' || e.id,
           'oc_estimada',
           e.id,
           format('Falta liquidar la OC %s con el estado de pago final', e.numero),
           format('%s · %s · período hasta el %s · estimado %s neto. Liquídala con el EDP del proveedor (lo usado de verdad): si fue menos, se cierra lo que sobra; si fue más, se agrega el mayor uso.',
                  e.proveedor, e.contrato_id, to_char(e.hasta, 'DD-MM-YYYY'), public.pesos_cl(e.estimado)),
           '/abastecimiento/ordenes/',
           nullif(btrim(o.emisor_correo), '')
      from public.ordenes_estimadas e
      join public.ordenes_compra_proveedor o on o.empresa_id = e.empresa_id and o.id = e.id
     where e.situacion = 'por_liquidar'

    union all

    /* Arriendos por renovar o sin OC al día (como estadoDe en lib/arriendos.ts) */
    select a.empresa_id,
           'arriendo:' || a.id || ':' || e.estado,
           'arriendo',
           a.id,
           case e.estado
             when 'por_renovar' then format('El arriendo de %s se cubre hasta el %s', a.descripcion, to_char(r.hasta, 'DD-MM-YYYY'))
             else format('El arriendo de %s está sin OC desde el %s', a.descripcion, to_char(r.hasta, 'DD-MM-YYYY'))
           end,
           format('%s · %s%s. Enlaza la OC (o el pago) del período siguiente, o registra la devolución si ya no se usa.',
                  a.proveedor, a.contrato_id, case when a.identificador is not null then ' · ' || a.identificador else '' end),
           '/abastecimiento/arriendos/',
           u.email::text
      from public.arriendos a
      cross join lateral (
        select max(x.hasta) as hasta from public.arriendo_respaldos x
         where x.empresa_id = a.empresa_id and x.arriendo_id = a.id
      ) r
      cross join lateral (
        select case when r.hasta < current_date then 'sin_oc' else 'por_renovar' end as estado
      ) e
      left join auth.users u on u.id = a.creado_por
     where a.devuelto_el is null and r.hasta is not null and r.hasta - current_date <= 7

    union all

    /* OC vencidas sin factura (0161): UN resumen por empresa, con las más
       atrasadas. Vencida = emisión + días de la condición de la OC (la ficha
       del proveedor si la OC no dice nada). Sale cuando llega la factura o se
       paga entera sin factura. */
    select v.empresa_id,
           'oc_vencida:resumen',
           'oc_vencida',
           'resumen',
           format('%s %s de compra %s sin factura', v.n,
                  case when v.n = 1 then 'orden' else 'órdenes' end,
                  case when v.n = 1 then 'vencida' else 'vencidas' end),
           format('Saldo sin facturar %s neto. Las más atrasadas: %s. Pídele la factura al proveedor; si factura después del pago, págala sin factura desde la nómina (queda como anticipo y la factura nace pagada).',
                  public.pesos_cl(v.neto), v.top),
           '/abastecimiento/pagos/',
           null::text
      from (
        select o.empresa_id,
               count(*)::int as n,
               sum(o.saldo)::bigint as neto,
               array_to_string((array_agg(format('%s %s (%s, %s d)', o.numero, left(o.proveedor, 30), public.pesos_cl(o.saldo), o.atraso)
                                          order by o.atraso desc))[1:5], ' · ') as top
          from (
            select oc.empresa_id, oc.numero, coalesce(pr.razon_social, oc.proveedor) as proveedor,
                   (r.neto - r.facturado) as saldo,
                   current_date - (oc.fecha_emision + coalesce(public.dias_de_condicion(oc.condiciones_pago),
                                                               nullif(pr.dias_credito, 0), 30)) as atraso
              from public.ordenes_compra_proveedor oc
              join public.ordenes_proveedor_resumen r on r.id = oc.id and r.contrato_id = oc.contrato_id
              left join public.proveedores pr on pr.empresa_id = oc.empresa_id and pr.id = oc.proveedor_id
             where oc.estado in ('emitida', 'parcial', 'recibida')
               and r.neto > r.facturado
               and public.orden_por_anticipar(oc.empresa_id, oc.id) > 0
          ) o
         where o.atraso > 0
         group by o.empresa_id
      ) v

    union all

    /* Pagos por revisar (0169): UN resumen por empresa, con los más grandes.
       Sale cuando la factura calza o alguien lo resuelve en Pagos › Por revisar. */
    select v.empresa_id,
           'pago_revisar:resumen',
           'pago_revisar',
           'resumen',
           concat_ws(' y ',
             case when v.n_mas > 0 then format('%s %s de más', v.n_mas, case when v.n_mas = 1 then 'pago' else 'pagos' end) end,
             case when v.n_sin > 0 then format('%s %s sin factura', v.n_sin, case when v.n_sin = 1 then 'orden pagada' else 'órdenes pagadas' end) end),
           concat_ws(' ',
             case when v.n_mas > 0 then format('De más: %s (%s).', public.pesos_cl(v.mas), v.top_mas) end,
             case when v.n_sin > 0 then format('Sin factura hace 7 días o más: %s (%s).', public.pesos_cl(v.sin), v.top_sin) end,
             'Revísalos en Pagos › Por revisar: registra la factura que falta o resuelve la diferencia con su motivo.'),
           '/abastecimiento/pagos/?vista=revisar',
           null::text
      from (
        select x.empresa_id,
               count(*) filter (where x.tipo = 'de_mas')::int as n_mas,
               count(*) filter (where x.tipo = 'sin_factura')::int as n_sin,
               sum(x.monto) filter (where x.tipo = 'de_mas') as mas,
               sum(x.monto) filter (where x.tipo = 'sin_factura') as sin,
               array_to_string((array_agg(format('%s %s %s%s', coalesce(x.orden_numero, 'Factura ' || x.documento), left(x.proveedor, 30), public.pesos_cl(x.monto), case when x.posible then ' (posible)' else '' end)
                                          order by x.monto desc) filter (where x.tipo = 'de_mas'))[1:5], ' · ') as top_mas,
               array_to_string((array_agg(format('%s %s %s, %s d', x.orden_numero, left(x.proveedor, 30), public.pesos_cl(x.monto), x.dias)
                                          order by x.dias desc) filter (where x.tipo = 'sin_factura'))[1:5], ' · ') as top_sin
          from public.pagos_por_revisar x
         where x.resuelto_en is null
         group by x.empresa_id
      ) v
  )
  select c.empresa_id, c.clave, c.tipo, c.referencia, c.titulo, c.detalle, c.url,
         array(select distinct x from unnest(array_remove(array[c.responsable], null) || coalesce(ad.correos, '{}')) x
                where x is not null and x <> '') as para
    from casos c
    left join admins ad on ad.empresa_id = c.empresa_id;
$$;
revoke all on function public.alertas_vigentes() from public, anon, authenticated;
grant execute on function public.alertas_vigentes() to service_role;

notify pgrst, 'reload schema';

commit;

-- Comprobación (los casos de hoy en Valar):
select tipo, contra, posible, orden_numero, documento, proveedor, pagado, comparado, monto, dias
  from public.pagos_por_revisar where empresa_id = 'valar' order by tipo, monto desc;
