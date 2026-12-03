-- ════════════════════════════════════════════════════════════════════════════
-- 0137 — Nómina de pago del Banco de Chile, cuentas bancarias confirmadas y
--        fondos por rendir
-- ════════════════════════════════════════════════════════════════════════════
--
-- CÓMO SE APLICA: Supabase → SQL Editor → pegar entero → Run. Idempotente.
-- Va después de la 0136.
--
-- Pedido del 02-12-2026. Los pagos (sobre todo los al contado) se escribían
-- tres veces: el detalle del gasto en una planilla, los datos de la
-- transferencia en otra hoja, y eso pegado en la «Macro BCH», que escribía el
-- TXT que se sube al banco. Ahora la nómina se arma en Pagos y la plataforma
-- escribe el TXT (lib/nomina-bch.ts, probado byte a byte contra la macro).
--
--   · `cuentas_bancarias`: a qué cuenta se transfiere. Una cuenta nueva nace
--     «por confirmar» y SOLO una persona con `pagos.cuentas` la confirma, una
--     por una; queda quién y cuándo. Una cuenta confirmada no se corrige: se
--     agrega la nueva y la anterior queda en el historial («reemplazada»).
--     La nómina solo acepta cuentas confirmadas.
--     El titular puede no ser el proveedor (Valijas se le paga a la persona).
--   · `cuentas_bancarias_alertas`: la misma cuenta en otro titular u otro
--     proveedor, o un proveedor que cambia de cuenta. Se miran al confirmar.
--   · `nominas_pago` y sus líneas: borrador → generada (TXT descargado; sus
--     pagos no entran a otra nómina) → pagada (la marca la persona cuando el
--     banco procesó todo; ahí cada factura o cuota queda pagada) / anulada.
--     Una generada se puede reabrir si el banco la rechaza.
--   · `fondos_por_rendir`: la caja chica. Entregarla NO es costo: el costo
--     nace cuando la persona rinde con sus boletas (una compra con
--     `fondo_id`, que nace pagada porque la plata ya se entregó). El saldo
--     dice cuánto falta rendir o, si es negativo, cuánto hay que reembolsar.
--   · `config_nomina_bch`: convenio, correo de aviso, glosa y el tope por
--     transferencia ($5.000.000: sobre eso el banco no procesa; se parte).
--     El RUT es el de la empresa (0094).

begin;

-- ─── 1. El permiso ──────────────────────────────────────────────────────────

insert into public.permisos (id, titulo, descripcion, grupo, orden, modulo_id, lectura) values
  ('pagos.cuentas', 'Confirmar cuentas bancarias',
   'Aprobar, una por una, las cuentas a las que se transfiere, y los datos del convenio con el banco.',
   'Abastecimiento', 50, 'abastecimiento', false)
on conflict (id) do update
  set titulo = excluded.titulo, descripcion = excluded.descripcion, grupo = excluded.grupo,
      orden = excluded.orden, modulo_id = excluded.modulo_id, lectura = excluded.lectura;
-- Ningún nivel lo trae de fábrica: lo tiene el Administrador (todo) y se
-- prende persona por persona.

-- ─── 2. Configuración por empresa ───────────────────────────────────────────

create table if not exists public.config_nomina_bch (
  empresa_id text primary key default public.empresa_actual() references public.empresas (id),
  convenio text not null check (convenio ~ '^\d{1,3}$'),
  -- Adónde avisa el banco cada abono (el banco admite uno solo).
  correo_aviso text check (correo_aviso is null or length(correo_aviso) <= 80),
  glosa text not null default 'Pago Proveedores' check (btrim(glosa) <> '' and length(glosa) <= 119),
  tope_transferencia bigint not null default 5000000 check (tope_transferencia > 0),
  -- Empresa de prueba (demo): el archivo sale marcado y no se sube a ningún banco.
  es_prueba boolean not null default false,
  actualizado_en timestamptz not null default now(),
  actualizado_por uuid references auth.users (id) on delete set null
);

comment on table public.config_nomina_bch is
  'Datos del convenio de pago a proveedores con el Banco de Chile (0137). El RUT es el de empresas.rut.';

drop trigger if exists config_nomina_bch_actualizado on public.config_nomina_bch;
create trigger config_nomina_bch_actualizado before update on public.config_nomina_bch
  for each row execute function public.tocar_actualizado_en();
drop trigger if exists config_nomina_bch_auditoria on public.config_nomina_bch;
create trigger config_nomina_bch_auditoria after insert or update or delete on public.config_nomina_bch
  for each row execute function public.registrar_auditoria();

alter table public.config_nomina_bch enable row level security;
drop policy if exists "config bch: lee" on public.config_nomina_bch;
create policy "config bch: lee" on public.config_nomina_bch for select to authenticated
  using (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('pagos.ver')));
drop policy if exists "config bch: crea" on public.config_nomina_bch;
create policy "config bch: crea" on public.config_nomina_bch for insert to authenticated
  with check (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('pagos.cuentas')));
