import { anotarError } from "@/lib/errores-servidor";
import { direccionCompleta } from "@/lib/empresa";
import { cargarDatosEmpresa } from "@/lib/empresa-servidor";
import { asuntoDelAviso, avisosDeNomina, cuerpoDelAviso } from "@/lib/nomina-aviso";
import { cargarFirmaDeCorreo, enviarCorreoDeOrden, smtpConfigurado } from "@/lib/oc-envio/correo";
import { correoValido, remitenteDe } from "@/lib/oc-envio/datos";
import { supabaseDeServicio } from "@/lib/supabase-servidor";

/**
 * Avisos de pago a los proveedores de una nómina pagada (0139).
 *
 *   GET  → a quién se le puede avisar, a quién ya se le avisó y a quién no
 *          (sin correo en su ficha).
 *   POST → manda los que faltan. Cuerpo opcional: { proveedores: ["PRV-…"] }.
 *
 * Las reglas se cumplen acá: solo una nómina PAGADA, solo quien puede marcarla
 * pagada, un aviso por proveedor y nómina (se anota antes de enviar y se borra
 * si el correo no sale), quien envía va con copia y es a quien se responde.
 */

type Contexto = { params: Promise<{ id: string }> };

const falla = (error: string, status: number) => Response.json({ ok: false, error }, { status });

export async function GET(pedido: Request, { params }: Contexto) {
  const remitente = await remitenteDe(pedido, "pagos.ver");
  if (!remitente) return falla("Sin acceso a pagos.", 401);
  const { id } = await params;
  try {
    const avisos = await avisosDeNomina(remitente.sb, decodeURIComponent(id));
    if (!avisos) return falla("No se encontró la nómina.", 404);
    return Response.json({ ok: true, ...avisos });
  } catch (e) {
    const sinTabla = e instanceof Error && /nominas_pago_avisos/.test(e.message);
    return falla(sinTabla ? "Falta aplicar la migración 0139 en la base." : e instanceof Error ? e.message : String(e), 500);
  }
}

export async function POST(pedido: Request, { params }: Contexto) {
  const remitente = await remitenteDe(pedido, "pagos.marcar");
  if (!remitente) return falla("Tu acceso no permite avisar pagos.", 401);
  const servicio = supabaseDeServicio();
  if (!servicio) return falla("Falta SUPABASE_SERVICE_ROLE_KEY en el servidor.", 500);
  if (!smtpConfigurado()) return falla("Falta configurar el correo del servidor (EMAIL_HOST, EMAIL_USER y EMAIL_PASS).", 500);

  let pedidos: string[] | null = null;
  try {
    const cuerpo = (await pedido.json().catch(() => ({}))) as { proveedores?: unknown };
    if (Array.isArray(cuerpo.proveedores)) pedidos = cuerpo.proveedores.map(String);
  } catch {
    /* sin cuerpo: todos */
  }

  const { id: crudo } = await params;
  const id = decodeURIComponent(crudo);
  let avisos;
  try {
    avisos = await avisosDeNomina(remitente.sb, id);
  } catch (e) {
    const sinTabla = e instanceof Error && /nominas_pago_avisos/.test(e.message);
    return falla(sinTabla ? "Falta aplicar la migración 0139 en la base." : e instanceof Error ? e.message : String(e), 500);
  }
  if (!avisos) return falla("No se encontró la nómina.", 404);
  if (avisos.nomina.estado !== "pagada") return falla("Solo se avisa una nómina pagada.", 409);

  const empresa = await cargarDatosEmpresa(remitente.sb, avisos.nomina.empresaId);
  const propios = await cargarFirmaDeCorreo(servicio, remitente.id);
  const firma = {
    nombre: remitente.nombre,
    area: propios.area,
    telefono: propios.telefono,
    correo: remitente.correo,
    empresa: empresa.nombreEnOrdenes,
    direccion: direccionCompleta(empresa),
  };
  // En la empresa de prueba no va copia: las cuentas del demo no son casillas
  // reales, y un correo de prueba solo debe llegar a quien prueba.
  const cc = !avisos.nomina.esPrueba && correoValido(remitente.correo) ? [remitente.correo.toLowerCase()] : [];

  const resultados: { proveedorId: string; nombre: string; ok: boolean; para?: string; error?: string }[] = [];
  for (const p of avisos.proveedores) {
    if (pedidos && !pedidos.includes(p.proveedorId)) continue;
    if (p.avisado) continue;
    if (!p.correo || !correoValido(p.correo)) {
      resultados.push({ proveedorId: p.proveedorId, nombre: p.nombre, ok: false, error: "Su ficha no tiene correo." });
      continue;
    }

    // Primero se anota: si dos personas aprietan a la vez, la segunda choca con el índice único.
    const { data: anotado, error: yaEsta } = await servicio
      .from("nominas_pago_avisos")
      .insert({
        empresa_id: avisos.nomina.empresaId,
        nomina_id: id,
        proveedor_id: p.proveedorId,
        para: p.correo,
        cc: cc.filter((c) => c !== p.correo),
        monto: p.monto,
        facturas: p.documentos.length,
        enviado_por: remitente.id,
        enviado_por_nombre: remitente.nombre,
      })
      .select("id")
      .single();
    if (yaEsta) {
      const repetido = /duplicate|unique/i.test(yaEsta.message);
      resultados.push({ proveedorId: p.proveedorId, nombre: p.nombre, ok: repetido, para: p.correo, error: repetido ? "Ya estaba avisado." : yaEsta.message });
      continue;
    }

    const { texto, html } = cuerpoDelAviso(
      p,
      avisos.nomina.fechaPago,
      { nombreEnOrdenes: empresa.nombreEnOrdenes, razonSocial: empresa.razonSocial, rut: empresa.rut, direccion: direccionCompleta(empresa) },
      firma,
    );
    try {
      await enviarCorreoDeOrden({
        nombreRemitente: `${remitente.nombre} · Valar`,
        responderA: remitente.correo || null,
        para: p.correo,
        cc: cc.filter((c) => c !== p.correo),
        asunto: asuntoDelAviso(p, empresa.nombreEnOrdenes),
        texto,
        html,
      });
      resultados.push({ proveedorId: p.proveedorId, nombre: p.nombre, ok: true, para: p.correo });
    } catch (e) {
      await servicio.from("nominas_pago_avisos").delete().eq("empresa_id", avisos.nomina.empresaId).eq("id", anotado.id);
      await anotarError({ origen: "servidor", donde: "api/nominas/avisos (correo)", error: e, detalle: { nomina: id, proveedor: p.proveedorId } });
      resultados.push({ proveedorId: p.proveedorId, nombre: p.nombre, ok: false, para: p.correo, error: `El correo no salió: ${e instanceof Error ? e.message : String(e)}` });
    }
  }

  return Response.json({ ok: true, resultados });
}
