import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { BANCOS_BCH, partirEnTope } from "./nomina-bch";
import { MARCA, escapar, firmaEnHtml, firmaEnTexto, firmaTeoLabs, type FirmaCorreo } from "./oc-envio/correo";

/**
 * El aviso de pago al proveedor (0139).
 *
 * Cuando la nómina queda pagada, cada proveedor recibe un correo con lo que se
 * le pagó: qué facturas, cuánto, en qué fecha y a qué cuenta (solo los últimos
 * dígitos). Si el pago pasó el tope del banco, el correo explica que llega en
 * varias transferencias, para que el proveedor no crea que le pagaron a medias.
 *
 * Solo a proveedores con ficha: la caja chica y los reembolsos son de personas
 * de Valar y no llevan aviso.
 */

export type DocumentoPagado = { texto: string; monto: number };

export type AvisoProveedor = {
  proveedorId: string;
  nombre: string;
  rut: string | null;
  /** El correo de pago y, si no hay, el de contacto. Null: no se le puede avisar. */
  correo: string | null;
  monto: number;
  documentos: DocumentoPagado[];
  /** Las transferencias en que llega, ya partidas por el tope del banco. */
  transferencias: number[];
  cuentas: { banco: string; terminacion: string }[];
  avisado: { en: string; para: string; por: string | null } | null;
};

export type AvisosDeNomina = {
  nomina: { id: string; empresaId: string; nombre: string; fechaPago: string; estado: string; pagadaEn: string | null; esPrueba: boolean };
  proveedores: AvisoProveedor[];
};

const una = <T,>(x: T | T[] | null | undefined): T | null => (Array.isArray(x) ? (x[0] ?? null) : (x ?? null));
const nombreDelBanco = (codigo: string) => BANCOS_BCH.find((b) => b.codigo === codigo)?.nombre ?? `Banco ${codigo}`;

