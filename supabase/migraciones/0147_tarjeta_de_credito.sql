-- ============================================================================
-- 0147 · Tarjeta de crédito de la empresa
--
-- CÓMO SE APLICA: Supabase → SQL Editor del proyecto GRUPO VALAR → pegar entero
-- → Run. Idempotente. Va DESPUÉS de la 0146.
--
-- Pedido del usuario (08-12-2026): Valar tiene una tarjeta con cupo de
-- $8.000.000 que usan varias personas, con UNA encargada; se paga el total cada
-- mes. Hay que saber en qué se gasta y a qué centro de costo va.
--
-- La regla que no se negocia (la misma de la caja chica, 0137):
--   · CADA COMPRA con la tarjeta es costo: una compra directa más, en su
--     contrato (o en Oficina Central) y en su mes, ya pagada (la pagó la tarjeta).
--   · PAGAR EL ESTADO DE CUENTA NO ES COSTO: es saldar la deuda con el banco.
--     Va en `tarjeta_pagos` y solo baja el cupo usado.
--
-- Piezas:
--   · `tarjetas_credito`: la tarjeta (banco, 4 últimos dígitos, encargado, cupo).
--   · `compras.tarjeta_id` + `compras.tarjeta_usada_por`: con qué tarjeta y quién.
--   · `compras.tarjeta_revisada_en`: el encargado la revisó (rendida).
--   · `tarjeta_pagos`: los pagos del estado de cuenta.
--   · `tarjetas_resumen`: cupo usado y disponible, y lo que falta revisar.
--   · `asignar_tarjeta()` y `revisar_compra_tarjeta()`.
-- ============================================================================

begin;

-- ─── 1. La tarjeta ──────────────────────────────────────────────────────────
create table if not exists public.tarjetas_credito (
  empresa_id text not null default public.empresa_actual() references public.empresas (id),
  id text not null default ('TC-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6))),
  nombre text not null check (btrim(nombre) <> '' and length(nombre) <= 60),
  banco text check (banco is null or length(banco) <= 60),
  ultimos_digitos text check (ultimos_digitos is null or ultimos_digitos ~ '^\d{4}$'),
  -- Quien responde por ella: revisa las compras de todos y paga el estado de cuenta.
  encargado text not null check (btrim(encargado) <> '' and length(encargado) <= 80),
  cupo bigint not null check (cupo > 0),
  -- Día del mes en que el banco cierra el estado de cuenta (informativo).
  dia_cierre smallint check (dia_cierre is null or dia_cierre between 1 and 31),
  activa boolean not null default true,
  observaciones text,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  creado_por uuid references auth.users (id) on delete set null,
  actualizado_por uuid references auth.users (id) on delete set null,
  primary key (empresa_id, id)
);

comment on table public.tarjetas_credito is
  'Tarjetas de crédito de la empresa (0147). Sus compras son costo (compras.tarjeta_id); pagar el estado de cuenta no (tarjeta_pagos).';

drop trigger if exists tarjetas_credito_actualizado on public.tarjetas_credito;
create trigger tarjetas_credito_actualizado before update on public.tarjetas_credito
  for each row execute function public.tocar_actualizado_en();
drop trigger if exists tarjetas_credito_autoria on public.tarjetas_credito;
create trigger tarjetas_credito_autoria before insert or update on public.tarjetas_credito
  for each row execute function public.marcar_autoria();
drop trigger if exists tarjetas_credito_auditoria on public.tarjetas_credito;
create trigger tarjetas_credito_auditoria after insert or update or delete on public.tarjetas_credito
  for each row execute function public.registrar_auditoria();

alter table public.tarjetas_credito enable row level security;
-- La ve quien ve Pagos; la administra quien marca pagos.
drop policy if exists "tarjetas: lee" on public.tarjetas_credito;
create policy "tarjetas: lee" on public.tarjetas_credito for select to authenticated
  using (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('pagos.ver')));
drop policy if exists "tarjetas: crea" on public.tarjetas_credito;
create policy "tarjetas: crea" on public.tarjetas_credito for insert to authenticated
  with check (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('pagos.marcar')));
drop policy if exists "tarjetas: modifica" on public.tarjetas_credito;
create policy "tarjetas: modifica" on public.tarjetas_credito for update to authenticated
  using (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('pagos.marcar')))
  with check (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('pagos.marcar')));
