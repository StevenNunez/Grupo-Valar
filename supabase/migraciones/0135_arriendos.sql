-- ════════════════════════════════════════════════════════════════════════════
-- 0135 — Arriendos: qué tiene arrendado la empresa
-- ════════════════════════════════════════════════════════════════════════════
--
-- CÓMO SE APLICA: Supabase → SQL Editor → pegar entero → Run. Idempotente.
-- Va después de la 0134.
--
-- Pedido del 01-12-2026: «necesito saber qué tengo arrendado» (vehículos,
-- maquinaria, equipos, contenedores). Hasta ahora un arriendo vivía repartido
-- en OC mensuales, servicios con detalle por equipo y activos de Pagnol, y
-- ninguno decía qué equipo es, dónde está, cuánto cuesta ni hasta cuándo.
--
--   · `arriendos`: una ficha por equipo (o grupo de equipos iguales):
--     tipo, patente o serie, proveedor, contrato o anexo (Carpas aparte),
--     tarifa por mes, día u hora (en pesos o UF), inicio, término previsto y
--     devolución. El estado (vigente, vence pronto, vencido sin devolver,
--     devuelto) se calcula en la pantalla.
--   · La ficha NO suma costo: el costo sigue saliendo de la OC, el servicio o
--     la factura. Nada del Dashboard ni de la proyección cambia.
--   · Se ve con «Ver órdenes de compra» y la edita solo Abastecimiento
--     («Emitir órdenes de compra»), como pidió el usuario.
--   · Arriendos de la oficina siguen en Pagos mensuales (0134): no caducan.
--
-- `ve_registro` y la lista de tablas con adjuntos se reescriben desde su
-- última definición (0079) agregando 'arriendos' (historial y respaldos).

begin;

-- ─── 1. La tabla ────────────────────────────────────────────────────────────

create table if not exists public.arriendos (
  empresa_id text not null default public.empresa_actual() references public.empresas (id),
  id text not null default ('AR-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))),
  tipo text not null default 'equipo'
    check (tipo in ('vehiculo', 'maquinaria', 'equipo', 'contenedor', 'otro')),
  descripcion text not null check (btrim(descripcion) <> ''),
  -- Patente, n.º de serie o código del proveedor.
  identificador text,
  -- Equipos iguales en la misma ficha (3 contenedores, 2 baños).
  cantidad numeric(10, 2) not null default 1 check (cantidad > 0),
  proveedor_id text,
  proveedor text not null check (btrim(proveedor) <> ''),
  -- N.º de contrato o de cotización del proveedor.
  referencia text,
  contrato_id text not null,
  anexo_id text,
  faena text,
  -- Cómo cobra: depende del contrato con el proveedor.
  modalidad text not null default 'mes' check (modalidad in ('mes', 'dia', 'hora')),
  moneda text not null default 'CLP' check (moneda in ('CLP', 'UF')),
  -- Neto, por equipo y por unidad de cobro (mes, día u hora).
  tarifa numeric(14, 2) not null check (tarifa > 0),
  -- Días u horas que se cobran al mes, para estimar el costo mensual. Nulo = sin estimar.
  unidades_mes numeric(8, 2) check (unidades_mes is null or unidades_mes > 0),
  con_operador boolean not null default false,
  con_combustible boolean not null default false,
  inicio date not null default current_date,
  -- Término previsto. Nulo = sin fecha.
  termino date check (termino is null or termino >= inicio),
  -- Cuándo se devolvió de verdad. Nulo = sigue arrendado.
  devuelto_el date check (devuelto_el is null or devuelto_el >= inicio),
  -- La OC que lo respalda (la última, si es mensual).
  orden_id text,
  observaciones text,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  creado_por uuid references auth.users (id) on delete set null,
  actualizado_por uuid references auth.users (id) on delete set null,
  primary key (empresa_id, id),
  constraint arriendos_contrato_fkey foreign key (empresa_id, contrato_id)
    references public.contratos (empresa_id, id) on delete restrict,
  constraint arriendos_anexo_fkey foreign key (empresa_id, anexo_id)
    references public.anexos (empresa_id, id) on delete set null (anexo_id),
  constraint arriendos_proveedor_fkey foreign key (empresa_id, proveedor_id)
    references public.proveedores (empresa_id, id) on delete set null (proveedor_id),
  constraint arriendos_orden_fkey foreign key (empresa_id, orden_id)
    references public.ordenes_compra_proveedor (empresa_id, id) on delete set null (orden_id)
);

comment on table public.arriendos is
  'Lo que la empresa tiene arrendado (vehículos, maquinaria, equipos, contenedores). Es un registro de control: el costo sigue saliendo de la OC, el servicio o la factura (0135).';

create index if not exists arriendos_contrato_idx on public.arriendos (empresa_id, contrato_id);

drop trigger if exists arriendos_actualizado on public.arriendos;
create trigger arriendos_actualizado before update on public.arriendos
  for each row execute function public.tocar_actualizado_en();
drop trigger if exists arriendos_autoria on public.arriendos;
create trigger arriendos_autoria before insert or update on public.arriendos
  for each row execute function public.marcar_autoria();
drop trigger if exists arriendos_auditoria on public.arriendos;
create trigger arriendos_auditoria after insert or update or delete on public.arriendos
  for each row execute function public.registrar_auditoria();

alter table public.arriendos enable row level security;

-- Lo ve quien ve las órdenes; lo cambia Abastecimiento. Preguntado una vez por consulta (0125).
drop policy if exists "arriendos: lee" on public.arriendos;
create policy "arriendos: lee" on public.arriendos for select to authenticated
  using (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('ordenes.ver')));
