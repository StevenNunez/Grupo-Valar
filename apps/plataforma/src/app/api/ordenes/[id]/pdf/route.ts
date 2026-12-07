import { cargarOrdenParaEnviar, remitenteDe } from "@/lib/oc-envio/datos";
import { cargarFirmasDeOrden } from "@/lib/oc-envio/firmas";
import { pdfDeOrden } from "@/lib/oc-envio/pdf";
import { supabaseDeServicio } from "@/lib/supabase-servidor";

/**
 * El PDF de una orden, el mismo que va adjunto al correo. Sirve para revisarlo
 * antes de enviar. La orden se lee con la sesión de la persona: el RLS decide
 * si la alcanza.
 */

type Contexto = { params: Promise<{ id: string }> };

export async function GET(pedido: Request, { params }: Contexto) {
  const remitente = await remitenteDe(pedido);
  if (!remitente) return new Response("Sin acceso.", { status: 401 });

  const { id } = await params;
  const orden = await cargarOrdenParaEnviar(remitente.sb, decodeURIComponent(id));
  if (!orden) return new Response("No se encontró la orden.", { status: 404 });

  /* Por defecto es la vista previa de lo que va a enviar esta persona: lleva SU
     firma como quien emite. Con ?firma=emisor (el ZIP del informe de órdenes)
     es la OC como quedó: con la firma de quien la creó. */
  const comoQuedo = new URL(pedido.url).searchParams.get("firma") === "emisor";
  const servicio = supabaseDeServicio();
  if (servicio) {
    orden.firmas = await cargarFirmasDeOrden(servicio, orden.empresaId, comoQuedo ? orden.creadoPor : remitente.id);
  }

  const pdf = await pdfDeOrden(orden);
  return new Response(Buffer.from(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${orden.numero}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}
