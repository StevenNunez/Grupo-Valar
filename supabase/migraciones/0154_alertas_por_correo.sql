-- 0154 · Alertas por correo, para casos puntuales
--
-- No es un resumen diario: cada caso manda SU correo cuando aparece y, si nadie
-- lo resuelve, un recordatorio cada 3 días diciendo que sigue sin resolverse.
-- «Resolver» es que cambie lo que lo hizo saltar; ahí se anota resuelta y no
-- se manda nada más.
--
-- Los casos (por ahora):
--   caja_chica   un fondo por rendir por agotarse (0152) → se resuelve
--                reponiéndolo o cerrándolo.
--   oc_estimada  una OC de valor estimado (arriendo o servicio por unidad) cuyo
--                período terminó sin liquidarse con el estado de pago final
--                (0153) → liquidándola con el EDP o anulándola.
--   arriendo     un arriendo por renovar o sin OC al día (0135/0136) →
--                enlazando la OC del período o registrando la devolución.
--
-- Quién lo recibe: quien creó el fondo / emitió la OC / registró el arriendo,
-- con copia a los administradores generales de la empresa. Si el responsable
-- no tiene correo, solo los administradores.
--
-- El envío lo hace el servidor (/api/alertas/revisar) con la clave de
-- servicio: lo llama el cron de Vercel una vez al día y un administrador desde
-- la pantalla («Revisar ahora»).

create table if not exists public.alertas_correo (
  empresa_id text not null references public.empresas (id),
  clave text not null,
  tipo text not null check (tipo in ('caja_chica', 'oc_estimada', 'arriendo')),
  referencia text not null,
  titulo text not null,
  detalle text not null default '',
  url text not null default '/',
  para text[] not null default '{}',
  abierta_en timestamptz not null default now(),
  ultimo_envio timestamptz,
  envios int not null default 0,
  ultimo_error text,
  resuelta_en timestamptz,
  primary key (empresa_id, clave)
);

comment on table public.alertas_correo is
  'Registro de alertas por correo (0154): qué se avisó, a quién, cuántas veces y cuándo se resolvió. La escribe solo el servidor.';

create index if not exists alertas_correo_abiertas_idx
  on public.alertas_correo (empresa_id, abierta_en desc) where resuelta_en is null;

alter table public.alertas_correo enable row level security;
drop policy if exists "alertas correo: lee" on public.alertas_correo;
create policy "alertas correo: lee" on public.alertas_correo for select to authenticated
  using (empresa_id = (select public.empresa_actual()) and (select public.es_admin_general()));
-- Sin políticas de escritura: solo la clave de servicio escribe.
grant select on public.alertas_correo to authenticated;

/* Pesos chilenos: 1234567 → $1.234.567. */
create or replace function public.pesos_cl(n numeric)
returns text
language sql
immutable
as $$
  select case when n < 0 then '-' else '' end || '$' || replace(to_char(abs(round(n)), 'FM999,999,999,999'), ',', '.');
$$;

/* Lo que hoy merece un aviso, en todas las empresas. Solo para el servidor. */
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
  )
  select c.empresa_id, c.clave, c.tipo, c.referencia, c.titulo, c.detalle, c.url,
         array(select distinct x from unnest(array_remove(array[c.responsable], null) || coalesce(ad.correos, '{}')) x
                where x is not null and x <> '') as para
    from casos c
    left join admins ad on ad.empresa_id = c.empresa_id;
$$;

revoke all on function public.alertas_vigentes() from public, anon, authenticated;
grant execute on function public.alertas_vigentes() to service_role;