drop policy if exists "arriendos: crea" on public.arriendos;
create policy "arriendos: crea" on public.arriendos for insert to authenticated
  with check (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('ordenes.emitir')));
drop policy if exists "arriendos: modifica" on public.arriendos;
create policy "arriendos: modifica" on public.arriendos for update to authenticated
  using (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('ordenes.emitir')))
  with check (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('ordenes.emitir')));
drop policy if exists "arriendos: elimina" on public.arriendos;
create policy "arriendos: elimina" on public.arriendos for delete to authenticated
  using (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('ordenes.emitir')));

grant select, insert, update, delete on public.arriendos to authenticated;

-- ─── 2. Historial y respaldos (contrato, acta de entrega) ───────────────────
-- Desde la 0079, más 'arriendos'.

create or replace function public.ve_registro(tabla text, registro text)
returns boolean
language plpgsql
stable
set search_path = public
as $$
declare
  visto boolean;
begin
  if not (tabla = any (public.tablas_auditadas() || array[
    'egresos_oficina_central', 'ordenes_compra_proveedor', 'items_compra',
    'nominas_oficina_central',
    'recepciones', 'recepcion_items', 'factura_items', 'notas_credito', 'nota_credito_items',
    'finiquitos', 'garantias', 'arriendos'
  ])) then
    return false;
  end if;
  execute format('select exists (select 1 from public.%I where id::text = $1)', tabla)
     into visto
    using registro;
  return visto;
end;
$$;

alter table public.adjuntos drop constraint if exists adjuntos_tabla_valida;
alter table public.adjuntos add constraint adjuntos_tabla_valida check (
  tabla in (
    'contratos', 'estados_pago', 'facturas', 'ordenes_compra', 'compras',
    'servicios', 'costos_personal', 'ordenes_compra_proveedor', 'items_compra',
    'proveedores', 'solped', 'cotizaciones', 'anexos', 'articulos',
    'nominas_oficina_central', 'recepciones', 'notas_credito', 'finiquitos', 'garantias',
    'arriendos'
  )
);

-- ─── 3. Demo: un caso de cada estado ────────────────────────────────────────

insert into public.arriendos (empresa_id, id, tipo, descripcion, identificador, cantidad, proveedor_id, proveedor, referencia,
  contrato_id, faena, modalidad, moneda, tarifa, unidades_mes, con_operador, con_combustible, inicio, termino, devuelto_el, observaciones)
