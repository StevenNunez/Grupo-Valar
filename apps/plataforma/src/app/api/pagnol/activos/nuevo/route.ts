import { randomUUID } from "node:crypto";
import { sesionConPermiso } from "@/lib/pagnol/acceso";
import { clientePagnolEscritura, PagnolNoConfigurado } from "@/lib/pagnol/client";
import { anotarError } from "@/lib/errores-servidor";

/**
 * «Agregar activo» en la pantalla de Activos (0148, reunión del 08-12-2026).
 *
 * Un activo que no llegó por una compra (algo que ya estaba, una donación, una
 * herramienta traída de otra faena) se crea EN PAGNOL, que es quien dice qué
 * activos existen y dónde están; Valar guarda su valorización (valor neto,
 * fecha, contrato de origen y centro de costo).
 *
 * Va a Pagnol sin ítem de catálogo (`material_id` es opcional desde su migración
 * 20261208) y con `external_ref = valar:activo:<uuid>`, que es como la lista sabe
 * después que fue un ingreso manual. Pide `gestion.editar`.
 *
 * La llave de Pagnol es UNA por despliegue: en producción apunta al Pagnol de
 * Valar. La empresa de prueba no crea activos allá; se prueba en localhost con la
 * llave del demo.
 */

type Cuerpo = {
  nombre?: string;
  codigo?: string;
  valor?: number;
  fecha?: string;
  propiedad?: string;
  origen?: string | null;
  ubicacion?: string;
  contratoUbicacion?: string | null;
  observaciones?: string;
};

const PROPIEDADES = new Set(["propio", "arrendado", "del_cliente"]);
const texto = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export async function POST(pedido: Request) {
  const sb = await sesionConPermiso(pedido, "gestion.editar");
  if (!sb) return Response.json({ ok: false, error: "Tu acceso no permite agregar activos." }, { status: 401 });

  const c = (await pedido.json().catch(() => ({}))) as Cuerpo;
  const nombre = texto(c.nombre, 200);
  const fecha = texto(c.fecha, 10);
  const valor = Math.round(Number(c.valor ?? 0));
  const propiedad = texto(c.propiedad, 20) || "propio";
  const ubicacion = c.ubicacion === "contrato" ? "contrato" : "oficina_central";
  const contratoUbicacion = ubicacion === "contrato" ? texto(c.contratoUbicacion, 60) : "";
  if (!nombre) return Response.json({ ok: false, error: "Ponle un nombre al activo." }, { status: 400 });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return Response.json({ ok: false, error: "Indica la fecha de compra o de ingreso." }, { status: 400 });
  if (!Number.isFinite(valor) || valor < 0) return Response.json({ ok: false, error: "El valor neto no es válido." }, { status: 400 });
  if (!PROPIEDADES.has(propiedad)) return Response.json({ ok: false, error: "Propiedad no válida." }, { status: 400 });
  if (ubicacion === "contrato" && !contratoUbicacion) return Response.json({ ok: false, error: "Elige en qué contrato está." }, { status: 400 });

  const { data: empresa } = await sb.rpc("empresa_actual");
  if (!empresa) return Response.json({ ok: false, error: "No se pudo saber tu empresa." }, { status: 401 });
  if (empresa === "demo" && process.env.VERCEL_ENV === "production") {
    return Response.json({
      ok: false,
      error: "En la empresa de prueba no se crean activos en el Pagnol de Valar. Se prueba en localhost, con la llave de Pagnol del demo.",
    }, { status: 409 });
  }

  const ref = `valar:activo:${randomUUID()}`;
  let pagnolId: string;
  let codigo: string;
  let nombrePagnol: string;
  try {
    const r = await clientePagnolEscritura().POST("/activos", {
      params: { header: { "Idempotency-Key": ref } },
      body: {
        nombre,
        external_ref: ref,
        valor_compra: valor || null,
        fecha_compra: fecha,
      },
    });
    if (!r.data) {
      const detalle = (r.error as { error?: { message?: string } } | undefined)?.error?.message;
      return Response.json({ ok: false, error: `Pagnol no creó el activo${detalle ? `: ${detalle}` : "."}` }, { status: 502 });
    }
    pagnolId = r.data.id;
    codigo = r.data.codigo;
    nombrePagnol = r.data.nombre ?? nombre;
  } catch (e) {
    if (e instanceof PagnolNoConfigurado) return Response.json({ ok: false, error: e.message }, { status: 503 });
    const plazo = e instanceof Error && /timeout|abort/i.test(e.name + e.message);
    if (!plazo) await anotarError({ origen: "servidor", donde: "api/pagnol/activos/nuevo", error: e, empresaId: empresa as string });
    return Response.json({ ok: false, error: plazo ? "Pagnol tardó demasiado en responder. Inténtalo de nuevo." : "No se pudo conectar con Pagnol." }, { status: 502 });
  }

  // La valorización es de Valar: se guarda con la sesión de la persona (RLS gestion.editar).
  const { error } = await sb.from("activos_valar").upsert({
    pagnol_activo_id: pagnolId,
    codigo: texto(c.codigo, 60) || codigo,
    nombre: nombrePagnol,
    external_ref: ref,
    propiedad,
    contrato_origen_id: texto(c.origen, 60) || null,
    ubicacion,
    contrato_ubicacion_id: contratoUbicacion || null,
    valor: valor || null,
    fecha_compra: fecha,
    valor_pagnol: valor || null,
    fecha_pagnol: fecha,
    observaciones: texto(c.observaciones, 1000) || null,
    identificado: true,
    estado: "operativo",
    sincronizado_en: new Date().toISOString(),
  }, { onConflict: "empresa_id,pagnol_activo_id" });
  if (error) {
    await anotarError({ origen: "servidor", donde: "api/pagnol/activos/nuevo (guardar)", error, empresaId: empresa as string });
    return Response.json({ ok: false, error: `Se creó en Pagnol (${codigo}) pero no se guardó su valor en Valar: ${error.message}. Búscalo en la lista e identifícalo.` }, { status: 500 });
  }
  return Response.json({ ok: true, codigo });
}