drop policy if exists "config bch: modifica" on public.config_nomina_bch;
create policy "config bch: modifica" on public.config_nomina_bch for update to authenticated
  using (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('pagos.cuentas')))
  with check (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('pagos.cuentas')));
grant select, insert, update on public.config_nomina_bch to authenticated;

-- El demo: convenio de mentira y marcado como prueba. Valar se configura
-- desde la pantalla (o con su SQL local): sus datos no van en el repositorio.
insert into public.config_nomina_bch (empresa_id, convenio, glosa, es_prueba)
select 'demo', '0', 'Pago Proveedores', true
 where exists (select 1 from public.empresas where id = 'demo')
on conflict (empresa_id) do nothing;

-- ─── 3. Cuentas bancarias ───────────────────────────────────────────────────

create table if not exists public.cuentas_bancarias (
  empresa_id text not null default public.empresa_actual() references public.empresas (id),
  id text not null default ('CB-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))),
  -- A quién se le paga con esta cuenta. Nulo: una persona (caja chica, reembolso).
  proveedor_id text,
  -- El dueño de la cuenta: "12345678-K", sin puntos.
  titular_rut text not null check (titular_rut ~ '^\d{7,9}-[0-9K]$'),
  titular_nombre text not null check (btrim(titular_nombre) <> '' and length(titular_nombre) <= 60),
  -- Código del banco en la nómina (001 Banco de Chile, 012 BancoEstado…).
  banco text not null check (banco ~ '^\d{3}$'),
  tipo_cuenta text not null check (tipo_cuenta in ('corriente', 'vista', 'ahorro')),
  numero text not null check (numero ~ '^\d{1,22}$'),
  estado text not null default 'por_confirmar'
    check (estado in ('por_confirmar', 'confirmada', 'rechazada', 'reemplazada')),
  -- De dónde salió: «Nómina del 27-11-2026», «Ficha del proveedor», «Correo del proveedor»…
  origen text,
  confirmada_por uuid references auth.users (id) on delete set null,
  confirmada_en timestamptz,
  -- Por qué se rechazó o se reemplazó.
  motivo text,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  creado_por uuid references auth.users (id) on delete set null,
  actualizado_por uuid references auth.users (id) on delete set null,
  primary key (empresa_id, id),
  constraint cuentas_bancarias_proveedor_fkey foreign key (empresa_id, proveedor_id)
    references public.proveedores (empresa_id, id) on delete restrict
);

comment on table public.cuentas_bancarias is
  'Cuentas a las que se transfiere. Nacen por confirmar; solo pagos.cuentas las confirma, una por una (0137). Una confirmada no se corrige: se reemplaza.';

-- La misma cuenta, para el mismo titular y proveedor, una sola vez.
create unique index if not exists cuentas_bancarias_unica
  on public.cuentas_bancarias (empresa_id, titular_rut, banco, numero, coalesce(proveedor_id, ''));
create index if not exists cuentas_bancarias_numero_idx on public.cuentas_bancarias (empresa_id, banco, numero);
create index if not exists cuentas_bancarias_proveedor_idx on public.cuentas_bancarias (empresa_id, proveedor_id);

/* Lo que no se puede hacer por fuera de las funciones de abajo:
     · cambiar el estado (confirmar, rechazar, reemplazar);
     · corregir los datos bancarios de una cuenta que ya no está por confirmar.
   El nombre del titular sí se corrige (quedó mal escrito), y queda en la
   bitácora. La marca `cuentas.rpc` la ponen solo las funciones. */
create or replace function public.cuentas_bancarias_guardia()
returns trigger language plpgsql set search_path = public as $$
declare
  v_rpc boolean := coalesce(current_setting('nomina.rpc', true), '') = 'si';
begin
  new.titular_rut := upper(regexp_replace(new.titular_rut, '[^0-9kK-]', '', 'g'));
  new.titular_nombre := btrim(regexp_replace(new.titular_nombre, '\s+', ' ', 'g'));
  new.numero := regexp_replace(new.numero, '[\s.-]', '', 'g');

  if tg_op = 'INSERT' then
    if not v_rpc then
      new.estado := 'por_confirmar';
      new.confirmada_por := null;
      new.confirmada_en := null;
    end if;
    return new;
  end if;

  if not v_rpc and (new.estado is distinct from old.estado
                    or new.confirmada_por is distinct from old.confirmada_por
                    or new.confirmada_en is distinct from old.confirmada_en) then
    raise exception 'El estado de una cuenta bancaria solo cambia al confirmarla o rechazarla.';
  end if;

  if old.estado <> 'por_confirmar'
     and (new.titular_rut, new.banco, new.tipo_cuenta, new.numero, new.proveedor_id)
         is distinct from (old.titular_rut, old.banco, old.tipo_cuenta, old.numero, old.proveedor_id) then
    raise exception 'Una cuenta ya revisada no se corrige: agrega la cuenta nueva y confírmala; la anterior queda en el historial.';
  end if;
  return new;
end;
$$;

drop trigger if exists cuentas_bancarias_guardia on public.cuentas_bancarias;
create trigger cuentas_bancarias_guardia before insert or update on public.cuentas_bancarias
  for each row execute function public.cuentas_bancarias_guardia();
drop trigger if exists cuentas_bancarias_actualizado on public.cuentas_bancarias;
create trigger cuentas_bancarias_actualizado before update on public.cuentas_bancarias
  for each row execute function public.tocar_actualizado_en();
drop trigger if exists cuentas_bancarias_autoria on public.cuentas_bancarias;
create trigger cuentas_bancarias_autoria before insert or update on public.cuentas_bancarias
  for each row execute function public.marcar_autoria();
drop trigger if exists cuentas_bancarias_auditoria on public.cuentas_bancarias;
create trigger cuentas_bancarias_auditoria after insert or update or delete on public.cuentas_bancarias
  for each row execute function public.registrar_auditoria();

alter table public.cuentas_bancarias enable row level security;
-- La ve quien ve Pagos; la agrega o corrige (mientras está por confirmar)
-- quien programa pagos; confirmarla es otra cosa (pagos.cuentas, en la función).
drop policy if exists "cuentas bancarias: lee" on public.cuentas_bancarias;
create policy "cuentas bancarias: lee" on public.cuentas_bancarias for select to authenticated
  using (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('pagos.ver')));
