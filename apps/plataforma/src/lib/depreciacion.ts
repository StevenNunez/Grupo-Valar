/**
 * Depreciación interna de gestión (0148), NO tributaria.
 *
 * Los tramos dicen cuánto valor perdió un activo propio a cierta antigüedad:
 * con los de la reunión (08-12-2026), 20 % a los 6 meses y 40 % a los 12. Entre
 * tramos se avanza en proporción; después del último, queda fijo. El valor de
 * compra nunca se toca: el actual se calcula.
 *
 * Es la misma cuenta que `porcentaje_depreciacion()` en la base: los meses son
 * años·12 + meses + días/30, como `age()` de Postgres. Si cambia una, cambia la otra.
 */

export type Tramo = { meses: number; porcentaje: number };

export const TRAMOS_DE_FABRICA: Tramo[] = [
  { meses: 6, porcentaje: 20 },
  { meses: 12, porcentaje: 40 },
];

const fecha = (iso: string) => {
  const [a, m, d] = iso.slice(0, 10).split("-").map(Number);
  return { a, m, d };
};

/** Antigüedad en meses entre dos fechas YYYY-MM-DD, como `age()` de Postgres. */
export function mesesEntre(desde: string, corte: string): number {
  const x = fecha(desde);
  const y = fecha(corte);
  let anios = y.a - x.a;
  let meses = y.m - x.m;
  let dias = y.d - x.d;
  if (dias < 0) {
    // Se pide prestado un mes con los días del mes de ingreso, como `age()` de Postgres.
    meses -= 1;
    dias += new Date(Date.UTC(x.a, x.m, 0)).getUTCDate();
  }
  if (meses < 0) {
    anios -= 1;
    meses += 12;
  }
  return anios * 12 + meses + dias / 30;
}

/** Tramos válidos, ordenados: meses > 0, porcentaje entre 0 y 100. */
export function normalizarTramos(tramos: Tramo[]): Tramo[] {
  return tramos
    .filter((t) => Number.isFinite(t.meses) && t.meses > 0 && Number.isFinite(t.porcentaje))
    .map((t) => ({ meses: t.meses, porcentaje: Math.min(Math.max(t.porcentaje, 0), 100) }))
    .sort((a, b) => a.meses - b.meses);
}

/** Cuánto % perdió un activo ingresado en `desde`, a la fecha `corte`. */
export function porcentajeDepreciado(tramos: Tramo[], desde: string | null, corte: string): number {
  if (!desde || corte <= desde) return 0;
  const m = mesesEntre(desde, corte);
  let prevM = 0;
  let prevP = 0;
  for (const t of normalizarTramos(tramos)) {
    if (m <= t.meses) return Math.round((prevP + ((t.porcentaje - prevP) * (m - prevM)) / (t.meses - prevM)) * 100) / 100;
    prevM = t.meses;
    prevP = t.porcentaje;
  }
  return prevP;
}

/** Valor actual de un activo, a la fecha de corte. */
export function valorDepreciado(valorCompra: number, tramos: Tramo[], desde: string | null, corte: string): number {
  return Math.round(valorCompra * (1 - porcentajeDepreciado(tramos, desde, corte) / 100));
}

/** Los tramos tal como se guardan, validados: si algo no cuadra, dice qué. */
export function validarTramos(tramos: Tramo[]): string | null {
  if (tramos.length === 0) return "Agrega al menos un tramo.";
  for (const t of tramos) {
    if (!Number.isFinite(t.meses) || t.meses <= 0) return "Cada tramo necesita una antigüedad mayor que cero.";
    if (!Number.isFinite(t.porcentaje) || t.porcentaje < 0 || t.porcentaje > 100) return "El porcentaje va de 0 a 100.";
  }
  const orden = [...tramos].sort((a, b) => a.meses - b.meses);
  for (let i = 1; i < orden.length; i++) {
    if (orden[i].meses === orden[i - 1].meses) return "Hay dos tramos con la misma antigüedad.";
    if (orden[i].porcentaje < orden[i - 1].porcentaje) return "Un activo no puede valer más con los años: el porcentaje tiene que subir.";
  }
  return null;
}

/** Hoy en formato YYYY-MM-DD, con la fecha local (no la de Greenwich). */
export function hoyLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
