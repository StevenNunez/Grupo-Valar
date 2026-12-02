-- ════════════════════════════════════════════════════════════════════════════
-- 0136 — Arriendos: la vigencia la mandan las OC (y los pagos al contado)
-- ════════════════════════════════════════════════════════════════════════════
--
-- CÓMO SE APLICA: Supabase → SQL Editor → pegar entero → Run. Idempotente.
-- Va después de la 0135.
--
-- Pedido del 01-12-2026, al revisar la 0135:
--   · «los arriendos se ven vigentes o no según las OC»: la ficha tenía UNA OC
--     y la vigencia salía de un término previsto escrito a mano.
--   · «hay arriendos que se pagan al contado y por días» (Gonsamar): una ficha
--     tiene que poder respaldarse con un pago al contado, no solo con una OC.
--   · Nada de sumar arriendos a la proyección: el costo ya está en cada OC.
--
-- CÓMO:
--   · `arriendo_respaldos`: cada OC, pago al contado (compra sin OC) o estado
--     de pago (servicio, como los de Schwager) que paga el arriendo, con el
--     período que cubre (desde–hasta).
--   · La pantalla calcula «cubierto hasta» = el último hasta. Si ya pasó y el
--     equipo no se ha devuelto, queda «Sin OC al día»: falta la OC del período
--     o registrar la devolución.
--   · `arriendos.orden_id` pasa a la lista de respaldos y se borra.
--   · Se agregan las dos retroexcavadoras de Gonsamar (por día, pagadas en las
--     nóminas al contado del 24 y 25-11) y el historial de OC de cada ficha.

begin;

-- ─── 1. Los respaldos ───────────────────────────────────────────────────────

create table if not exists public.arriendo_respaldos (
  empresa_id text not null default public.empresa_actual() references public.empresas (id),
  id uuid not null default gen_random_uuid(),
  arriendo_id text not null,
  -- Uno y solo uno: la OC, el pago al contado (compra sin OC) o el estado de pago.
  orden_id text,
  compra_id text,
  servicio_id text,
  -- El período que paga ese documento.
  desde date not null,
  hasta date not null,
  observaciones text,
  creado_en timestamptz not null default now(),
  creado_por uuid references auth.users (id) on delete set null,
  primary key (empresa_id, id),
  check (num_nonnulls(orden_id, compra_id, servicio_id) = 1),
  check (hasta >= desde),
  constraint arriendo_respaldos_unico unique nulls not distinct (empresa_id, arriendo_id, orden_id, compra_id, servicio_id),
  constraint arriendo_respaldos_arriendo_fkey foreign key (empresa_id, arriendo_id)
    references public.arriendos (empresa_id, id) on delete cascade,
  constraint arriendo_respaldos_orden_fkey foreign key (empresa_id, orden_id)
    references public.ordenes_compra_proveedor (empresa_id, id) on delete cascade,
  constraint arriendo_respaldos_compra_fkey foreign key (empresa_id, compra_id)
    references public.compras (empresa_id, id) on delete cascade,
  constraint arriendo_respaldos_servicio_fkey foreign key (empresa_id, servicio_id)
    references public.servicios (empresa_id, id) on delete cascade
);

comment on table public.arriendo_respaldos is
  'Qué OC, pago al contado o estado de pago paga cada arriendo y qué período cubre. La vigencia del arriendo sale de aquí (0136).';

create index if not exists arriendo_respaldos_arriendo_idx on public.arriendo_respaldos (empresa_id, arriendo_id);

drop trigger if exists arriendo_respaldos_autoria on public.arriendo_respaldos;
drop trigger if exists arriendo_respaldos_auditoria on public.arriendo_respaldos;
create trigger arriendo_respaldos_auditoria after insert or update or delete on public.arriendo_respaldos
  for each row execute function public.registrar_auditoria();

alter table public.arriendo_respaldos enable row level security;

drop policy if exists "arriendo respaldos: lee" on public.arriendo_respaldos;
create policy "arriendo respaldos: lee" on public.arriendo_respaldos for select to authenticated
  using (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('ordenes.ver')));
drop policy if exists "arriendo respaldos: crea" on public.arriendo_respaldos;
create policy "arriendo respaldos: crea" on public.arriendo_respaldos for insert to authenticated
  with check (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('ordenes.emitir')));
drop policy if exists "arriendo respaldos: modifica" on public.arriendo_respaldos;
create policy "arriendo respaldos: modifica" on public.arriendo_respaldos for update to authenticated
  using (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('ordenes.emitir')))
  with check (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('ordenes.emitir')));