drop policy if exists "cuentas bancarias: crea" on public.cuentas_bancarias;
create policy "cuentas bancarias: crea" on public.cuentas_bancarias for insert to authenticated
  with check (empresa_id = (select public.empresa_actual())
              and ((select public.tiene_permiso('pagos.programar')) or (select public.tiene_permiso('pagos.cuentas'))));
drop policy if exists "cuentas bancarias: modifica" on public.cuentas_bancarias;
create policy "cuentas bancarias: modifica" on public.cuentas_bancarias for update to authenticated
  using (empresa_id = (select public.empresa_actual())
         and ((select public.tiene_permiso('pagos.programar')) or (select public.tiene_permiso('pagos.cuentas'))))
  with check (empresa_id = (select public.empresa_actual())
              and ((select public.tiene_permiso('pagos.programar')) or (select public.tiene_permiso('pagos.cuentas'))));
-- Solo se borra la que nunca se revisó ni se usó (la FK de las líneas lo impide).
drop policy if exists "cuentas bancarias: elimina" on public.cuentas_bancarias;
create policy "cuentas bancarias: elimina" on public.cuentas_bancarias for delete to authenticated
  using (empresa_id = (select public.empresa_actual()) and estado = 'por_confirmar'
         and ((select public.tiene_permiso('pagos.programar')) or (select public.tiene_permiso('pagos.cuentas'))));
grant select, insert, update, delete on public.cuentas_bancarias to authenticated;

-- ─── 4. Fondos por rendir (caja chica) ──────────────────────────────────────

create table if not exists public.fondos_por_rendir (
  empresa_id text not null default public.empresa_actual() references public.empresas (id),
  id text not null default ('FR-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))),
  contrato_id text not null,
  anexo_id text,
  persona_rut text not null check (persona_rut ~ '^\d{7,9}-[0-9K]$'),
  persona_nombre text not null check (btrim(persona_nombre) <> ''),
  concepto text not null default 'Caja chica' check (btrim(concepto) <> ''),
  monto bigint not null check (monto > 0),
  -- Con fecha, la plata ya se entregó (la pone la nómina pagada o se anota a mano).
  entregado_en date,
  -- Cerrado: rendido y el saldo devuelto o reembolsado. Lo que pasó va en la nota.
  cerrado_en date,
  nota_cierre text,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  creado_por uuid references auth.users (id) on delete set null,
  actualizado_por uuid references auth.users (id) on delete set null,
  primary key (empresa_id, id),
  constraint fondos_por_rendir_contrato_fkey foreign key (empresa_id, contrato_id)
    references public.contratos (empresa_id, id) on delete restrict,
  constraint fondos_por_rendir_anexo_fkey foreign key (empresa_id, anexo_id)
    references public.anexos (empresa_id, id) on delete set null (anexo_id),
  constraint fondos_por_rendir_cierre check (cerrado_en is null or entregado_en is not null)
);

comment on table public.fondos_por_rendir is
  'Caja chica y otros fondos entregados a una persona para que los rinda. Entregar no es costo; rendir sí (compras.fondo_id) (0137).';

drop trigger if exists fondos_por_rendir_actualizado on public.fondos_por_rendir;
create trigger fondos_por_rendir_actualizado before update on public.fondos_por_rendir
  for each row execute function public.tocar_actualizado_en();
drop trigger if exists fondos_por_rendir_autoria on public.fondos_por_rendir;
create trigger fondos_por_rendir_autoria before insert or update on public.fondos_por_rendir
  for each row execute function public.marcar_autoria();
drop trigger if exists fondos_por_rendir_auditoria on public.fondos_por_rendir;
create trigger fondos_por_rendir_auditoria after insert or update or delete on public.fondos_por_rendir
  for each row execute function public.registrar_auditoria();

alter table public.fondos_por_rendir enable row level security;
drop policy if exists "fondos: lee" on public.fondos_por_rendir;
create policy "fondos: lee" on public.fondos_por_rendir for select to authenticated
  using (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('pagos.ver')));
