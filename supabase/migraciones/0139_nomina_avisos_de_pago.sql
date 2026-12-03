-- ════════════════════════════════════════════════════════════════════════════
-- 0139 — Aviso de pago al proveedor
-- ════════════════════════════════════════════════════════════════════════════
--
-- CÓMO SE APLICA: Supabase → SQL Editor → pegar entero → Run. Idempotente.
-- Va después de la 0138.
--
-- Cuando una nómina queda pagada, la plataforma le escribe a cada proveedor qué
-- facturas se le pagaron, cuánto y a qué cuenta. El correo del banco (línea 03)
-- solo admite una casilla y es la de quien paga; este aviso es el que recibe
-- el proveedor.
--
-- Cada aviso se anota ANTES de mandar el correo y se borra si el correo no sale
-- (igual que el envío de una OC, 0069): un proveedor recibe un aviso por
-- nómina, aunque alguien apriete dos veces el botón. Lo escribe solo el
-- servidor, con la clave de servicio; la pantalla lo lee.

begin;

create table if not exists public.nominas_pago_avisos (
  empresa_id     text not null default public.empresa_actual() references public.empresas (id),
  id             uuid not null default gen_random_uuid(),
  nomina_id      text not null,
  proveedor_id   text not null,
  para           text not null,
  cc             text[] not null default '{}',
  monto          bigint not null check (monto > 0),
  facturas       integer not null default 0,
  enviado_en     timestamptz not null default now(),
  enviado_por    uuid references auth.users (id) on delete set null,
  enviado_por_nombre text,
  primary key (empresa_id, id),
  constraint nominas_pago_avisos_nomina_fkey foreign key (empresa_id, nomina_id)
    references public.nominas_pago (empresa_id, id) on delete cascade,
  constraint nominas_pago_avisos_proveedor_fkey foreign key (empresa_id, proveedor_id)
    references public.proveedores (empresa_id, id) on delete cascade
);

create unique index if not exists nominas_pago_avisos_unico
  on public.nominas_pago_avisos (empresa_id, nomina_id, proveedor_id);

comment on table public.nominas_pago_avisos is
  'Avisos de pago que la plataforma le mandó a cada proveedor por una nómina pagada. Uno por proveedor y nómina (0139).';
comment on column public.nominas_pago_avisos.para is
  'A qué correo se mandó: el de pago del proveedor o, si no tiene, el de contacto. Este es el que se usó ese día.';

alter table public.nominas_pago_avisos enable row level security;

drop policy if exists "avisos de pago: lee" on public.nominas_pago_avisos;
create policy "avisos de pago: lee" on public.nominas_pago_avisos for select to authenticated
  using (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('pagos.ver')));

-- Sin políticas de escritura: solo el servidor (clave de servicio) anota avisos.
grant select on public.nominas_pago_avisos to authenticated;

notify pgrst, 'reload schema';

commit;
