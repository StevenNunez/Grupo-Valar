/**
 * Pañoles de Pagnol vistos desde Valar (sin `server-only`: se prueba con vitest).
 * El código del contrato es la llave común de los dos sistemas (18-11-2026).
 */

export type PanolDePagnol = {
  id: string;
  nombre: string;
  activo: boolean;
  /** Pañol de paso (Oficina Central). Pagnol lo manda desde el 08-12-2026; antes se reconocía por el nombre. */
  central?: boolean;
  contratos?: { id: string; nombre: string; codigo?: string | null }[];
};

export const esCentral = (p: PanolDePagnol) => p.central ?? /oficina central/i.test(p.nombre);

/** El pañol activo que atiende el contrato (por código); el de faena antes que Oficina Central. */
export function panolDelContrato(panoles: PanolDePagnol[], contratoId: string): PanolDePagnol | null {
  const codigo = contratoId.trim().toLowerCase();
  const atienden = panoles.filter((p) => p.activo && (p.contratos ?? []).some((c) => (c.codigo ?? "").trim().toLowerCase() === codigo));
  return atienden.find((p) => !esCentral(p)) ?? atienden[0] ?? null;
}