drop policy if exists "arriendo respaldos: elimina" on public.arriendo_respaldos;
create policy "arriendo respaldos: elimina" on public.arriendo_respaldos for delete to authenticated
  using (empresa_id = (select public.empresa_actual()) and (select public.tiene_permiso('ordenes.emitir')));

grant select, insert, update, delete on public.arriendo_respaldos to authenticated;

comment on column public.arriendos.termino is
  'Término del contrato con el proveedor, si lo hay. Solo informa: la vigencia la mandan los respaldos (0136).';

-- ─── 2. Valar: el historial de cada ficha y Gonsamar ────────────────────────

insert into public.arriendos (empresa_id, id, tipo, descripcion, identificador, cantidad, proveedor_id, proveedor, referencia,
  contrato_id, anexo_id, modalidad, moneda, tarifa, unidades_mes, con_operador, con_combustible, inicio, observaciones)
select v.* from (values
  ('valar', 'AR-0021', 'maquinaria', 'Retroexcavadora con martillo', null::text, 1::numeric, 'PRV-0069', 'Grupo Gonsamar SpA.', null::text,
   'FC 001', null::text, 'dia', 'CLP', 500000::numeric, null::numeric, false, false, date '2026-11-16',
   'Por días, pagado al contado (nómina del 24-11, abono de $2.000.000 neto). La nómina dice 5 días y la OC 4: confirmar. El traslado ($700.000) va aparte en la misma OC. Si ya se devolvió, indicar la fecha.'),
  ('valar', 'AR-0022', 'maquinaria', 'Retroexcavadora con martillo y balde', null, 1, 'PRV-0069', 'Grupo Gonsamar SpA.', null,
   'ZN116', null, 'dia', 'CLP', 350000, null, false, false, date '2026-11-27',
   '14 días por $4.900.000 neto, pagado al contado (nómina del 25-11). Gonsamar la trasladó a Finning el 27-11.')
) as v(empresa_id, id, tipo, descripcion, identificador, cantidad, proveedor_id, proveedor, referencia,
  contrato_id, anexo_id, modalidad, moneda, tarifa, unidades_mes, con_operador, con_combustible, inicio, observaciones)
where exists (select 1 from public.ordenes_compra_proveedor o where o.empresa_id = 'valar' and o.id = 'OCP-ZN116-001232')
on conflict (empresa_id, id) do nothing;

-- La Porter de Kevric ya se pagaba en agosto (al contado).
update public.arriendos set inicio = date '2026-08-01'
 where empresa_id = 'valar' and id = 'AR-0006' and inicio = date '2026-10-08';

/* Períodos: una OC mensual cubre un mes desde su emisión, salvo que diga el
   mes (Kevric: «del 01-11 al 30-11»). Los estados de pago de SK llegan
   vencidos: la OC de noviembre paga octubre. Lo diario, los días pagados. */
