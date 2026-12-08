-- 0152 · Caja chica por agotarse
--
-- Un fondo por rendir (0137) avisa cuando lo que le queda baja de un porcentaje
-- de lo entregado: 15 % por defecto, ajustable por fondo.
--
-- El aviso se resuelve:
--   · reponiéndolo: un fondo nuevo que dice a cuál repone (`repone_a`), o
--   · cerrándolo.
-- Mientras no se resuelva, sigue avisando (el correo de alertas lo repite).

alter table public.fondos_por_rendir
  add column if not exists aviso_pct smallint not null default 15
    check (aviso_pct between 0 and 90),
  add column if not exists repone_a text;

comment on column public.fondos_por_rendir.aviso_pct is
  'Avisa cuando el saldo baja de este % del monto entregado (0152).';
comment on column public.fondos_por_rendir.repone_a is
  'El fondo que este repone: al reponerlo, el anterior deja de avisar (0152).';

do $$ begin
  alter table public.fondos_por_rendir
    add constraint fondos_por_rendir_repone_fkey foreign key (empresa_id, repone_a)
      references public.fondos_por_rendir (empresa_id, id) on delete set null (repone_a);
exception when duplicate_object then null; end $$;

create index if not exists fondos_por_rendir_repone_idx
  on public.fondos_por_rendir (empresa_id, repone_a) where repone_a is not null;

-- La vista suma columnas: se vuelve a crear (nadie más depende de ella).
drop view if exists public.fondos_por_rendir_saldo;

create view public.fondos_por_rendir_saldo
with (security_invoker = true) as
select f.*,
       coalesce(r.rendido, 0)::bigint as rendido,
       (f.monto - coalesce(r.rendido, 0))::bigint as saldo,
       coalesce(r.rendiciones, 0)::int as rendiciones,
       case when f.cerrado_en is not null then 'cerrado'
            when f.entregado_en is null then 'por_entregar'
            when coalesce(r.rendido, 0) = 0 then 'entregado'
            when coalesce(r.rendido, 0) < f.monto then 'rendido_en_parte'
            else 'rendido' end as estado,
       rep.id as repuesto_por,
       /* Entregado, abierto, sin reponer y con poco (o nada) por gastar. */
       (f.entregado_en is not null and f.cerrado_en is null and rep.id is null
        and (f.monto - coalesce(r.rendido, 0)) <= round(f.monto * f.aviso_pct / 100.0)) as por_agotarse
  from public.fondos_por_rendir f
  left join lateral (
    select sum(rc.total) as rendido, count(*) as rendiciones
      from public.compras rc
     where rc.empresa_id = f.empresa_id and rc.fondo_id = f.id and rc.estado_pago <> 'anulada'
  ) r on true
  left join lateral (
    select n.id from public.fondos_por_rendir n
     where n.empresa_id = f.empresa_id and n.repone_a = f.id
     order by n.creado_en desc
     limit 1
  ) rep on true;

comment on view public.fondos_por_rendir_saldo is
  'Cada fondo con lo rendido y el saldo: positivo = falta rendir o devolver; negativo = hay que reembolsarle a la persona. `por_agotarse` = queda menos del aviso_pct y no se ha repuesto (0152).';
grant select on public.fondos_por_rendir_saldo to authenticated;
