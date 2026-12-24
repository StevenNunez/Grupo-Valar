import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { MARCA, enviarCorreoDeOrden, escapar, firmaTeoLabs, smtpConfigurado } from "./oc-envio/correo";
import { cargarDatosEmpresa } from "./empresa-servidor";
import type { DatosEmpresa } from "./empresa";

/**
 * Alertas por correo, caso por caso (0154).
 *
 * Una vez al día (cron de Vercel) o cuando un administrador aprieta «Revisar
 * ahora», se compara lo que hoy merece aviso (`alertas_vigentes()`) con lo ya
 * avisado (`alertas_correo`):
 *   · caso nuevo (o que volvió)  → correo y queda abierto;
 *   · abierto hace 3 días o más  → recordatorio: «sigue sin resolverse»;
 *   · abierto que ya no aparece  → resuelto: no se manda nada más.
 *
 * Solo manda desde producción. En otro entorno dice qué habría mandado y no
 * anota envíos (así probar en localhost no llena casillas ni marca nada).
 * La empresa demo nunca escribe a sus cuentas de prueba: todo va a
 * ALERTAS_DEMO_A → ADMIN_EMAIL → hola@teolabs.app.
 */

export const DIAS_ENTRE_RECORDATORIOS = 3;

type Vigente = { empresa_id: string; clave: string; tipo: string; referencia: string; titulo: string; detalle: string; url: string; para: string[] };
type Registrada = { empresa_id: string; clave: string; envios: number; ultimo_envio: string | null; resuelta_en: string | null };

export type ResultadoRevision = {
  enviadas: number;
  recordatorios: number;
  resueltas: number;
  /** Lo que se mandó (o se habría mandado, fuera de producción). */
  detalle: { empresa: string; clave: string; para: string[]; asunto: string; enviado: boolean; error?: string }[];
  /** Fuera de producción no se manda nada. */
  simulado: boolean;
};

const env = (n: string) => process.env[n]?.trim() || "";
const esProduccion = () => env("VERCEL_ENV") === "production";
const destinoDemo = () => env("ALERTAS_DEMO_A") || env("ADMIN_EMAIL") || "hola@teolabs.app";
/**
 * Alertas en revisión (09-12-2026): mientras exista ALERTAS_SOLO_A, las alertas
 * reales le llegan SOLO a esa casilla, con una línea que dice a quién irían.
 * Así se revisan antes de que les lleguen a los responsables. Al quitarla, van
 * a sus destinatarios de verdad.
 */
const soloA = () => env("ALERTAS_SOLO_A");