select v.* from (values
  ('demo', 'AR-0001', 'vehiculo', 'Camioneta Toyota Hilux 4x4 doble cabina', 'SXTR-21', 1::numeric, 'PRV-0003', 'Comercial Altiplano Equipos Ltda.', 'Contrato 2026-118',
   'C-MISC', 'Planta concentradora', 'mes', 'CLP', 1350000::numeric, null::numeric, false, false, date '2026-09-01', date '2027-02-28', null::date, 'Incluye mantención y seguro.'),
  ('demo', 'AR-0002', 'maquinaria', 'Minicargador Bobcat S450', null, 1, 'PRV-0003', 'Comercial Altiplano Equipos Ltda.', null,
   'C-MISC', 'Limpieza de canaletas', 'dia', 'CLP', 95000, 22, false, false, date '2026-11-03', date '2026-12-10', null, null),
  ('demo', 'AR-0003', 'contenedor', 'Contenedor oficina 20 pies', null, 2, null, 'Módulos del Norte SpA', null,
   'C-TORRES', 'Instalación de faena', 'mes', 'UF', 5.3, null, false, false, date '2026-07-01', date '2026-11-30', null, 'Se pidió el retiro; el proveedor no ha pasado.'),
  ('demo', 'AR-0004', 'equipo', 'Generador 20 kVA', 'GEN-2041', 1, null, 'Energía Móvil Ltda.', null,
   'C-TORRES', null, 'dia', 'CLP', 28000, 30, false, true, date '2026-08-01', date '2026-10-31', date '2026-10-31', null)
) as v(empresa_id, id, tipo, descripcion, identificador, cantidad, proveedor_id, proveedor, referencia,
  contrato_id, faena, modalidad, moneda, tarifa, unidades_mes, con_operador, con_combustible, inicio, termino, devuelto_el, observaciones)
where exists (select 1 from public.contratos c where c.empresa_id = 'demo' and c.id = 'C-MISC')
  and exists (select 1 from public.contratos c where c.empresa_id = 'demo' and c.id = 'C-TORRES')
  and exists (select 1 from public.proveedores p where p.empresa_id = 'demo' and p.id = 'PRV-0003')
on conflict (empresa_id, id) do nothing;

-- ─── 4. Valar: lo que sale de las OC de septiembre a diciembre ─────────────
-- Armado el 01-12-2026 desde las líneas de OC que dicen arriendo, alquiler,
-- camioneta, furgón, rodillo, generador, contenedor, módulo o baño. Salar de
-- Atacama (cerrado) queda fuera. Tarifas netas. Lo que no estaba claro en la
-- OC queda dicho en las observaciones para confirmarlo en la pantalla.

insert into public.arriendos (empresa_id, id, tipo, descripcion, identificador, cantidad, proveedor_id, proveedor, referencia,
  contrato_id, anexo_id, modalidad, moneda, tarifa, unidades_mes, con_operador, con_combustible, inicio, orden_id, observaciones)