drop policy if exists "fondos: crea" on public.fondos_por_rendir;
create policy "fondos: crea" on public.fondos_por_rendir for insert to authenticated
  with check (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('pagos.programar')));
drop policy if exists "fondos: modifica" on public.fondos_por_rendir;
create policy "fondos: modifica" on public.fondos_por_rendir for update to authenticated
  using (empresa_id = (select public.empresa_actual())
         and ((select public.tiene_permiso('pagos.programar')) or (select public.tiene_permiso('pagos.marcar'))))
  with check (empresa_id = (select public.empresa_actual())
              and ((select public.tiene_permiso('pagos.programar')) or (select public.tiene_permiso('pagos.marcar'))));
drop policy if exists "fondos: elimina" on public.fondos_por_rendir;
create policy "fondos: elimina" on public.fondos_por_rendir for delete to authenticated
  using (empresa_id = (select public.empresa_actual()) and entregado_en is null
         and (select public.tiene_permiso('pagos.programar')));
grant select, insert, update, delete on public.fondos_por_rendir to authenticated;

-- La rendición es una compra (origen 'reembolso', como en la 0068) que apunta al fondo.
alter table public.compras add column if not exists fondo_id text;
alter table public.compras drop constraint if exists compras_fondo_fkey;
alter table public.compras add constraint compras_fondo_fkey foreign key (empresa_id, fondo_id)
  references public.fondos_por_rendir (empresa_id, id) on delete restrict;
create index if not exists compras_fondo_idx on public.compras (empresa_id, fondo_id) where fondo_id is not null;

comment on column public.compras.fondo_id is
  'Rendición de un fondo por rendir: la compra nace pagada (la plata ya se entregó con el fondo) (0137).';

-- Lo rendido contra un fondo no se le debe a nadie: nace pagado.
create or replace function public.compras_rendicion_de_fondo()
returns trigger language plpgsql set search_path = public as $$
declare
  v_entregado date;
begin
  if new.fondo_id is null then return new; end if;
  select entregado_en into v_entregado
    from public.fondos_por_rendir where empresa_id = new.empresa_id and id = new.fondo_id;
  if v_entregado is null then
    raise exception 'El fondo % todavía no se entrega: no se puede rendir.', new.fondo_id;
  end if;
  new.estado_pago := 'pagada';
  new.fecha_pago := coalesce(new.fecha_pago, v_entregado);
  return new;
end;
$$;

drop trigger if exists compras_rendicion_de_fondo on public.compras;
create trigger compras_rendicion_de_fondo before insert or update of fondo_id, estado_pago on public.compras
  for each row execute function public.compras_rendicion_de_fondo();

create or replace view public.fondos_por_rendir_saldo
with (security_invoker = true) as
select f.*,
       coalesce(r.rendido, 0)::bigint as rendido,
       (f.monto - coalesce(r.rendido, 0))::bigint as saldo,
       coalesce(r.rendiciones, 0)::int as rendiciones,
       case when f.cerrado_en is not null then 'cerrado'
            when f.entregado_en is null then 'por_entregar'
            when coalesce(r.rendido, 0) = 0 then 'entregado'
            when coalesce(r.rendido, 0) < f.monto then 'rendido_en_parte'
            else 'rendido' end as estado
  from public.fondos_por_rendir f
  left join lateral (
    select sum(rc.total) as rendido, count(*) as rendiciones
      from public.compras rc
     where rc.empresa_id = f.empresa_id and rc.fondo_id = f.id and rc.estado_pago <> 'anulada'
  ) r on true;

comment on view public.fondos_por_rendir_saldo is
  'Cada fondo con lo rendido y el saldo: positivo = falta rendir o devolver; negativo = hay que reembolsarle a la persona.';
grant select on public.fondos_por_rendir_saldo to authenticated;

-- ─── 5. Nóminas ─────────────────────────────────────────────────────────────

create table if not exists public.nominas_pago (
  empresa_id text not null default public.empresa_actual() references public.empresas (id),
  -- NP-0001, NP-0002… por empresa (lo pone el trigger).
  id text not null,
  nombre text not null check (btrim(nombre) <> '' and length(nombre) <= 25),
  fecha_pago date not null,
  estado text not null default 'borrador' check (estado in ('borrador', 'generada', 'pagada', 'anulada')),
  -- Lo que se subió al banco, tal cual (se puede volver a descargar).
  archivo_nombre text,
  archivo_txt text,
  total bigint,
  transferencias int,
  generada_en timestamptz,
  generada_por uuid references auth.users (id) on delete set null,
  -- Fecha en que el banco procesó el pago, y quién lo marcó.
  pagada_en date,
  marcada_pagada_por uuid references auth.users (id) on delete set null,
  referencia text,
  motivo_anulacion text,
  observaciones text,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  creado_por uuid references auth.users (id) on delete set null,
  actualizado_por uuid references auth.users (id) on delete set null,
  primary key (empresa_id, id)
);

