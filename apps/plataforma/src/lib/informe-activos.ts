import { porcentajeDepreciado, type Tramo } from "./depreciacion";
import { sumaAlPatrimonio, tituloClase, type ActivoFila } from "./activos";

/**
 * El informe de activos a una fecha de corte (punto 5, 08-12-2026): qué vale
 * cada activo propio a esa fecha y cuánto se depreció en el período elegido.
 * Misma cuenta que la ficha y la lista (`porcentajeDepreciado`, 0148): no hay
 * otra regla de depreciación.
 */

export type FilaInformeActivo = {
  codigo: string;
  nombre: string;
  tipo: string;
  propiedad: string;
  /** Ya estaba antes de contar: se lista con su valor, sin sumar (0173). */
  previo: boolean;
  fecha: string | null;
  valorCompra: number | null;
  /** % depreciado al inicio del período y al corte. */
  pctDesde: number | null;
  pctCorte: number | null;
  valorDesde: number | null;
  valorCorte: number | null;
  /** Lo que perdió de valor entre «desde» y el corte. */
  depreciacionPeriodo: number | null;
};

export function filasInformeActivos(activos: ActivoFila[], tramos: Tramo[], desde: string, corte: string): FilaInformeActivo[] {
  return activos
    // Lo comprado después del corte todavía no existía a esa fecha.
    .filter((a) => !a.fecha || a.fecha <= corte)
    .map((a) => {
      // Misma regla que la pantalla: lo dado de baja o extraviado se lista, pero sin valor.
      const deprecia = sumaAlPatrimonio(a) && a.valor != null && a.valor > 0;
      const pctDesde = deprecia ? porcentajeDepreciado(tramos, a.fecha, desde) : null;
      const pctCorte = deprecia ? porcentajeDepreciado(tramos, a.fecha, corte) : null;
      // Si se compró dentro del período, parte del valor de compra.
      const valorDesde = deprecia ? Math.round(a.valor! * (1 - pctDesde! / 100)) : null;
      const valorCorte = deprecia ? Math.round(a.valor! * (1 - pctCorte! / 100)) : null;
      return {
        codigo: a.codigo,
        nombre: a.cantidad > 1 ? `${a.nombre} × ${a.cantidad}` : a.nombre,
        tipo: tituloClase(a.clase),
        propiedad: a.propiedad,
        previo: a.previo,
        fecha: a.fecha,
        valorCompra: a.valor,
        pctDesde,
        pctCorte,
        valorDesde,
        valorCorte,
        depreciacionPeriodo: deprecia ? valorDesde! - valorCorte! : null,
      };
    });
}

/** El valor residual: lo que queda después del último tramo (no baja más). */
export function residualDe(tramos: Tramo[]): { porcentaje: number; desdeMeses: number } | null {
  const orden = [...tramos].sort((a, b) => a.meses - b.meses);
  const ultimo = orden.at(-1);
  return ultimo ? { porcentaje: Math.max(0, 100 - ultimo.porcentaje), desdeMeses: ultimo.meses } : null;
}