/** Lo que cada proveedor recibió en la nómina `id`, leído con la sesión de quien pide. */
export async function avisosDeNomina(sb: SupabaseClient, id: string): Promise<AvisosDeNomina | null> {
  const { data: n, error } = await sb
    .from("nominas_pago")
    .select("id, empresa_id, nombre, fecha_pago, estado, pagada_en")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!n) return null;

  const [{ data: lineas, error: e1 }, { data: config }, { data: avisos, error: e3 }] = await Promise.all([
    sb
      .from("nominas_pago_lineas")
      .select(
        "monto, orden, cuenta_id, cuota:pagos_factura(numero), " +
          "compra:compras(id, documento, boleta_honorarios, proveedor_id, total, " +
          "proveedor_ficha:proveedores(id, razon_social, nombre_fantasia, rut, correo, correo_pago)), " +
          // Los servicios (0143): se pagan enteros, así que nunca son abono.
          "servicio:servicios(id, documento, boleta_honorarios, proveedor_id, total, " +
          "proveedor_ficha:proveedores(id, razon_social, nombre_fantasia, rut, correo, correo_pago)), " +
          // Las OC al contado (0144): se pagan antes de la factura.
          "orden:ordenes_compra_proveedor(id, numero, proveedor_id, " +
          "proveedor_ficha:proveedores(id, razon_social, nombre_fantasia, rut, correo, correo_pago)), " +
          "cuenta:cuentas_bancarias(banco, numero)",
      )
      .eq("nomina_id", id)
      .or("compra_id.not.is.null,servicio_id.not.is.null,orden_id.not.is.null")
      .order("orden")
      .order("creado_en"),
    sb.from("config_nomina_bch").select("tope_transferencia, es_prueba").eq("empresa_id", n.empresa_id).maybeSingle(),
    sb.from("nominas_pago_avisos").select("proveedor_id, para, enviado_en, enviado_por_nombre").eq("nomina_id", id),
  ]);
  if (e1) throw new Error(e1.message);
  if (e3) throw new Error(e3.message);
  const tope = Number(config?.tope_transferencia ?? 0);

  type Ficha = { id: string; razon_social: string | null; nombre_fantasia: string | null; rut: string | null; correo: string | null; correo_pago: string | null };
  type Compra = { id: string; documento: string | null; boleta_honorarios: boolean | null; proveedor_id: string | null; total: number; proveedor_ficha: Ficha | Ficha[] | null };
  type Orden = { id: string; numero: string; proveedor_id: string | null; proveedor_ficha: Ficha | Ficha[] | null };

  const porProveedor = new Map<string, AvisoProveedor & { porCuenta: Map<string, number> }>();
  for (const l of (lineas ?? []) as unknown as {
    monto: number;
    cuenta_id: string;
    cuota: { numero: number } | { numero: number }[] | null;
    compra: Compra | Compra[] | null;
    servicio: Compra | Compra[] | null;
    orden: Orden | Orden[] | null;
    cuenta: { banco: string; numero: string } | { banco: string; numero: string }[] | null;
  }[]) {
    const servicio = una(l.servicio);
    const orden = una(l.orden);
    const compra = una(l.compra) ?? servicio;
    const ficha = una(compra?.proveedor_ficha ?? orden?.proveedor_ficha);
    if ((!compra && !orden) || !ficha) continue;

    let p = porProveedor.get(ficha.id);
    if (!p) {
      const aviso = (avisos ?? []).find((a) => a.proveedor_id === ficha.id);
      p = {
        proveedorId: ficha.id,
        nombre: (ficha.razon_social || ficha.nombre_fantasia || ficha.id).trim(),
        rut: ficha.rut,
        correo: (ficha.correo_pago || ficha.correo || "").trim().toLowerCase() || null,
        monto: 0,
        documentos: [],
        transferencias: [],
        cuentas: [],
        avisado: aviso ? { en: aviso.enviado_en, para: aviso.para, por: aviso.enviado_por_nombre } : null,
        porCuenta: new Map(),
      };
      porProveedor.set(ficha.id, p);
    }

    p.monto += Number(l.monto);
    if (compra) {
      const cuota = una(l.cuota);
      const tipo = compra.boleta_honorarios ? "Boleta de honorarios" : servicio ? "Servicio" : "Factura";
      const numero = compra.documento ? ` N.º ${compra.documento}` : "";
      // Un servicio se paga por su líquido (total menos la retención): no es abono.
      const parcial = cuota ? ` · cuota ${cuota.numero}` : !servicio && Number(l.monto) < Number(compra.total) ? " · abono" : "";
      p.documentos.push({ texto: `${tipo}${numero}${parcial}`, monto: Number(l.monto) });
    } else if (orden) {
      p.documentos.push({ texto: `Orden de compra N.º ${orden.numero} (al contado)`, monto: Number(l.monto) });
    }

    p.porCuenta.set(l.cuenta_id, (p.porCuenta.get(l.cuenta_id) ?? 0) + Number(l.monto));
    const cuenta = una(l.cuenta);
    if (cuenta && !p.cuentas.some((c) => c.terminacion === cuenta.numero.slice(-4) && c.banco === nombreDelBanco(cuenta.banco))) {
      p.cuentas.push({ banco: nombreDelBanco(cuenta.banco), terminacion: cuenta.numero.slice(-4) });
    }
  }

  const proveedores = [...porProveedor.values()].map(({ porCuenta, ...p }) => ({
    ...p,
    transferencias: [...porCuenta.values()].flatMap((total) => partirEnTope(total, tope)),
  }));

  return {
    nomina: { id: n.id, empresaId: n.empresa_id, nombre: n.nombre, fechaPago: n.fecha_pago, estado: n.estado, pagadaEn: n.pagada_en, esPrueba: config?.es_prueba === true },
    proveedores,
  };
}

/* ── El correo ─────────────────────────────────────────────────────────────── */

