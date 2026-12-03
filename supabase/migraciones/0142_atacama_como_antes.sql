-- 0142 · Atacama (SA95000016393) vuelve a su resultado de antes de la 0141
--
-- Decisión del usuario (03-12-2026): el contrato de Atacama está cerrado y
-- conciliado con la planilla MIRA; se deja como estaba. La 0141 le había sumado
-- dos compras de pasajes sin N° de documento (Aerolíneas, jun $14.463.553 y
-- jul $18.397.271; $32.860.824 neto), que antes no contaban como costo. Con
-- esto vuelven a quedar fuera del costo de Atacama. Siguen registradas y
-- visibles en Compras y Servicios.
--
-- Los demás contratos siguen con la regla de la 0141 (FC 001 y 9500013862).
--
-- Idempotente: create or replace con las mismas columnas.

create or replace view public.costos_unificados
with (security_invoker = true) as
SELECT d.id,
    d.contrato_id,
    d.categoria_id,
    d.categoria,
    d.familia,
    d.fecha,
    d.periodo,
    COALESCE(d.factura_proveedor, d.orden_proveedor, 'Sin proveedor'::text) AS tercero,
    d.descripcion AS detalle,
    CASE WHEN d.tipo = 'activo' THEN 'ordinario'::text ELSE d.tipo END AS tipo,
    d.neto,
    d.iva,
    d.total,
    COALESCE(d.estado_pago, 'pendiente'::text) AS estado_pago,
    d.anexo_id,
    (d.tipo = 'activo') AS es_activo
   FROM items_detalle d
  WHERE (d.orden_id IS NOT NULL OR d.compra_id IS NOT NULL OR d.factura_numero IS NOT NULL
         -- 0141: la línea de una compra sin N° de documento también es costo.
         OR (EXISTS ( SELECT 1
                FROM factura_items fi
               WHERE fi.item_id = d.id AND fi.contrato_id = d.contrato_id)
             -- 0142: Atacama queda como estaba antes de la 0141.
             AND d.contrato_id <> 'SA95000016393'))
    AND NOT EXISTS ( SELECT 1
           FROM ordenes_compra_proveedor oc
          WHERE oc.id = d.orden_id AND oc.estado IN ('borrador', 'anulada'))
    AND d.contrato_id <> 'OFICINA'
UNION ALL
 SELECT c.id,
    c.contrato_id,
    c.categoria_id,
    COALESCE(cat.nombre, 'Sin categoría'::text) AS categoria,
    COALESCE(cat.familia, 'compras'::text) AS familia,
    c.fecha,
    COALESCE(c.periodo_control, date_trunc('month'::text, c.fecha::timestamp with time zone)::date) AS periodo,
    c.proveedor AS tercero,
    c.detalle,
    CASE WHEN c.tipo = 'activo' THEN 'ordinario'::text ELSE c.tipo END AS tipo,
    c.neto,
    c.iva,
    c.total,
    c.estado_pago,
    c.anexo_id,
    (c.tipo = 'activo') AS es_activo
   FROM compras c
     LEFT JOIN categorias_costo cat ON cat.empresa_id = c.empresa_id AND cat.id = c.categoria_id
  WHERE c.estado_pago <> 'anulada'::text
    AND c.contrato_id <> 'OFICINA'
    AND NOT (EXISTS ( SELECT 1
           FROM items_compra i
          WHERE i.empresa_id = c.empresa_id AND i.compra_id = c.id)) AND NOT (EXISTS ( SELECT 1
           FROM factura_items fi
          WHERE fi.empresa_id = c.empresa_id AND fi.compra_id = c.id))
UNION ALL
 SELECT s.id,
    s.contrato_id,
    s.categoria_id,
    COALESCE(cat.nombre, 'Servicios'::text) AS categoria,
    COALESCE(cat.familia, 'servicios'::text) AS familia,
    s.fecha,
    date_trunc('month'::text, s.fecha::timestamp with time zone)::date AS periodo,
    s.contratista AS tercero,
    s.detalle,
    CASE WHEN s.tipo = 'activo' THEN 'ordinario'::text ELSE s.tipo END AS tipo,
    s.neto,
    s.iva,
    s.total,
    s.estado_pago,
    s.anexo_id,
    (s.tipo = 'activo') AS es_activo
   FROM servicios s
     LEFT JOIN categorias_costo cat ON cat.empresa_id = s.empresa_id AND cat.id = s.categoria_id
  WHERE s.estado_pago <> 'anulada'::text
UNION ALL
 SELECT p.id,
    p.contrato_id,
    p.categoria_id,
    COALESCE(cat.nombre, 'Personal'::text) AS categoria,
    COALESCE(cat.familia, 'personal'::text) AS familia,
    p.periodo AS fecha,
    p.periodo,
    p.faena AS tercero,
    'Remuneraciones y leyes sociales'::text AS detalle,
    'ordinario'::text AS tipo,
    p.costo_total AS neto,
    0::bigint AS iva,
    p.costo_total AS total,
    'pagada'::text AS estado_pago,
    p.anexo_id,
    false AS es_activo
   FROM costos_personal p
     LEFT JOIN categorias_costo cat ON cat.empresa_id = p.empresa_id AND cat.id = p.categoria_id;

grant select on public.costos_unificados to authenticated;
