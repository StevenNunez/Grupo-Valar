-- ============================================================================
-- 0149 · Actas de entrega y devolución de equipos arrendados
--
-- CÓMO SE APLICA: Supabase → SQL Editor del proyecto GRUPO VALAR → pegar entero
-- → Run. Idempotente. Va DESPUÉS de la 0148.
--
-- Reunión con Ignacio (08-12-2026): al recibir y al devolver un equipo arrendado
-- (maquinaria, contenedores, vehículos) hay que dejar respaldo de en qué estado
-- llegó y en qué estado se devolvió: fotos, estado físico, si funciona, y la
-- FIRMA de quien recibe, hecha en el teléfono. Así nadie le cobra a Valar un
-- daño que ya traía el equipo.
--
-- Va en Arriendos (no en Activos): lo arrendado no es de Valar.
--
--   · `arriendo_actas`: una por entrega o devolución, con su lista de chequeo,
--     estado, observaciones, quién entrega y quién recibe, fotos y firma.
--   · Bucket privado `arriendos-actas`: fotos y firma, en carpetas
--     `<empresa>/<arriendo>/<acta>/…`. Lo ve quien ve las órdenes; lo sube
--     Abastecimiento (las mismas reglas que la ficha del arriendo, 0135).
-- ============================================================================

begin;

create table if not exists public.arriendo_actas (
  empresa_id text not null default public.empresa_actual() references public.empresas (id),
  id uuid not null default gen_random_uuid(),
  arriendo_id text not null,
  tipo text not null check (tipo in ('entrega', 'devolucion')),
  fecha date not null default current_date,
  lugar text check (lugar is null or length(lugar) <= 120),
  -- [{ "clave": "fotos", "titulo": "Fotografías del equipo", "ok": true, "nota": "" }, …]
  checklist jsonb not null default '[]'::jsonb check (jsonb_typeof(checklist) = 'array'),
  estado_fisico text check (estado_fisico is null or estado_fisico in ('bueno', 'regular', 'malo')),
  funcionamiento text check (funcionamiento is null or funcionamiento in ('funciona', 'con_fallas', 'no_funciona')),
  horometro text check (horometro is null or length(horometro) <= 40),
  observaciones text check (observaciones is null or length(observaciones) <= 2000),
  -- En la devolución: lo que cambió respecto de la entrega.
  danos text check (danos is null or length(danos) <= 2000),
  entrega_nombre text check (entrega_nombre is null or length(entrega_nombre) <= 80),
  recibe_nombre text not null check (btrim(recibe_nombre) <> '' and length(recibe_nombre) <= 80),
  recibe_rut text check (recibe_rut is null or recibe_rut ~ '^\d{7,9}-[0-9K]$'),
  -- Rutas dentro del bucket `arriendos-actas`.
  fotos text[] not null default '{}',
  firma_ruta text,
  firmado_en timestamptz,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  creado_por uuid references auth.users (id) on delete set null,
  actualizado_por uuid references auth.users (id) on delete set null,
  primary key (empresa_id, id),
  constraint arriendo_actas_arriendo_fkey foreign key (empresa_id, arriendo_id)
    references public.arriendos (empresa_id, id) on delete cascade,
  constraint arriendo_actas_firma check ((firma_ruta is null) = (firmado_en is null))
);

comment on table public.arriendo_actas is
  'Actas de entrega y devolución de un equipo arrendado (0149): lista de chequeo, estado, fotos y firma desde el teléfono.';

create index if not exists arriendo_actas_arriendo_idx on public.arriendo_actas (empresa_id, arriendo_id, tipo, fecha desc);

drop trigger if exists arriendo_actas_actualizado on public.arriendo_actas;
create trigger arriendo_actas_actualizado before update on public.arriendo_actas
  for each row execute function public.tocar_actualizado_en();
drop trigger if exists arriendo_actas_autoria on public.arriendo_actas;
create trigger arriendo_actas_autoria before insert or update on public.arriendo_actas
  for each row execute function public.marcar_autoria();
drop trigger if exists arriendo_actas_auditoria on public.arriendo_actas;
create trigger arriendo_actas_auditoria after insert or update or delete on public.arriendo_actas
  for each row execute function public.registrar_auditoria();

alter table public.arriendo_actas enable row level security;
drop policy if exists "actas: lee" on public.arriendo_actas;
create policy "actas: lee" on public.arriendo_actas for select to authenticated
  using (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('ordenes.ver')));
drop policy if exists "actas: crea" on public.arriendo_actas;
create policy "actas: crea" on public.arriendo_actas for insert to authenticated
  with check (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('ordenes.emitir')));
-- Una vez firmada, el acta no se corrige: es el respaldo.
drop policy if exists "actas: modifica" on public.arriendo_actas;
create policy "actas: modifica" on public.arriendo_actas for update to authenticated
  using (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('ordenes.emitir')) and firmado_en is null)
  with check (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('ordenes.emitir')));
drop policy if exists "actas: elimina" on public.arriendo_actas;
create policy "actas: elimina" on public.arriendo_actas for delete to authenticated
  using (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('ordenes.emitir')) and firmado_en is null);
grant select, insert, update, delete on public.arriendo_actas to authenticated;

-- ─── El bucket privado ──────────────────────────────────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('arriendos-actas', 'arriendos-actas', false, 8388608,   -- 8 MB por archivo
        array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'])
on conflict (id) do update
  set public = excluded.public, file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- La primera carpeta es la empresa: nadie lee ni sube en la carpeta de otra.
drop policy if exists "actas: lee archivos" on storage.objects;
create policy "actas: lee archivos" on storage.objects for select to authenticated
  using (bucket_id = 'arriendos-actas'
         and (storage.foldername(name))[1] = (select public.empresa_actual())
         and (select public.tiene_permiso('ordenes.ver')));
drop policy if exists "actas: sube archivos" on storage.objects;
create policy "actas: sube archivos" on storage.objects for insert to authenticated
  with check (bucket_id = 'arriendos-actas'
              and (storage.foldername(name))[1] = (select public.empresa_actual())
              and (select public.tiene_permiso('ordenes.emitir')));
drop policy if exists "actas: borra archivos" on storage.objects;
create policy "actas: borra archivos" on storage.objects for delete to authenticated
  using (bucket_id = 'arriendos-actas'
         and (storage.foldername(name))[1] = (select public.empresa_actual())
         and (select public.tiene_permiso('ordenes.emitir')));

commit;

notify pgrst, 'reload schema';
