import { puedeConsultarPagnol, SIN_ACCESO } from "@/lib/pagnol/acceso";
import { nombresDeMateriales, todosLosMateriales } from "@/lib/pagnol/queries";

/**
 * El catálogo de materiales de Pagnol, entero:
 * - `recurso=materiales`: con todos sus campos, para la página Artículos.
 * - `recurso=nombres`: solo lo que hace falta para sugerir al escribir (el
 *   buscador de la solicitud y de la OC), servido desde la caché del servidor.
 */
export async function GET(pedido: Request) {
  if (!(await puedeConsultarPagnol(pedido))) return Response.json(SIN_ACCESO, { status: 401 });
  const recurso = new URL(pedido.url).searchParams.get("recurso");
  if (recurso !== "materiales" && recurso !== "nombres") {
    return Response.json({ ok: false, error: "Recurso no válido." }, { status: 400 });
  }
  const resultado = recurso === "nombres" ? await nombresDeMateriales() : await todosLosMateriales();
  return Response.json(resultado, { status: resultado.ok ? 200 : 502 });
}