select v.* from (values
  -- Carpas (anexo de Misceláneos)
  ('valar', 'AR-0001', 'vehiculo', 'Camioneta Toyota 4x4 estándar minero 2026', 'VZHY-83', 1::numeric, 'PRV-0009', 'TRANSPORTE VG SPA', null,
   '9500013862', 'AD-9500013862-02', 'mes', 'CLP', 1400000::numeric, null::numeric, false, false, date '2026-09-16', 'OCP-9500013862-001211',
   'OC mensual: septiembre (OC22-001139), octubre (OC22-001164) y noviembre (OC22-001211).'),
  ('valar', 'AR-0002', 'maquinaria', 'Rodillo compactador 13 t', null, 1, 'PRV-0013', 'SK RENTAL S.A.', 'Contrato SK 103379',
   '9500013862', 'AD-9500013862-02', 'mes', 'CLP', 2078860, null, false, false, date '2026-09-25', 'OCP-9500013862-001231',
   'SK cobra 0,72 UF/hora + IVA; la tarifa es el estado de pago de noviembre.'),
  ('valar', 'AR-0003', 'maquinaria', 'Rodillo compactador 10 t', null, 1, 'PRV-0013', 'SK RENTAL S.A.', 'Contrato SK 103379',
   '9500013862', 'AD-9500013862-02', 'mes', 'CLP', 3266780, null, false, false, date '2026-11-02', 'OCP-9500013862-001231',
   'Aparece en la OC de noviembre; la tarifa es ese estado de pago. Confirmar desde cuándo está.'),
  ('valar', 'AR-0004', 'maquinaria', 'Retroexcavadora 4x4', null, 1, 'PRV-0013', 'SK RENTAL S.A.', 'Contrato SK 103401',
   '9500013862', 'AD-9500013862-02', 'mes', 'CLP', 4162776, null, false, false, date '2026-09-30', 'OCP-9500013862-001231',
   'SK cobra 0,58 UF/hora + IVA; la tarifa es el estado de pago de noviembre.'),
  ('valar', 'AR-0005', 'maquinaria', 'Rodillo doble tambor', null, 1, 'PRV-0010', 'YLITALO RENTAL LTDA', 'Contrato Ylitalo 138793',
   '9500013862', 'AD-9500013862-02', 'dia', 'CLP', 66000, 22, false, false, date '2026-11-12', 'OCP-9500013862-001210',
   'La OC de noviembre cobra 22 días.'),
  -- Misceláneos
  ('valar', 'AR-0006', 'vehiculo', 'Camioneta Hyundai Porter', 'RHSY-49', 1, 'PRV-0017', 'KEVRIC RENT A CAR', null,
   '9500013862', null, 'mes', 'CLP', 2000000, null, false, false, date '2026-10-08', 'OCP-9500013862-001180',
   'OC de octubre (OC22-001160) y noviembre (OC22-001180).'),
  ('valar', 'AR-0007', 'equipo', 'Generador N.º 09', 'Serie 5428402000', 1, 'PRV-0006', 'CMRENTA SPA', null,
   '9500013862', null, 'dia', 'CLP', 25000, 26, false, false, date '2026-10-09', 'OCP-9500013862-001162',
   'Solo hay OC de octubre (26 días): confirmar si sigue arrendado.'),
  -- Flux Copec
  ('valar', 'AR-0008', 'contenedor', 'Contenedor oficina simple 20 pies', null, 3, 'PRV-0012', 'ATCO Sabinco', null,
   'FC 001', null, 'mes', 'CLP', 206371, null, false, false, date '2026-11-09', 'OCP-FC 001-001178', null),
  ('valar', 'AR-0009', 'equipo', 'Generador 10 kVA', null, 1, 'PRV-0006', 'CMRENTA SPA', null,
   'FC 001', null, 'dia', 'CLP', 25000, null, false, false, date '2026-11-09', 'OCP-FC 001-001179',
   'La OC trae un solo día: indicar cuántos días se cobran al mes.'),
  ('valar', 'AR-0010', 'otro', 'Baño químico', null, 2, 'PRV-0063', 'BIONOR SPA', null,
   'FC 001', null, 'mes', 'CLP', 290000, null, false, false, date '2026-11-09', 'OCP-FC 001-001177', null),
  ('valar', 'AR-0011', 'vehiculo', 'Camioneta Toyota 4x4 estándar minero 2026', null, 1, 'PRV-0009', 'TRANSPORTE VG SPA', null,
   'FC 001', null, 'mes', 'CLP', 1400000, null, false, false, date '2026-11-09', 'OCP-FC 001-001183', 'Falta la patente.'),
  ('valar', 'AR-0012', 'vehiculo', 'Furgón Ford Transit 2.1, 18 asientos', 'PLFP95', 1, 'PRV-0066', 'Servicios Integrales Ojeda Ltda.', null,
   'FC 001', null, 'mes', 'CLP', 2000000, null, false, false, date '2026-11-09', 'OCP-FC 001-001185', null),
  ('valar', 'AR-0013', 'vehiculo', 'Minibús Mercedes-Benz 516, 19+1 asientos, 2021', null, 1, 'PRV-0078', 'Servicios de Transporte de Pasajeros', null,
   'FC 001', null, 'mes', 'CLP', 2600000, null, false, false, date '2026-11-30', 'OCP-FC 001-001240', 'Falta la patente.'),
  ('valar', 'AR-0014', 'maquinaria', 'Rodillo compactador HAMM 3412', null, 1, 'PRV-0090', 'LEON TRANSPORTES Y MAQUINARIAS SPA', null,
   'FC 001', null, 'hora', 'CLP', 30000, 24, false, false, date '2026-12-01', 'OCP-FC 001-001242',
   'Sin operador y sin combustible; mínimo 8 horas por día. La OC cubre 24 horas.'),
  -- Finning · Machine Shop
  ('valar', 'AR-0015', 'vehiculo', 'Camioneta Changan Hunter 2024 4x2', null, 1, 'PRV-0072', 'Automotora e importadora Astay Limitada', null,
   'ZN116', null, 'mes', 'CLP', 990000, null, false, false, date '2026-11-18', 'OCP-ZN116-001201', 'Falta la patente.'),
  ('valar', 'AR-0016', 'vehiculo', 'Furgón', null, 1, 'PRV-0074', 'TRANSPORTES CARLOS FELIPE ORTIZ CISTERNAS E.I.R.L.', null,
   'ZN116', null, 'mes', 'CLP', 2500000, null, false, false, date '2026-11-19', 'OCP-ZN116-001205', 'Falta la patente.'),
  ('valar', 'AR-0017', 'contenedor', 'Módulo protegido', null, 5, 'PRV-0075', 'TECNO FAST S.A', null,
   'ZN116', null, 'dia', 'CLP', 16548.42, null, false, false, date '2026-11-20', 'OCP-ZN116-001214',
   'La OC trae 3 + 2 módulos a $16.548,42: confirmar si es tarifa diaria.'),
  ('valar', 'AR-0018', 'equipo', 'Tablero eléctrico (4 tomas monofásicas, 2 trifásicas)', null, 1, 'PRV-0006', 'CMRENTA SPA', null,
   'ZN116', null, 'dia', 'CLP', 12000, null, false, false, date '2026-11-23', 'OCP-ZN116-001218',
   'La OC trae 3 unidades a $12.000: confirmar si son días.'),
  -- Finning · Centro Hidráulico
  ('valar', 'AR-0019', 'vehiculo', 'Furgón', null, 1, 'PRV-0072', 'Automotora e importadora Astay Limitada', null,
   'ZN86', null, 'mes', 'CLP', 2500000, null, false, false, date '2026-11-24', 'OCP-ZN86-001228', 'Falta la patente.'),
  -- Torres
  ('valar', 'AR-0020', 'equipo', 'Torres de iluminación', null, 1, 'PRV-0079', 'SCHWAGER POWERTECH SPA', null,
   '95000011502', null, 'mes', 'CLP', 12739860, null, false, false, date '2026-06-01', null,
   'Dos estados de pago al mes de $6.369.930 neto. Indicar cuántas torres son. El pago sigue en Pagos mensuales (PM-SCHWAGER).')
) as v(empresa_id, id, tipo, descripcion, identificador, cantidad, proveedor_id, proveedor, referencia,
  contrato_id, anexo_id, modalidad, moneda, tarifa, unidades_mes, con_operador, con_combustible, inicio, orden_id, observaciones)
where exists (select 1 from public.empresas e where e.id = 'valar')
  and exists (select 1 from public.ordenes_compra_proveedor o where o.empresa_id = 'valar' and o.id = 'OCP-FC 001-001242')
on conflict (empresa_id, id) do nothing;

commit;

notify pgrst, 'reload schema';

-- Comprobación (como Soporte):
-- select contrato_id, anexo_id, count(*), sum(tarifa * cantidad) filter (where modalidad = 'mes') as mensual
--   from public.arriendos where devuelto_el is null group by 1, 2 order by 1, 2;