grant select, insert, update on public.tarjetas_credito to authenticated;

-- ─── 2. Las compras con tarjeta ─────────────────────────────────────────────
alter table public.compras add column if not exists tarjeta_id text;
alter table public.compras add column if not exists tarjeta_usada_por text
  check (tarjeta_usada_por is null or length(tarjeta_usada_por) <= 80);
alter table public.compras add column if not exists tarjeta_revisada_en timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'compras_tarjeta_fkey') then
    alter table public.compras add constraint compras_tarjeta_fkey foreign key (empresa_id, tarjeta_id)
      references public.tarjetas_credito (empresa_id, id) on delete restrict;
  end if;
end $$;
create index if not exists compras_tarjeta_idx on public.compras (empresa_id, tarjeta_id) where tarjeta_id is not null;

comment on column public.compras.tarjeta_id is
  'Pagada con esta tarjeta de crédito (0147): es costo en su contrato y su mes, y nace pagada el día de la compra.';
comment on column public.compras.tarjeta_usada_por is 'Quién usó la tarjeta en esta compra.';
comment on column public.compras.tarjeta_revisada_en is 'Cuándo el encargado de la tarjeta revisó la compra (comprobante y centro de costo).';

-- Una compra con tarjeta queda pagada desde el día en que se hizo: no pasa por la nómina.
create or replace function public.asignar_tarjeta(p_compra text, p_tarjeta text, p_usada_por text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_empresa text := public.empresa_actual();
  v_compra record;
begin
  if not (public.tiene_permiso('pagos.marcar') or public.tiene_permiso('gestion.editar')) then
    raise exception 'Tu acceso no permite registrar compras con tarjeta.';
  end if;
  select * into v_compra from public.compras where empresa_id = v_empresa and id = p_compra;
  if not found then
    raise exception 'La compra % no existe.', p_compra;
  end if;
  if v_compra.orden_id is not null then
    raise exception 'Una factura de orden de compra se paga en Pagos, no con la tarjeta.';
  end if;
  if p_tarjeta is null then
    update public.compras set tarjeta_id = null, tarjeta_usada_por = null, tarjeta_revisada_en = null
     where empresa_id = v_empresa and id = p_compra;
    return;
  end if;
  if not exists (select 1 from public.tarjetas_credito where empresa_id = v_empresa and id = p_tarjeta) then
    raise exception 'La tarjeta % no existe.', p_tarjeta;
  end if;
  if exists (select 1 from public.pagos_factura where empresa_id = v_empresa and compra_id = p_compra) then
    raise exception 'La compra ya tiene pagos anotados: no se puede pasar a la tarjeta.';
  end if;
  update public.compras
     set tarjeta_id = p_tarjeta,
         tarjeta_usada_por = nullif(btrim(coalesce(p_usada_por, '')), ''),
         estado_pago = 'pagada',
         fecha_pago = coalesce(fecha_pago, fecha)
   where empresa_id = v_empresa and id = p_compra;
end;
$$;
grant execute on function public.asignar_tarjeta(text, text, text) to authenticated;

-- El encargado la da por revisada (o la reabre).
create or replace function public.revisar_compra_tarjeta(p_compra text, p_revisada boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.tiene_permiso('pagos.marcar') then
    raise exception 'Tu acceso no permite revisar compras con tarjeta.';
  end if;
  update public.compras
     set tarjeta_revisada_en = case when p_revisada then now() end
   where empresa_id = public.empresa_actual() and id = p_compra and tarjeta_id is not null;
  if not found then
    raise exception 'La compra % no está pagada con tarjeta.', p_compra;
  end if;
end;
$$;
grant execute on function public.revisar_compra_tarjeta(text, boolean) to authenticated;

-- ─── 3. Los pagos del estado de cuenta (no son costo) ───────────────────────
create table if not exists public.tarjeta_pagos (
  empresa_id text not null default public.empresa_actual() references public.empresas (id),
  id uuid not null default gen_random_uuid(),
  tarjeta_id text not null,
  fecha date not null,
  monto bigint not null check (monto > 0),
  -- El estado de cuenta que se paga, p. ej. «2026-11».
  periodo text check (periodo is null or periodo ~ '^\d{4}-\d{2}$'),
  referencia text check (referencia is null or length(referencia) <= 120),
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  creado_por uuid references auth.users (id) on delete set null,
  actualizado_por uuid references auth.users (id) on delete set null,
  primary key (empresa_id, id),
  constraint tarjeta_pagos_tarjeta_fkey foreign key (empresa_id, tarjeta_id)
    references public.tarjetas_credito (empresa_id, id) on delete restrict
);

comment on table public.tarjeta_pagos is
  'Pagos del estado de cuenta de una tarjeta (0147). Saldan la deuda con el banco: NO son costo; el costo son sus compras.';

drop trigger if exists tarjeta_pagos_actualizado on public.tarjeta_pagos;
create trigger tarjeta_pagos_actualizado before update on public.tarjeta_pagos
  for each row execute function public.tocar_actualizado_en();
drop trigger if exists tarjeta_pagos_autoria on public.tarjeta_pagos;
create trigger tarjeta_pagos_autoria before insert or update on public.tarjeta_pagos
  for each row execute function public.marcar_autoria();
drop trigger if exists tarjeta_pagos_auditoria on public.tarjeta_pagos;
create trigger tarjeta_pagos_auditoria after insert or update or delete on public.tarjeta_pagos
  for each row execute function public.registrar_auditoria();

alter table public.tarjeta_pagos enable row level security;
drop policy if exists "tarjeta pagos: lee" on public.tarjeta_pagos;
create policy "tarjeta pagos: lee" on public.tarjeta_pagos for select to authenticated
  using (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('pagos.ver')));
drop policy if exists "tarjeta pagos: crea" on public.tarjeta_pagos;
create policy "tarjeta pagos: crea" on public.tarjeta_pagos for insert to authenticated
  with check (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('pagos.marcar')));
