import { aWindows1252 } from "@/lib/nomina-bch";
import { respuestaArchivo, sesionConPermiso } from "@/lib/nomina-bch-servidor";

/** Vuelve a descargar el TXT tal como se generó (para subirlo otra vez o guardarlo). */

type Contexto = { params: Promise<{ id: string }> };

export async function GET(pedido: Request, { params }: Contexto) {
  const sb = await sesionConPermiso(pedido, "pagos.ver");
  if (!sb) return new Response("Sin acceso.", { status: 401 });

  const { id } = await params;
  const { data, error } = await sb
    .from("nominas_pago")
    .select("archivo_nombre, archivo_txt")
    .eq("id", decodeURIComponent(id))
    .maybeSingle();
  if (error) return new Response(error.message, { status: 500 });
  if (!data?.archivo_txt || !data.archivo_nombre) return new Response("Esta nómina no tiene archivo generado.", { status: 404 });
  return respuestaArchivo(data.archivo_nombre, aWindows1252(data.archivo_txt));
}