insert into public.arriendo_respaldos (empresa_id, arriendo_id, orden_id, compra_id, servicio_id, desde, hasta, observaciones)
select v.empresa_id, v.arriendo_id, v.orden_id, v.compra_id, v.servicio_id, v.desde, v.hasta, v.observaciones
from (values
  -- Carpas
  ('valar', 'AR-0001', 'OCP-FC 001-001139', null::text, null::text, date '2026-09-16', date '2026-10-15', null::text),
  ('valar', 'AR-0001', 'OCP-9500013862-001164', null, null, date '2026-10-16', date '2026-11-15', null),
  ('valar', 'AR-0001', 'OCP-9500013862-001211', null, null, date '2026-11-16', date '2026-12-15', null),
  ('valar', 'AR-0002', 'OCP-9500013862-001147', null, null, date '2026-09-25', date '2026-09-30', 'Contrato marco (OC sin monto).'),
  ('valar', 'AR-0002', 'OCP-9500013862-001212', null, null, date '2026-09-01', date '2026-09-30', 'Estado de pago 68055 de septiembre.'),
  ('valar', 'AR-0002', 'OCP-9500013862-001231', null, null, date '2026-10-01', date '2026-10-31', 'Estado de pago: confirmar si cubre octubre.'),
  ('valar', 'AR-0003', 'OCP-9500013862-001231', null, null, date '2026-10-01', date '2026-10-31', 'Estado de pago: confirmar si cubre octubre.'),
  ('valar', 'AR-0004', 'OCP-9500013862-001152', null, null, date '2026-09-30', date '2026-09-30', 'Contrato marco (OC sin monto).'),
  ('valar', 'AR-0004', 'OCP-9500013862-001231', null, null, date '2026-10-01', date '2026-10-31', 'Estado de pago: confirmar si cubre octubre.'),
  ('valar', 'AR-0005', 'OCP-9500013862-001210', null, null, date '2026-11-12', date '2026-12-03', '22 días.'),
  -- Misceláneos
  ('valar', 'AR-0006', null, 'CO-9500013862-2026-08-34', null, date '2026-08-01', date '2026-08-31', 'Pago al contado de agosto.'),
  ('valar', 'AR-0006', 'OCP-9500013862-001160', null, null, date '2026-10-01', date '2026-10-31', null),
  ('valar', 'AR-0006', 'OCP-9500013862-001180', null, null, date '2026-11-01', date '2026-11-30', 'La OC dice del 01-11 al 30-11.'),
  ('valar', 'AR-0007', 'OCP-9500013862-001162', null, null, date '2026-10-09', date '2026-11-03', '26 días.'),
  -- Flux Copec
  ('valar', 'AR-0008', 'OCP-FC 001-001178', null, null, date '2026-11-09', date '2026-12-08', null),
  ('valar', 'AR-0009', 'OCP-FC 001-001179', null, null, date '2026-11-09', date '2026-11-09', 'Un día.'),
  ('valar', 'AR-0010', 'OCP-FC 001-001177', null, null, date '2026-11-09', date '2026-12-08', null),
  ('valar', 'AR-0011', 'OCP-FC 001-001183', null, null, date '2026-11-09', date '2026-12-08', null),
  ('valar', 'AR-0012', 'OCP-FC 001-001185', null, null, date '2026-11-09', date '2026-12-08', null),
  ('valar', 'AR-0013', 'OCP-FC 001-001240', null, null, date '2026-11-30', date '2026-12-29', null),
  ('valar', 'AR-0014', 'OCP-FC 001-001242', null, null, date '2026-12-01', date '2026-12-03', '24 horas: 3 días de 8 horas.'),
  ('valar', 'AR-0021', 'OCP-FC 001-001193', null, null, date '2026-11-16', date '2026-11-20', 'Pagado al contado el 24-11. Confirmar los días.'),
  -- Finning
  ('valar', 'AR-0015', 'OCP-ZN116-001201', null, null, date '2026-11-18', date '2026-12-17', null),
  ('valar', 'AR-0016', 'OCP-ZN116-001205', null, null, date '2026-11-19', date '2026-12-18', null),
  ('valar', 'AR-0017', 'OCP-ZN116-001214', null, null, date '2026-11-20', date '2026-12-19', 'Confirmar el período que cubre.'),
  ('valar', 'AR-0018', 'OCP-ZN116-001218', null, null, date '2026-11-23', date '2026-11-25', 'Si las 3 unidades son días.'),
  ('valar', 'AR-0019', 'OCP-ZN86-001228', null, null, date '2026-11-24', date '2026-12-23', null),
  ('valar', 'AR-0022', 'OCP-ZN116-001232', null, null, date '2026-11-27', date '2026-12-10', '14 días desde el traslado. Pagado al contado el 25-11.'),
  -- Torres: facturas de mayo y junio, estados de pago de junio a septiembre
  ('valar', 'AR-0020', null, 'CO-95000011502-2026-05-I157', null, date '2026-05-01', date '2026-05-31', null),
  ('valar', 'AR-0020', null, 'CO-95000011502-2026-05-I160', null, date '2026-05-01', date '2026-05-31', null),
  ('valar', 'AR-0020', null, 'CO-95000011502-2026-06-I187', null, date '2026-06-01', date '2026-06-30', null),
  ('valar', 'AR-0020', null, 'CO-95000011502-2026-06-I212', null, date '2026-06-01', date '2026-06-30', null),
  ('valar', 'AR-0020', null, null, 'SV-95000011502-001', date '2026-06-01', date '2026-06-30', null),
  ('valar', 'AR-0020', null, null, 'SV-95000011502-002', date '2026-06-01', date '2026-06-30', null),
  ('valar', 'AR-0020', null, null, 'SV-95000011502-003', date '2026-06-01', date '2026-06-30', null),
  ('valar', 'AR-0020', null, null, 'SV-95000011502-004', date '2026-07-01', date '2026-07-31', null),
  ('valar', 'AR-0020', null, null, 'SV-95000011502-005', date '2026-07-01', date '2026-07-31', null),
  ('valar', 'AR-0020', null, null, 'SV-95000011502-006', date '2026-07-01', date '2026-07-31', null),
  ('valar', 'AR-0020', null, null, 'SV-95000011502-007', date '2026-08-01', date '2026-08-31', null),
  ('valar', 'AR-0020', null, null, 'SV-95000011502-008', date '2026-08-01', date '2026-08-31', null),
  ('valar', 'AR-0020', null, null, 'SV-95000011502-009', date '2026-08-01', date '2026-08-31', null),
  ('valar', 'AR-0020', null, null, 'EDP Septiembre', date '2026-09-01', date '2026-09-30', null)
) as v(empresa_id, arriendo_id, orden_id, compra_id, servicio_id, desde, hasta, observaciones)
where exists (select 1 from public.arriendos a where a.empresa_id = v.empresa_id and a.id = v.arriendo_id)
  and (v.orden_id is null or exists (select 1 from public.ordenes_compra_proveedor o where o.empresa_id = v.empresa_id and o.id = v.orden_id))
  and (v.compra_id is null or exists (select 1 from public.compras c where c.empresa_id = v.empresa_id and c.id = v.compra_id))
  and (v.servicio_id is null or exists (select 1 from public.servicios s where s.empresa_id = v.empresa_id and s.id = v.servicio_id))