drop policy if exists "tarjeta pagos: modifica" on public.tarjeta_pagos;
create policy "tarjeta pagos: modifica" on public.tarjeta_pagos for update to authenticated
  using (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('pagos.marcar')))
  with check (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('pagos.marcar')));
drop policy if exists "tarjeta pagos: elimina" on public.tarjeta_pagos;
create policy "tarjeta pagos: elimina" on public.tarjeta_pagos for delete to authenticated
  using (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('pagos.marcar')));
grant select, insert, update, delete on public.tarjeta_pagos to authenticated;

-- ─── 4. Cupo y control ──────────────────────────────────────────────────────
-- Usado = lo comprado con la tarjeta − lo pagado al banco.
-- Por revisar = compras que el encargado todavía no da por rendidas.
-- Sin comprobante = compras sin N° de documento.
create or replace view public.tarjetas_resumen
with (security_invoker = true) as
select t.empresa_id, t.id, t.nombre, t.banco, t.ultimos_digitos, t.encargado, t.cupo, t.dia_cierre, t.activa, t.observaciones,
       coalesce(c.comprado, 0) as comprado,
       coalesce(p.pagado, 0) as pagado,
       greatest(coalesce(c.comprado, 0) - coalesce(p.pagado, 0), 0) as usado,
       t.cupo - greatest(coalesce(c.comprado, 0) - coalesce(p.pagado, 0), 0) as disponible,
       coalesce(c.compras, 0) as compras,
       coalesce(c.por_revisar, 0) as por_revisar,
       coalesce(c.sin_comprobante, 0) as sin_comprobante,
       p.ultimo_pago
  from public.tarjetas_credito t
  left join lateral (
    select sum(x.total) as comprado,
           count(*) as compras,
           count(*) filter (where x.tarjeta_revisada_en is null) as por_revisar,
           count(*) filter (where x.documento is null) as sin_comprobante
      from public.compras x
     where x.empresa_id = t.empresa_id and x.tarjeta_id = t.id and x.estado_pago <> 'anulada'
  ) c on true
  left join lateral (
    select sum(y.monto) as pagado, max(y.fecha) as ultimo_pago
      from public.tarjeta_pagos y
     where y.empresa_id = t.empresa_id and y.tarjeta_id = t.id
  ) p on true;

grant select on public.tarjetas_resumen to authenticated;

commit;

notify pgrst, 'reload schema';