/** Revisa y manda. `empresa` limita a una (la de quien aprieta el botón); sin ella, todas. */
export async function revisarAlertas(
  sb: SupabaseClient,
  opciones: {
    empresa?: string;
    urlBase: string;
    /** Probar de verdad fuera de producción: solo la empresa demo (que escribe a ALERTAS_DEMO_A). */
    probarDemo?: boolean;
    /** Mandar de verdad fuera de producción mientras están en revisión (todo va a ALERTAS_SOLO_A). */
    enviarRevision?: boolean;
  },
): Promise<ResultadoRevision> {
  const probando = (opciones.probarDemo === true && opciones.empresa === "demo") || (opciones.enviarRevision === true && !!soloA());
  const simulado = !(esProduccion() || probando) || !smtpConfigurado();
  const { data: vig, error: e1 } = await sb.rpc("alertas_vigentes");
  if (e1) throw new Error(`No se pudieron calcular las alertas: ${e1.message}`);
  let vigentes = (vig ?? []) as Vigente[];
  if (opciones.empresa) vigentes = vigentes.filter((v) => v.empresa_id === opciones.empresa);

  let q = sb.from("alertas_correo").select("empresa_id, clave, envios, ultimo_envio, resuelta_en");
  if (opciones.empresa) q = q.eq("empresa_id", opciones.empresa);
  const { data: reg, error: e2 } = await q;
  if (e2) throw new Error(`No se pudo leer el registro de alertas: ${e2.message}`);
  const registradas = new Map(((reg ?? []) as Registrada[]).map((r) => [`${r.empresa_id}|${r.clave}`, r]));

  const r: ResultadoRevision = { enviadas: 0, recordatorios: 0, resueltas: 0, detalle: [], simulado };
  const empresas = new Map<string, DatosEmpresa>();
  const ahora = new Date();

  for (const v of vigentes) {
    const previa = registradas.get(`${v.empresa_id}|${v.clave}`);
    const abierta = previa && !previa.resuelta_en;
    const dias = previa?.ultimo_envio ? (ahora.getTime() - new Date(previa.ultimo_envio).getTime()) / 86_400_000 : Infinity;
    // Abierta y avisada hace poco: nada que hacer hoy.
    if (abierta && dias < DIAS_ENTRE_RECORDATORIOS - 0.05) continue;

    const recordatorio = abierta && (previa?.envios ?? 0) > 0;
    const numero = recordatorio ? (previa!.envios ?? 0) + 1 : 1;
    const para = v.empresa_id === "demo" ? [destinoDemo()] : soloA() ? [soloA()] : v.para;
    // En revisión, el correo dice a quién iría de verdad.
    const iriaA = v.empresa_id !== "demo" && soloA() ? v.para : null;
    const asunto = recordatorio
      ? `Sigue sin resolverse (aviso ${numero}): ${v.titulo}`
      : `Alerta: ${v.titulo}`;

    if (!empresas.has(v.empresa_id)) empresas.set(v.empresa_id, await cargarDatosEmpresa(sb, v.empresa_id));
    const empresa = empresas.get(v.empresa_id)!;

    let enviado = false;
    let error: string | undefined;
    if (!simulado && para.length > 0) {
      try {
        const { texto, html } = cuerpoAlerta(v, { recordatorio: !!recordatorio, numero, desde: previa && abierta ? previa : null, iriaA }, empresa, opciones.urlBase);
        await enviarCorreoDeOrden({ nombreRemitente: "Plataforma Valar", responderA: null, para: para[0], cc: para.slice(1), asunto, texto, html });
        enviado = true;
      } catch (x) {
        error = x instanceof Error ? x.message : String(x);
      }
    } else if (para.length === 0) {
      error = "Sin destinatarios: nadie con correo es responsable ni administrador.";
    }
    r.detalle.push({ empresa: v.empresa_id, clave: v.clave, para, asunto, enviado, error });
    if (simulado) continue;

    if (recordatorio) r.recordatorios += enviado ? 1 : 0;
    else r.enviadas += enviado ? 1 : 0;

    const fila = {
      empresa_id: v.empresa_id, clave: v.clave, tipo: v.tipo, referencia: v.referencia,
      titulo: v.titulo, detalle: v.detalle, url: v.url, para,
      ...(abierta ? {} : { abierta_en: ahora.toISOString(), envios: 0, resuelta_en: null }),
      ...(enviado ? { ultimo_envio: ahora.toISOString(), envios: (abierta ? previa!.envios : 0) + 1, ultimo_error: null } : { ultimo_error: error ?? null }),
    };
    await sb.from("alertas_correo").upsert(fila, { onConflict: "empresa_id,clave" });
  }

  // Lo abierto que ya no aparece: se resolvió.
  const hoy = new Set(vigentes.map((v) => `${v.empresa_id}|${v.clave}`));
  for (const [llave, p] of registradas) {
    if (p.resuelta_en || hoy.has(llave)) continue;
    r.resueltas += 1;
    if (!simulado) await sb.from("alertas_correo").update({ resuelta_en: ahora.toISOString() }).eq("empresa_id", p.empresa_id).eq("clave", p.clave);
  }
  return r;
}

const fecha = (iso: string) => iso.slice(0, 10).split("-").reverse().join("-");