comment on table public.nominas_pago is
  'Nóminas de pago a proveedores del Banco de Chile: borrador → generada (TXT) → pagada / anulada (0137).';

create table if not exists public.nominas_pago_lineas (
  empresa_id text not null default public.empresa_actual() references public.empresas (id),
  id uuid not null default gen_random_uuid(),
  nomina_id text not null,
  -- Qué se paga: una factura o compra (y, si tiene plan de pago, la cuota), o un fondo por rendir.
  compra_id text,
  cuota_id uuid,
  fondo_id text,
  -- A qué cuenta va. Varias líneas a la misma cuenta son una transferencia (o varias, por el tope).
  cuenta_id text not null,
  monto bigint not null check (monto > 0),
  -- Para quien revisa: «F 1874 · Traslado personal noviembre».
  detalle text,
  orden smallint not null default 0,
  creado_en timestamptz not null default now(),
  creado_por uuid references auth.users (id) on delete set null,
  actualizado_en timestamptz not null default now(),
  actualizado_por uuid references auth.users (id) on delete set null,
  primary key (empresa_id, id),
  constraint nominas_pago_lineas_nomina_fkey foreign key (empresa_id, nomina_id)
    references public.nominas_pago (empresa_id, id) on delete cascade,
  constraint nominas_pago_lineas_compra_fkey foreign key (empresa_id, compra_id)
    references public.compras (empresa_id, id) on delete restrict,
  constraint nominas_pago_lineas_cuota_fkey foreign key (empresa_id, cuota_id)
    references public.pagos_factura (empresa_id, id) on delete restrict,
  constraint nominas_pago_lineas_fondo_fkey foreign key (empresa_id, fondo_id)
    references public.fondos_por_rendir (empresa_id, id) on delete restrict,
  constraint nominas_pago_lineas_cuenta_fkey foreign key (empresa_id, cuenta_id)
    references public.cuentas_bancarias (empresa_id, id) on delete restrict,
  constraint nominas_pago_lineas_que_paga check (
    (compra_id is not null and fondo_id is null) or (compra_id is null and fondo_id is not null and cuota_id is null))
);

create index if not exists nominas_pago_lineas_nomina_idx on public.nominas_pago_lineas (empresa_id, nomina_id);
create index if not exists nominas_pago_lineas_compra_idx on public.nominas_pago_lineas (empresa_id, compra_id) where compra_id is not null;
create index if not exists nominas_pago_lineas_fondo_idx on public.nominas_pago_lineas (empresa_id, fondo_id) where fondo_id is not null;

-- El correlativo por empresa.
create or replace function public.nominas_pago_correlativo()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.id is null or btrim(new.id) = '' then
    perform pg_advisory_xact_lock(hashtext('nominas_pago:' || new.empresa_id));
    select 'NP-' || lpad((coalesce(max(substring(id from 4)::int), 0) + 1)::text, 4, '0')
      into new.id
      from public.nominas_pago
     where empresa_id = new.empresa_id and id ~ '^NP-\d+$';
  end if;
  return new;
end;
$$;

drop trigger if exists nominas_pago_correlativo on public.nominas_pago;
create trigger nominas_pago_correlativo before insert on public.nominas_pago
  for each row execute function public.nominas_pago_correlativo();

-- El estado y lo generado solo cambian por las funciones de abajo.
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
  if old.estado <> 'borrador' then
    raise exception 'La nómina % ya no está en borrador: reábrela para cambiarla.', old.id;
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

drop trigger if exists nominas_pago_guardia on public.nominas_pago;
create trigger nominas_pago_guardia before insert or update on public.nominas_pago
  for each row execute function public.nominas_pago_guardia();

/* Las líneas: solo en una nómina en borrador, y lo que se paga no puede estar
   a la vez en otra nómina viva (borrador o generada). */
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

drop trigger if exists nominas_pago_lineas_guardia on public.nominas_pago_lineas;
create trigger nominas_pago_lineas_guardia before insert or update or delete on public.nominas_pago_lineas
  for each row execute function public.nominas_pago_lineas_guardia();

do $$
declare t text;
begin
  foreach t in array array['nominas_pago', 'nominas_pago_lineas'] loop
    execute format('drop trigger if exists %1$s_actualizado on public.%1$s', t);
    execute format('create trigger %1$s_actualizado before update on public.%1$s for each row execute function public.tocar_actualizado_en()', t);
    execute format('drop trigger if exists %1$s_autoria on public.%1$s', t);
    execute format('create trigger %1$s_autoria before insert or update on public.%1$s for each row execute function public.marcar_autoria()', t);
    execute format('drop trigger if exists %1$s_auditoria on public.%1$s', t);
    execute format('create trigger %1$s_auditoria after insert or update or delete on public.%1$s for each row execute function public.registrar_auditoria()', t);
  end loop;
