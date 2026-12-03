import { anotarError } from "@/lib/errores-servidor";
import { armarNominaParaGenerar, generarNomina, respuestaArchivo, sesionConPermiso } from "@/lib/nomina-bch-servidor";

/**
 * Escribe el TXT de la nómina para el Banco de Chile y la deja «generada».
 * Si algo haría que el banco la rechace, devuelve la lista (422) y no genera.
 */

type Contexto = { params: Promise<{ id: string }> };

export async function POST(pedido: Request, { params }: Contexto) {
  const sb = await sesionConPermiso(pedido, "pagos.programar");
  if (!sb) return Response.json({ ok: false, error: "Tu sesión no permite generar nóminas." }, { status: 401 });

  const { id } = await params;
  try {
    const armada = await armarNominaParaGenerar(sb, decodeURIComponent(id));
    if (!armada) return Response.json({ ok: false, error: "No se encontró la nómina." }, { status: 404 });
    if (armada.problemas.length) {
      return Response.json({ ok: false, error: "La nómina tiene problemas.", problemas: armada.problemas }, { status: 422 });
    }
    const { nombre, bytes } = await generarNomina(sb, armada);
    return respuestaArchivo(nombre, bytes);
  } catch (e) {
    await anotarError({ origen: "servidor", donde: "api/nominas/generar", error: e, detalle: { nomina: id } });
    return Response.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
