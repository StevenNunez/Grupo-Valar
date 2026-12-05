import { anotarError } from "@/lib/errores-servidor";
import { direccionCompleta } from "@/lib/empresa";
import { cargarDatosEmpresa } from "@/lib/empresa-servidor";
import { asuntoDelAviso, avisosDeNomina, cuerpoDelAviso } from "@/lib/nomina-aviso";
import { cargarFirmaDeCorreo, enviarCorreoDeOrden, smtpConfigurado } from "@/lib/oc-envio/correo";
import { correoValido, remitenteDe } from "@/lib/oc-envio/datos";
import { destinatariosDeLaEmpresa } from "@/lib/oc-envio/destinatarios";
import { supabaseDeServicio } from "@/lib/supabase-servidor";

/**
 * Avisos de pago de una nómina pagada (0139; desde la 0145 también a personas).
 *
 *   GET  → a quién se le puede avisar, a quién ya se le avisó y a quién le falta
 *          el correo.
 *   POST → manda los que faltan. Cuerpo opcional:
 *          { destinatarios: [{ clave, para }], cc: ["persona@valar.live"] }
 *          `para` corrige o completa el correo (varios, separados por coma);
 *          si el destinatario no tenía correo, queda guardado para la próxima.
 *          `cc` solo admite personas de la empresa, como el envío de una OC.
 *
 * Las reglas se cumplen acá: solo una nómina PAGADA, solo quien puede marcarla
 * pagada, un aviso por destinatario y nómina (se anota antes de enviar y se
 * borra si el correo no sale), quien envía va con copia y es a quien se responde.
 */

type Contexto = { params: Promise<{ id: string }> };

const falla = (error: string, status: number) => Response.json({ ok: false, error }, { status });
const sinMigracion = (e: unknown) =>
  e instanceof Error && /destinatario|cuentas_bancarias.correo|nominas_pago_avisos/.test(e.message)
    ? "Falta aplicar la migración 0145 en la base."
    : e instanceof Error ? e.message : String(e);

export async function GET(pedido: Request, { params }: Contexto) {
  const remitente = await remitenteDe(pedido, "pagos.ver");
  if (!remitente) return falla("Sin acceso a pagos.", 401);
  const { id } = await params;
  try {
    const avisos = await avisosDeNomina(remitente.sb, decodeURIComponent(id));
    if (!avisos) return falla("No se encontró la nómina.", 404);
    return Response.json({ ok: true, ...avisos });
  } catch (e) {
    return falla(sinMigracion(e), 500);
  }
}

const separar = (texto: unknown) =>
  String(texto ?? "")
    .split(/[,;\s]+/)
    .map((c) => c.trim().toLowerCase())
    .filter(Boolean);