end $$;

alter table public.nominas_pago enable row level security;
alter table public.nominas_pago_lineas enable row level security;

drop policy if exists "nominas: lee" on public.nominas_pago;
create policy "nominas: lee" on public.nominas_pago for select to authenticated
  using (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('pagos.ver')));
drop policy if exists "nominas: crea" on public.nominas_pago;
create policy "nominas: crea" on public.nominas_pago for insert to authenticated
  with check (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('pagos.programar')));
drop policy if exists "nominas: modifica" on public.nominas_pago;
create policy "nominas: modifica" on public.nominas_pago for update to authenticated
  using (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('pagos.programar')))
  with check (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('pagos.programar')));
drop policy if exists "nominas: elimina" on public.nominas_pago;
create policy "nominas: elimina" on public.nominas_pago for delete to authenticated
  using (empresa_id = (select public.empresa_actual()) and estado = 'borrador'
         and (select public.tiene_permiso('pagos.programar')));

drop policy if exists "nominas lineas: lee" on public.nominas_pago_lineas;
create policy "nominas lineas: lee" on public.nominas_pago_lineas for select to authenticated
  using (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('pagos.ver')));
drop policy if exists "nominas lineas: crea" on public.nominas_pago_lineas;
create policy "nominas lineas: crea" on public.nominas_pago_lineas for insert to authenticated
  with check (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('pagos.programar')));
drop policy if exists "nominas lineas: modifica" on public.nominas_pago_lineas;
create policy "nominas lineas: modifica" on public.nominas_pago_lineas for update to authenticated
  using (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('pagos.programar')))
  with check (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('pagos.programar')));
drop policy if exists "nominas lineas: elimina" on public.nominas_pago_lineas;
create policy "nominas lineas: elimina" on public.nominas_pago_lineas for delete to authenticated
  using (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('pagos.programar')));

grant select, insert, update, delete on public.nominas_pago, public.nominas_pago_lineas to authenticated;

-- ─── 6. Alertas de cuentas ──────────────────────────────────────────────────

create or replace view public.cuentas_bancarias_alertas
with (security_invoker = true) as
select c.empresa_id, c.id,
       -- La misma cuenta registrada a nombre de otro RUT.
       (select array_agg(distinct o.titular_nombre || ' (' || o.titular_rut || ')')
          from public.cuentas_bancarias o
         where o.empresa_id = c.empresa_id and o.banco = c.banco and o.numero = c.numero
           and o.titular_rut <> c.titular_rut and o.estado <> 'rechazada') as otros_titulares,
       -- La misma cuenta usada para pagarle a otro proveedor.
       (select array_agg(distinct p.razon_social)
          from public.cuentas_bancarias o
          join public.proveedores p on p.empresa_id = o.empresa_id and p.id = o.proveedor_id
         where o.empresa_id = c.empresa_id and o.banco = c.banco and o.numero = c.numero
           and o.proveedor_id is distinct from c.proveedor_id and o.estado <> 'rechazada') as otros_proveedores,
       -- El proveedor ya tenía otra cuenta confirmada: esto es un cambio de cuenta.
       (select o.banco || ' ' || o.numero
          from public.cuentas_bancarias o
         where o.empresa_id = c.empresa_id and c.proveedor_id is not null and o.proveedor_id = c.proveedor_id
           and o.id <> c.id and o.estado in ('confirmada', 'reemplazada')
         order by o.confirmada_en desc nulls last limit 1) as cuenta_anterior,
       -- El RUT del titular no es el del proveedor (se le paga a otra persona).
       (c.proveedor_id is not null and exists (
          select 1 from public.proveedores p
           where p.empresa_id = c.empresa_id and p.id = c.proveedor_id
             and upper(regexp_replace(coalesce(p.rut, ''), '[^0-9kK]', '', 'g'))
                 <> replace(c.titular_rut, '-', ''))) as titular_distinto,
       (select count(distinct l.nomina_id)
          from public.nominas_pago_lineas l
          join public.nominas_pago n on n.empresa_id = l.empresa_id and n.id = l.nomina_id
         where l.empresa_id = c.empresa_id and l.cuenta_id = c.id and n.estado = 'pagada')::int as nominas_pagadas
  from public.cuentas_bancarias c;

comment on view public.cuentas_bancarias_alertas is
  'Lo que hay que mirar antes de confirmar una cuenta: la misma cuenta en otro titular u otro proveedor, cambio de cuenta, titular distinto del proveedor (0137).';
grant select on public.cuentas_bancarias_alertas to authenticated;

-- ─── 7. Las funciones ───────────────────────────────────────────────────────

