"use client";

import { Resumen } from "./ui/Vista";
import type { InformativosContrato } from "@/lib/informativos-contrato";
import { formatearMonto } from "@/lib/formato";

function notaDeActivos(info: InformativosContrato): string {
  if (info.activosSinLeer) return "No se pudieron leer los activos. Recarga la página para intentarlo de nuevo";
  if (info.activosFuente === "referencia") return "Valor neto total · anotado en el contrato · informativo, no es gasto";
  if (info.activosCantidad === 0) return "Sin activos comprados para lo que está a la vista";
  const n = info.activosCantidad;
  return [
    `${n} ${n === 1 ? "activo propio" : "activos propios"} a valor de compra, neto`,
    info.activosAnotados > 0 ? `incluye ${formatearMonto(info.activosAnotados)} anotados en el contrato, sin detalle` : "",
    info.activosSinValor > 0 ? `${info.activosSinValor} sin valor cargado, no ${info.activosSinValor === 1 ? "suma" : "suman"}` : "",
    "informativo: su compra ya está en el costo del contrato",
  ].filter(Boolean).join(" · ");
}

/**
 * Los tres datos informativos que van junto a las ventas: lo que falta por cobrar,
 * el valor de los activos y lo que se debe a proveedores. Ninguno es gasto ni
 * entra en el resultado: se ven aparte para no confundirlos con él.
 */
export function InformativosDelContrato({ info }: { info: InformativosContrato }) {
  return (
    <Resumen
      datos={[
        {
          etiqueta: "Por cobrar",
          valor: formatearMonto(info.porCobrar),
          nota: "Estados de pago presentados, aprobados o facturados que aún no se pagan · neto · informativo",
        },
        {
          etiqueta: "Activos",
          valor: info.activosSinLeer ? "—" : formatearMonto(info.activos),
          nota: notaDeActivos(info),
        },
        {
          etiqueta: "Por pagar a proveedores",
          valor: formatearMonto(info.porPagar),
          nota: info.deudaPorProveedor.length > 0
            ? `${info.deudaPorProveedor.map((d) => `${d.proveedor} ${formatearMonto(d.monto)}`).join(" · ")} · con IVA, descontadas las cuotas ya transferidas`
            : "Facturas y servicios sin pagar, con IVA · informativo",
        },
      ]}
    />
  );
}