const pesos = (n: number) => `$${Math.round(n).toLocaleString("es-CL")}`;
const fechaLarga = (iso: string) =>
  new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString("es-CL", { day: "numeric", month: "long", year: "numeric" });

export function asuntoDelAviso(p: AvisoProveedor, empresa: string) {
  const docs = p.documentos.length === 1 ? ` · ${p.documentos[0].texto}` : ` · ${p.documentos.length} documentos`;
  return `Aviso de pago de ${empresa}${docs} · ${pesos(p.monto)}`;
}

export function cuerpoDelAviso(
  p: AvisoProveedor,
  fechaPago: string,
  empresa: { nombreEnOrdenes: string; razonSocial: string; rut: string; direccion: string },
  firma: FirmaCorreo,
) {
  const cuenta = p.cuentas.map((c) => `${c.banco} terminada en ${c.terminacion}`).join(" y ");
  const partido = p.transferencias.length > 1;
  const explicacion = partido
    ? `El banco transfiere hasta ${pesos(Math.max(...p.transferencias))} por operación, así que el pago llega en ${p.transferencias.length} transferencias: ${p.transferencias.map(pesos).join(" + ")}.`
    : "";
  const respuesta = firma.correo
    ? `mailto:${firma.correo}?subject=${encodeURIComponent(`Consulta por el pago del ${fechaLarga(fechaPago)}`)}`
    : MARCA.sitio;

  const texto = [
    `Hola, ${p.nombre}:`,
    "",
    `${empresa.nombreEnOrdenes} te pagó ${pesos(p.monto)} el ${fechaLarga(fechaPago)}${cuenta ? `, en tu cuenta ${cuenta}` : ""}.`,
    "",
    ...p.documentos.map((d) => `· ${d.texto}: ${pesos(d.monto)}`),
    "",
    ...(partido ? [explicacion, ""] : []),
    "Si el abono no aparece o algo no cuadra, responde este correo.",
    "",
    firmaEnTexto(firma),
    "",
    "—",
    `${empresa.razonSocial} · RUT ${empresa.rut}`,
    empresa.direccion,
    MARCA.sitio.replace("https://", ""),
    "Enviado desde Plataforma Valar · Desarrollado por Teo Labs ®",
  ].join("\n");

  const dato = (etiqueta: string, valor: string) => `
            <td valign="top" style="padding:14px 16px">
              <div style="font-size:10px;font-weight:bold;letter-spacing:1.2px;text-transform:uppercase;color:${MARCA.suave}">${etiqueta}</div>
              <div style="margin-top:4px;font-size:15px;font-weight:bold;color:${MARCA.tinta}">${escapar(valor)}</div>
            </td>`;

  const filas = p.documentos
    .map(
      (d) => `
          <tr>
            <td style="padding:10px 0;border-bottom:1px solid #e3e6e8;font-size:14px;color:${MARCA.tinta}">${escapar(d.texto)}</td>
            <td align="right" style="padding:10px 0;border-bottom:1px solid #e3e6e8;font-size:14px;font-weight:bold;color:${MARCA.tinta};white-space:nowrap">${pesos(d.monto)}</td>
          </tr>`,
    )
    .join("");

  const html = `<!doctype html>
<html lang="es">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Aviso de pago</title></head>
<body style="margin:0;padding:0;background:${MARCA.niebla}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapar(empresa.nombreEnOrdenes)} te pagó ${pesos(p.monto)} el ${fechaLarga(fechaPago)}.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${MARCA.niebla}">
  <tr><td align="center" style="padding:28px 12px">
    <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;font-family:Arial,Helvetica,sans-serif;color:${MARCA.tinta}">

      <!-- Cabecera de Valar -->
      <tr><td style="background:${MARCA.tinta};border-radius:16px 16px 0 0;padding:20px 28px">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
          <td width="48" valign="middle"><a href="${MARCA.sitio}" target="_blank"><img src="${MARCA.logo}" width="44" height="44" alt="Valar" style="display:block;border:0;border-radius:10px"></a></td>
          <td valign="middle" style="padding-left:12px">
            <div style="font-size:18px;font-weight:bold;letter-spacing:5px;color:#ffffff">VALAR</div>
            <div style="margin-top:2px;font-size:12px;color:#aab4bd">Plataforma Valar · Pagos</div>
          </td>
          <td align="right" valign="middle" style="font-size:11px;letter-spacing:1.4px;text-transform:uppercase;color:#aab4bd">Aviso de pago</td>
        </tr></table>
      </td></tr>
      <tr><td style="background:${MARCA.cian};height:4px;line-height:4px;font-size:0">&nbsp;</td></tr>

      <!-- El pago -->
      <tr><td style="background:#ffffff;padding:28px">
        <div style="font-size:11px;font-weight:bold;letter-spacing:1.6px;text-transform:uppercase;color:${MARCA.cianOscuro}">Pago realizado</div>
        <div style="margin-top:4px;font-size:26px;font-weight:bold;color:${MARCA.tinta}">${pesos(p.monto)}</div>
        <div style="margin-top:4px;font-size:14px;color:${MARCA.suave}">Para <strong style="color:${MARCA.tinta}">${escapar(p.nombre)}</strong></div>

        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:20px;background:#f4f6f7;border-radius:12px">
          <tr>${dato("Fecha de pago", fechaLarga(fechaPago))}${dato("Cuenta de destino", cuenta || "—")}</tr>
        </table>

        <div style="margin-top:24px;font-size:11px;font-weight:bold;letter-spacing:1.2px;text-transform:uppercase;color:${MARCA.suave}">Lo que se pagó</div>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:6px">${filas}
          <tr>
            <td style="padding:12px 0 0;font-size:14px;font-weight:bold;color:${MARCA.tinta}">Total</td>
            <td align="right" style="padding:12px 0 0;font-size:16px;font-weight:bold;color:${MARCA.cianOscuro};white-space:nowrap">${pesos(p.monto)}</td>
          </tr>
        </table>

        ${partido ? `<div style="margin-top:18px;padding:12px 14px;background:#f4f6f7;border-left:3px solid ${MARCA.cian};border-radius:6px;font-size:13px;line-height:1.5;color:${MARCA.tinta}">${escapar(explicacion)}</div>` : ""}

        <div style="margin-top:20px;font-size:14px;line-height:1.6;color:${MARCA.tinta}">Si el abono no aparece o algo no cuadra, responde este correo y lo revisamos.</div>

        <table role="presentation" cellpadding="0" cellspacing="0" style="margin:20px 0 4px"><tr>
          <td style="background:${MARCA.cianOscuro};border-radius:999px">
            <a href="${escapar(respuesta)}" target="_blank" style="display:inline-block;padding:14px 26px;font-size:15px;font-weight:bold;color:#ffffff;text-decoration:none">Escribir a ${escapar(firma.nombre)} &rarr;</a>
          </td>
        </tr></table>

        ${firmaEnHtml(firma)}
      </td></tr>

      <!-- Pie -->
      <tr><td style="background:#ffffff;border-radius:0 0 16px 16px;height:16px;line-height:16px;font-size:0">&nbsp;</td></tr>
      <tr><td align="center" style="padding:22px 12px 0;font-size:12px;line-height:1.7;color:${MARCA.suave}">
        <strong style="color:${MARCA.tinta}">${escapar(empresa.razonSocial)}</strong> · RUT ${escapar(empresa.rut)}<br>
        ${escapar(empresa.direccion)}<br>
        <a href="${MARCA.sitio}" target="_blank" style="color:${MARCA.cianOscuro};font-weight:bold;text-decoration:none">www.grupovalar.cl</a>
      </td></tr>
      <tr><td align="center" style="padding:16px 12px 8px;font-size:11px;color:#8a949f">
        Enviado desde Plataforma Valar<br>${firmaTeoLabs()}
      </td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>`;

  return { texto, html };
}