-- Confirmar: solo pagos.cuentas. Con p_reemplaza, la cuenta confirmada
-- anterior del mismo proveedor (o del mismo titular, si es una persona)
-- queda «reemplazada».
create or replace function public.confirmar_cuenta_bancaria(p_id text, p_reemplaza boolean default true)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_emp text := public.empresa_actual();
  c public.cuentas_bancarias;
begin
  if not public.tiene_permiso('pagos.cuentas') then
    raise exception 'Tu acceso no permite confirmar cuentas bancarias.';
  end if;
  select * into c from public.cuentas_bancarias where empresa_id = v_emp and id = p_id for update;
  if not found then raise exception 'No existe la cuenta %.', p_id; end if;
  if c.estado <> 'por_confirmar' then raise exception 'La cuenta % ya fue revisada (%).', p_id, c.estado; end if;

  perform set_config('nomina.rpc', 'si', true);
  if p_reemplaza then
    update public.cuentas_bancarias o
       set estado = 'reemplazada', motivo = coalesce(o.motivo, 'Reemplazada por ' || c.id)
     where o.empresa_id = v_emp and o.id <> c.id and o.estado = 'confirmada'
       and (case when c.proveedor_id is not null then o.proveedor_id = c.proveedor_id
                 else o.proveedor_id is null and o.titular_rut = c.titular_rut end);
  end if;
  update public.cuentas_bancarias
     set estado = 'confirmada', confirmada_por = auth.uid(), confirmada_en = now()
   where empresa_id = v_emp and id = p_id;
  perform set_config('nomina.rpc', '', true);
end;
$$;

create or replace function public.rechazar_cuenta_bancaria(p_id text, p_motivo text)
returns void language plpgsql security definer set search_path = public as $$
declare v_emp text := public.empresa_actual();
begin
  if not public.tiene_permiso('pagos.cuentas') then
    raise exception 'Tu acceso no permite revisar cuentas bancarias.';
  end if;
  if btrim(coalesce(p_motivo, '')) = '' then raise exception 'Escribe por qué se rechaza.'; end if;
  perform set_config('nomina.rpc', 'si', true);
  update public.cuentas_bancarias
     set estado = 'rechazada', motivo = p_motivo, confirmada_por = auth.uid(), confirmada_en = now()
   where empresa_id = v_emp and id = p_id and estado = 'por_confirmar';
  if not found then raise exception 'La cuenta % no está por confirmar.', p_id; end if;
  perform set_config('nomina.rpc', '', true);
end;
$$;

-- La llama el servidor después de escribir el TXT (con el token de la persona).
create or replace function public.marcar_nomina_generada(
  p_id text, p_archivo_nombre text, p_archivo_txt text, p_total bigint, p_transferencias int)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_emp text := public.empresa_actual();
  v_estado text;
  v_suma bigint;
  v_sin_confirmar text;
begin
  if not public.tiene_permiso('pagos.programar') then
    raise exception 'Tu acceso no permite generar nóminas.';
  end if;
  select estado into v_estado from public.nominas_pago where empresa_id = v_emp and id = p_id for update;
  if v_estado is null then raise exception 'No existe la nómina %.', p_id; end if;
  if v_estado <> 'borrador' then raise exception 'La nómina % ya no está en borrador.', p_id; end if;

  select coalesce(sum(monto), 0) into v_suma from public.nominas_pago_lineas where empresa_id = v_emp and nomina_id = p_id;
  if v_suma = 0 then raise exception 'La nómina no tiene pagos.'; end if;
  if v_suma <> p_total then raise exception 'El archivo suma % y la nómina %: vuelve a generarla.', p_total, v_suma; end if;

  select string_agg(distinct c.titular_nombre, ', ') into v_sin_confirmar
    from public.nominas_pago_lineas l
    join public.cuentas_bancarias c on c.empresa_id = l.empresa_id and c.id = l.cuenta_id
   where l.empresa_id = v_emp and l.nomina_id = p_id and c.estado <> 'confirmada';
  if v_sin_confirmar is not null then
    raise exception 'Hay cuentas sin confirmar: %.', v_sin_confirmar;
  end if;

  perform set_config('nomina.rpc', 'si', true);
  update public.nominas_pago
     set estado = 'generada', archivo_nombre = p_archivo_nombre, archivo_txt = p_archivo_txt,
         total = p_total, transferencias = p_transferencias, generada_en = now(), generada_por = auth.uid()
   where empresa_id = v_emp and id = p_id;
  perform set_config('nomina.rpc', '', true);
end;
$$;

-- Si el banco la rechazó: vuelve a borrador para corregirla y generarla otra vez.
create or replace function public.reabrir_nomina(p_id text)
returns void language plpgsql security definer set search_path = public as $$
declare v_emp text := public.empresa_actual();
begin
  if not public.tiene_permiso('pagos.programar') then raise exception 'Tu acceso no permite cambiar nóminas.'; end if;
  perform set_config('nomina.rpc', 'si', true);
  update public.nominas_pago
     set estado = 'borrador', archivo_nombre = null, archivo_txt = null, generada_en = null, generada_por = null,
         observaciones = concat_ws(E'\n', observaciones, 'Reabierta el ' || to_char(now() at time zone 'America/Santiago', 'DD-MM-YYYY HH24:MI'))
   where empresa_id = v_emp and id = p_id and estado = 'generada';
  if not found then raise exception 'Solo se reabre una nómina generada y no pagada.'; end if;
  perform set_config('nomina.rpc', '', true);