on conflict on constraint arriendo_respaldos_unico do nothing;

-- ─── 3. Demo: uno vigente por OC y uno al contado sin OC al día ─────────────

insert into public.arriendos (empresa_id, id, tipo, descripcion, identificador, cantidad, proveedor_id, proveedor, referencia,
  contrato_id, modalidad, moneda, tarifa, unidades_mes, inicio, observaciones)
select 'demo', 'AR-0005', 'vehiculo', 'Camión Hyundai Porter H100 2022', 'RHSY-49', 1, null, 'Rent a Car del Norte', null,
       'C-MISC', 'mes', 'CLP', 2000000, null, date '2026-08-01', 'Pagado al contado en agosto; falta la OC de los meses siguientes.'
where exists (select 1 from public.compras c where c.empresa_id = 'demo' and c.id = 'MISC-143')
on conflict (empresa_id, id) do nothing;

insert into public.arriendo_respaldos (empresa_id, arriendo_id, orden_id, compra_id, desde, hasta, observaciones)
select v.* from (values
  ('demo', 'AR-0005', null::text, 'MISC-143', date '2026-08-01', date '2026-08-31', 'Pago al contado.'),
  ('demo', 'AR-0002', 'OCP-MISC-001132', null, date '2026-11-20', date '2026-12-19', null)
) as v(empresa_id, arriendo_id, orden_id, compra_id, desde, hasta, observaciones)
where exists (select 1 from public.arriendos a where a.empresa_id = v.empresa_id and a.id = v.arriendo_id)
  and (v.orden_id is null or exists (select 1 from public.ordenes_compra_proveedor o where o.empresa_id = 'demo' and o.id = v.orden_id))
  and (v.compra_id is null or exists (select 1 from public.compras c where c.empresa_id = 'demo' and c.id = v.compra_id))
on conflict on constraint arriendo_respaldos_unico do nothing;

-- ─── 4. La OC única de la 0135 pasa a la lista ─────────────────────────────
-- (Lo que no se cargó arriba, por ejemplo una ficha creada a mano entre la
-- 0135 y la 0136: un mes desde la emisión, o los días al mes si cobra por día.)

do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'arriendos' and column_name = 'orden_id') then
    insert into public.arriendo_respaldos (empresa_id, arriendo_id, orden_id, desde, hasta)
    select a.empresa_id, a.id, a.orden_id, o.fecha_emision,
           case when a.modalidad = 'mes' then (o.fecha_emision + interval '1 month' - interval '1 day')::date
                else o.fecha_emision + greatest(coalesce(a.unidades_mes, 1)::int, 1) - 1 end
      from public.arriendos a
      join public.ordenes_compra_proveedor o on o.empresa_id = a.empresa_id and o.id = a.orden_id
     where a.orden_id is not null
       and not exists (select 1 from public.arriendo_respaldos r
                        where r.empresa_id = a.empresa_id and r.arriendo_id = a.id and r.orden_id = a.orden_id)
    on conflict on constraint arriendo_respaldos_unico do nothing;

    alter table public.arriendos drop column orden_id;
  end if;
end $$;

commit;

notify pgrst, 'reload schema';

-- Comprobación (como Soporte): cada ficha con su «cubierto hasta».
-- select a.id, a.descripcion, a.contrato_id, max(r.hasta) as cubierto_hasta, count(r.*) as respaldos
--   from public.arriendos a left join public.arriendo_respaldos r on r.empresa_id = a.empresa_id and r.arriendo_id = a.id
--  where a.devuelto_el is null group by 1, 2, 3 order by 4 nulls first;
