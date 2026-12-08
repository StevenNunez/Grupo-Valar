/**
 * Las cuotas de una compra con la tarjeta (0150).
 *
 * El costo de la compra va entero en su mes; las cuotas solo dicen qué cobra el
 * banco en cada estado de cuenta. La primera cuota va en el estado de cuenta
 * del mes de la compra, o en el siguiente si la compra fue después del día de
 * cierre; las demás, un mes después cada una. La primera se lleva el resto de
 * la división, para que sumen exactamente el total.
 *
 * Es la misma cuenta que la vista `tarjeta_cuotas` de la base.
 */

export type Cuota = { numero: number; monto: number; /** "AAAA-MM" del estado de cuenta. */ mes: string };

function sumarMeses(anio: number, mes: number, n: number) {
  const total = anio * 12 + (mes - 1) + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`;
}

export function calendarioDeCuotas(total: number, cuotas: number, fecha: string, diaCierre: number | null): Cuota[] {
  const n = Math.max(1, Math.floor(cuotas || 1));
  const base = Math.floor(total / n);
  const [anio, mes, dia] = fecha.slice(0, 10).split("-").map(Number);
  const corrido = diaCierre && diaCierre > 0 && dia > diaCierre ? 1 : 0;
  return Array.from({ length: n }, (_, i) => ({
    numero: i + 1,
    monto: i === 0 ? total - (n - 1) * base : base,
    mes: sumarMeses(anio, mes, i + corrido),
  }));
}

/** Las cuotas que el banco todavía no cobra: las de meses posteriores a `hoy` ("AAAA-MM-DD"). */
export function cuotasPendientes(calendario: Cuota[], hoy: string) {
  const mesHoy = hoy.slice(0, 7);
  const quedan = calendario.filter((c) => c.mes > mesHoy);
  return { cuotas: quedan.length, monto: quedan.reduce((t, c) => t + c.monto, 0) };
}