end;
$$;

create or replace function public.anular_nomina(p_id text, p_motivo text)
returns void language plpgsql security definer set search_path = public as $$
declare v_emp text := public.empresa_actual();
begin
  if not public.tiene_permiso('pagos.programar') then raise exception 'Tu acceso no permite cambiar nóminas.'; end if;
  if btrim(coalesce(p_motivo, '')) = '' then raise exception 'Escribe por qué se anula.'; end if;
  perform set_config('nomina.rpc', 'si', true);
  update public.nominas_pago set estado = 'anulada', motivo_anulacion = p_motivo
   where empresa_id = v_emp and id = p_id and estado in ('borrador', 'generada');
  if not found then raise exception 'Una nómina pagada no se anula.'; end if;
  perform set_config('nomina.rpc', '', true);
end;
$$;

/* El banco procesó todo: cada línea queda pagada con esa fecha.
     · factura con cuota elegida → la cuota se da por pagada;
     · factura sin plan → se anota una cuota pagada por el monto (si cubre el
       saldo, la factura queda pagada; si no, queda el saldo, como un abono);
     · fondo por rendir → queda entregado.
   Pide pagos.marcar, el mismo permiso de «Pagar» una factura. */
create or replace function public.marcar_nomina_pagada(p_id text, p_fecha date, p_referencia text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_emp text := public.empresa_actual();
  v_estado text;
  v_fecha_pago date;
  v_ref text;
  l record;
begin
  if not public.tiene_permiso('pagos.marcar') then raise exception 'Tu acceso no permite registrar pagos.'; end if;
  select estado, fecha_pago into v_estado, v_fecha_pago
    from public.nominas_pago where empresa_id = v_emp and id = p_id for update;
  if v_estado is null then raise exception 'No existe la nómina %.', p_id; end if;
  if v_estado <> 'generada' then raise exception 'Solo se marca pagada una nómina generada (esta está %).', v_estado; end if;
  if p_fecha is null or p_fecha > current_date then raise exception 'La fecha de pago no puede ser futura.'; end if;

  v_ref := concat_ws(' · ', 'Nómina ' || p_id, nullif(btrim(coalesce(p_referencia, '')), ''));
  perform set_config('nomina.rpc', 'si', true);

  for l in select * from public.nominas_pago_lineas where empresa_id = v_emp and nomina_id = p_id order by orden loop
    if l.cuota_id is not null then
      update public.pagos_factura
         set fecha_pago = p_fecha, referencia = coalesce(nullif(referencia, ''), v_ref)
       where empresa_id = v_emp and id = l.cuota_id and fecha_pago is null;
      if not found then raise exception 'Una cuota de la nómina ya estaba pagada (compra %).', l.compra_id; end if;
    elsif l.compra_id is not null then
      insert into public.pagos_factura (empresa_id, compra_id, numero, monto, fecha_programada, fecha_pago, referencia)
      select v_emp, l.compra_id, coalesce(max(numero), 0) + 1, l.monto, v_fecha_pago, p_fecha, v_ref
        from public.pagos_factura where empresa_id = v_emp and compra_id = l.compra_id;
    else
      update public.fondos_por_rendir set entregado_en = p_fecha
       where empresa_id = v_emp and id = l.fondo_id and entregado_en is null;
    end if;
  end loop;

  update public.nominas_pago
     set estado = 'pagada', pagada_en = p_fecha, marcada_pagada_por = auth.uid(),
         referencia = nullif(btrim(coalesce(p_referencia, '')), '')
   where empresa_id = v_emp and id = p_id;
  perform set_config('nomina.rpc', '', true);
end;
$$;

revoke all on function public.confirmar_cuenta_bancaria(text, boolean) from public, anon;
revoke all on function public.rechazar_cuenta_bancaria(text, text) from public, anon;
revoke all on function public.marcar_nomina_generada(text, text, text, bigint, int) from public, anon;
revoke all on function public.reabrir_nomina(text) from public, anon;
revoke all on function public.anular_nomina(text, text) from public, anon;
revoke all on function public.marcar_nomina_pagada(text, date, text) from public, anon;
grant execute on function public.confirmar_cuenta_bancaria(text, boolean) to authenticated;
grant execute on function public.rechazar_cuenta_bancaria(text, text) to authenticated;
grant execute on function public.marcar_nomina_generada(text, text, text, bigint, int) to authenticated;
grant execute on function public.reabrir_nomina(text) to authenticated;
grant execute on function public.anular_nomina(text, text) to authenticated;
grant execute on function public.marcar_nomina_pagada(text, date, text) to authenticated;

commit;