export async function POST(pedido: Request, { params }: Contexto) {
  const remitente = await remitenteDe(pedido, "pagos.marcar");
  if (!remitente) return falla("Tu acceso no permite avisar pagos.", 401);
  const servicio = supabaseDeServicio();
  if (!servicio) return falla("Falta SUPABASE_SERVICE_ROLE_KEY en el servidor.", 500);
  if (!smtpConfigurado()) return falla("Falta configurar el correo del servidor (EMAIL_HOST, EMAIL_USER y EMAIL_PASS).", 500);

  const cuerpo = (await pedido.json().catch(() => ({}))) as { destinatarios?: unknown; proveedores?: unknown; cc?: unknown };
  // A quiénes y a qué correo. Sin lista: todos los que faltan, a su correo de siempre.
  let pedidos: Map<string, string[] | null> | null = null;
  if (Array.isArray(cuerpo.destinatarios)) {
    pedidos = new Map();
    for (const d of cuerpo.destinatarios as { clave?: unknown; para?: unknown }[]) {
      const para = separar(d?.para);
      pedidos.set(String(d?.clave ?? ""), para.length ? para : null);
    }
  } else if (Array.isArray(cuerpo.proveedores)) {
    pedidos = new Map(cuerpo.proveedores.map((p) => [String(p), null]));
  }
  for (const [clave, para] of pedidos ?? []) {
    if (para && (para.length > 5 || !para.every(correoValido))) return falla(`Revisa el correo de ${clave.replace(/^RUT:/, "RUT ")}.`, 400);
  }

  const pedidasCc = Array.isArray(cuerpo.cc) ? [...new Set(cuerpo.cc.map((c) => String(c).trim().toLowerCase()))].filter(Boolean) : [];
  if (pedidasCc.length) {
    const permitidas = new Set((await destinatariosDeLaEmpresa(remitente.sb, servicio)).map((d) => d.correo));
    const ajenas = pedidasCc.filter((c) => !permitidas.has(c));
    if (ajenas.length) return falla(`Solo se puede copiar a personas de la empresa: ${ajenas.join(", ")}.`, 400);
  }

  const { id: crudo } = await params;
  const id = decodeURIComponent(crudo);
  let avisos;
  try {
    avisos = await avisosDeNomina(remitente.sb, id);
  } catch (e) {
    return falla(sinMigracion(e), 500);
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
  // En la empresa de prueba no va la copia de quien envía: las cuentas del demo
  // no son casillas reales. Las copias que se eligen a mano sí van.
  const propia = !avisos.nomina.esPrueba && correoValido(remitente.correo) ? [remitente.correo.toLowerCase()] : [];
  const copias = [...new Set([...propia, ...pedidasCc])];

  const resultados: { proveedorId: string; nombre: string; ok: boolean; para?: string; error?: string }[] = [];
  for (const p of avisos.proveedores) {
    if (pedidos && !pedidos.has(p.clave)) continue;
    if (p.avisado) continue;
    const para = pedidos?.get(p.clave) ?? (p.correo ? [p.correo] : []);
    if (para.length === 0 || !para.every(correoValido)) {
      resultados.push({ proveedorId: p.clave, nombre: p.nombre, ok: false, error: "Falta su correo." });
      continue;
    }
    const cc = copias.filter((c) => !para.includes(c));

    // Si no tenía correo, el que se escribió queda guardado para la próxima.
    if (!p.correo) {
      if (p.cuentaId) {
        await servicio.from("cuentas_bancarias").update({ correo: para[0] }).eq("empresa_id", avisos.nomina.empresaId).eq("id", p.cuentaId);
      } else if (p.proveedorId) {
        await servicio.from("proveedores").update({ correo_pago: para[0] }).eq("empresa_id", avisos.nomina.empresaId).eq("id", p.proveedorId)
          .is("correo", null).is("correo_pago", null);
      }
    }

    // Primero se anota: si dos personas aprietan a la vez, la segunda choca con el índice único.
    const { data: anotado, error: yaEsta } = await servicio
      .from("nominas_pago_avisos")
      .insert({
        empresa_id: avisos.nomina.empresaId,
        nomina_id: id,
        destinatario: p.clave,
        proveedor_id: p.proveedorId,
        nombre: p.nombre,
        para: para.join(", "),
        cc,
        monto: p.monto,
        facturas: p.documentos.length,
        enviado_por: remitente.id,
        enviado_por_nombre: remitente.nombre,
      })
      .select("id")
      .single();
    if (yaEsta) {
      const repetido = /duplicate|unique/i.test(yaEsta.message);
      resultados.push({ proveedorId: p.clave, nombre: p.nombre, ok: repetido, para: para.join(", "), error: repetido ? "Ya estaba avisado." : sinMigracion(yaEsta) });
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
        para: para.join(", "),
        cc,
        asunto: asuntoDelAviso(p, empresa.nombreEnOrdenes),
        texto,
        html,
      });
      resultados.push({ proveedorId: p.clave, nombre: p.nombre, ok: true, para: para.join(", ") });
    } catch (e) {
      await servicio.from("nominas_pago_avisos").delete().eq("empresa_id", avisos.nomina.empresaId).eq("id", anotado.id);
      await anotarError({ origen: "servidor", donde: "api/nominas/avisos (correo)", error: e, detalle: { nomina: id, destinatario: p.clave } });
      resultados.push({ proveedorId: p.clave, nombre: p.nombre, ok: false, para: para.join(", "), error: `El correo no salió: ${e instanceof Error ? e.message : String(e)}` });
    }
  }

  return Response.json({ ok: true, resultados });
}