/** El correo de una alerta, con la cara de Valar y la firma de Teo Labs. */
export function cuerpoAlerta(
  v: Pick<Vigente, "tipo" | "titulo" | "detalle" | "url">,
  c: {
    recordatorio: boolean;
    numero: number;
    desde: { ultimo_envio: string | null } | null;
    /** En revisión: a quién le llegaría este aviso cuando se active de verdad. */
    iriaA?: string[] | null;
  },
  empresa: Pick<DatosEmpresa, "razonSocial" | "rut" | "direccion">,
  urlBase: string,
) {
  const enlace = `${urlBase.replace(/\/$/, "")}${v.url}`;
  const etiqueta = { caja_chica: "Caja chica", oc_estimada: "OC por liquidar", arriendo: "Arriendo", oc_vencida: "OC vencidas sin factura", pago_revisar: "Pagos por revisar" }[v.tipo] ?? "Alerta";
  const aviso = c.recordatorio
    ? `Este es el aviso n.º ${c.numero}: el caso sigue sin resolverse. Te volveremos a escribir cada ${DIAS_ENTRE_RECORDATORIOS} días hasta que cambie.`
    : `Te volveremos a avisar cada ${DIAS_ENTRE_RECORDATORIOS} días mientras siga igual. Al resolverlo, dejamos de escribir.`;
  const revision = c.iriaA
    ? `En revisión: este aviso todavía no se manda a los responsables. Cuando se active, le llegaría a ${c.iriaA.length ? c.iriaA.join(", ") : "nadie (no hay responsable ni administrador con correo)"}.`
    : null;
  const texto = [
    ...(revision ? [revision, ""] : []),
    c.recordatorio ? `Sigue sin resolverse (aviso ${c.numero})` : "Alerta",
    "",
    v.titulo,
    v.detalle,
    "",
    `Abrir en la plataforma: ${enlace}`,
    "",
    aviso,
    "",
    "—",
    `${empresa.razonSocial} · RUT ${empresa.rut}`,
    empresa.direccion,
    "Enviado desde Plataforma Valar · Desarrollado por Teo Labs ®",
  ].join("\n");

  const color = c.recordatorio ? "#a52f24" : "#c98a1c";
  const html = `<!doctype html>
<html lang="es">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapar(v.titulo)}</title></head>
<body style="margin:0;padding:0;background:${MARCA.niebla}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapar(v.detalle)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${MARCA.niebla}">
  <tr><td align="center" style="padding:28px 12px">
    <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;font-family:Arial,Helvetica,sans-serif;color:${MARCA.tinta}">
      <tr><td style="background:${MARCA.tinta};border-radius:16px 16px 0 0;padding:20px 28px">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
          <td width="48" valign="middle"><a href="${MARCA.sitio}" target="_blank"><img src="${MARCA.logo}" width="44" height="44" alt="Valar" style="display:block;border:0;border-radius:10px"></a></td>
          <td valign="middle" style="padding-left:12px">
            <div style="font-size:18px;font-weight:bold;letter-spacing:5px;color:#ffffff">VALAR</div>
            <div style="margin-top:2px;font-size:12px;color:#aab4bd">Plataforma Valar · Alertas</div>
          </td>
          <td align="right" valign="middle" style="font-size:11px;letter-spacing:1.4px;text-transform:uppercase;color:#aab4bd">${escapar(etiqueta)}</td>
        </tr></table>
      </td></tr>
      <tr><td style="background:${color};height:4px;line-height:4px;font-size:0">&nbsp;</td></tr>
      <tr><td style="background:#ffffff;padding:28px">
        ${revision ? `<div style="margin-bottom:18px;padding:12px 14px;border-radius:10px;background:#eef4f8;border:1px solid #c9dbe6;font-size:13px;line-height:1.5;color:${MARCA.tinta}">${escapar(revision)}</div>` : ""}
        <div style="font-size:11px;font-weight:bold;letter-spacing:1.6px;text-transform:uppercase;color:${color}">${c.recordatorio ? `Sigue sin resolverse · aviso ${c.numero}` : "Alerta"}</div>
        <div style="margin-top:6px;font-size:22px;font-weight:bold;line-height:1.3;color:${MARCA.tinta}">${escapar(v.titulo)}</div>
        <div style="margin-top:14px;font-size:14px;line-height:1.6;color:${MARCA.tinta}">${escapar(v.detalle)}</div>
        ${c.recordatorio && c.desde?.ultimo_envio ? `<div style="margin-top:10px;font-size:13px;color:${MARCA.suave}">Último aviso: ${fecha(c.desde.ultimo_envio)}.</div>` : ""}
        <table role="presentation" cellpadding="0" cellspacing="0" style="margin:22px 0 8px"><tr>
          <td style="background:${MARCA.cianOscuro};border-radius:999px">
            <a href="${escapar(enlace)}" target="_blank" style="display:inline-block;padding:14px 26px;font-size:15px;font-weight:bold;color:#ffffff;text-decoration:none">Abrir en la plataforma &rarr;</a>
          </td>
        </tr></table>
        <div style="margin-top:14px;font-size:12px;line-height:1.6;color:${MARCA.suave}">${escapar(aviso)}</div>
      </td></tr>
      <tr><td style="background:#ffffff;border-radius:0 0 16px 16px;padding:0 28px 22px">
        <div style="font-size:11px;color:${MARCA.suave}">Si el botón no funciona, copia este enlace: <span style="word-break:break-all">${escapar(enlace)}</span></div>
      </td></tr>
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
