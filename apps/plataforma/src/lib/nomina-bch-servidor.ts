import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  archivoNominaBch,
  enChile,
  revisarNomina,
  transferenciasDeLineas,
  type CuentaBancaria,
  type EmpresaBch,
  type NominaBch,
  type ProblemaNomina,
  type TipoCuentaBch,
} from "./nomina-bch";

/**
 * Generar la nómina del banco en el servidor: lee la nómina con la sesión de
 * la persona (el RLS decide qué alcanza), escribe el TXT y lo deja guardado
 * con `marcar_nomina_generada`, que vuelve a revisar todo en la base (total,
 * cuentas confirmadas, borrador).
 */

/** La persona que llama, con su propio token: nunca la clave de servicio. */
export async function sesionConPermiso(pedido: Request, permiso: string): Promise<SupabaseClient | null> {
  const token = pedido.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!token || !url || !anon) return null;
  const sb = createClient(url, anon, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data.user) return null;
  const { data: puede } = await sb.rpc("tiene_permiso", { clave: permiso });
  return puede === true ? sb : null;
}

type Armada = {
  id: string;
  empresa: EmpresaBch;
  nomina: NominaBch;
  esPrueba: boolean;
  problemas: ProblemaNomina[];
};

/** La nómina lista para escribirse, o los problemas que lo impiden. */
export async function armarNominaParaGenerar(sb: SupabaseClient, id: string): Promise<Armada | null> {
  const { data: n, error } = await sb
    .from("nominas_pago")
    .select("id, empresa_id, nombre, fecha_pago, estado")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!n) return null;

  const [{ data: emp }, { data: config }, { data: lineas, error: e2 }] = await Promise.all([
    sb.from("empresas").select("rut").eq("id", n.empresa_id).maybeSingle(),
    sb.from("config_nomina_bch").select("convenio, correo_aviso, glosa, tope_transferencia, es_prueba").eq("empresa_id", n.empresa_id).maybeSingle(),
    sb
      .from("nominas_pago_lineas")
      .select("monto, orden, cuenta:cuentas_bancarias(id, titular_rut, titular_nombre, banco, tipo_cuenta, numero, estado)")
      .eq("nomina_id", id)
      .order("orden")
      .order("creado_en"),
  ]);
  if (e2) throw new Error(e2.message);

  const problemas: ProblemaNomina[] = [];
  if (n.estado !== "borrador") problemas.push({ fila: null, mensaje: `La nómina está ${n.estado}: reábrela para generarla de nuevo.` });
  if (!config) problemas.push({ fila: null, mensaje: "Faltan los datos del convenio con el banco (Pagos → Cuentas bancarias → Convenio)." });
  if (!emp?.rut) problemas.push({ fila: null, mensaje: "La empresa no tiene RUT (Empresa → Datos)." });

  type FilaCuenta = { id: string; titular_rut: string; titular_nombre: string; banco: string; tipo_cuenta: TipoCuentaBch; numero: string; estado: string };
  const cuentas = new Map<string, CuentaBancaria>();
  const filas = (lineas ?? []).map((l) => {
    const c = (Array.isArray(l.cuenta) ? l.cuenta[0] : l.cuenta) as FilaCuenta | null;
    if (!c) throw new Error("Una línea de la nómina no tiene cuenta.");
    if (c.estado !== "confirmada" && !cuentas.has(c.id))
      problemas.push({ fila: null, mensaje: `La cuenta de ${c.titular_nombre} no está confirmada.` });
    cuentas.set(c.id, {
      id: c.id,
      titularRut: c.titular_rut,
      titularNombre: c.titular_nombre,
      banco: c.banco,
      tipoCuenta: c.tipo_cuenta,
      numero: c.numero,
    });
    return { cuentaId: c.id, monto: Number(l.monto) };
  });

  const empresa: EmpresaBch = { rut: emp?.rut ?? "", convenio: config?.convenio ?? "" };
  const nomina: NominaBch = {
    nombre: n.nombre,
    fechaPago: n.fecha_pago,
    transferencias: transferenciasDeLineas(filas, cuentas, {
      tope: Number(config?.tope_transferencia ?? 5_000_000),
      glosa: config?.glosa ?? "Pago Proveedores",
      correo: config?.correo_aviso ?? null,
    }),
  };
  problemas.push(...revisarNomina(empresa, nomina, enChile().hoy));
  return { id: n.id, empresa, nomina, esPrueba: Boolean(config?.es_prueba), problemas };
}

/** Escribe el archivo y deja la nómina «generada». */
export async function generarNomina(sb: SupabaseClient, armada: Armada) {
  const ahora = new Date();
  const { nombreArchivo, bytes } = archivoNominaBch(armada.empresa, armada.nomina, enChile(ahora).hoy, ahora);
  // La empresa de prueba nunca produce un archivo que se pueda confundir con uno real.
  const nombre = armada.esPrueba ? `PRUEBA - ${nombreArchivo}` : nombreArchivo;
  const total = armada.nomina.transferencias.reduce((t, x) => t + x.monto, 0);

  const { error } = await sb.rpc("marcar_nomina_generada", {
    p_id: armada.id,
    p_archivo_nombre: nombre,
    p_archivo_txt: new TextDecoder("windows-1252").decode(bytes),
    p_total: total,
    p_transferencias: armada.nomina.transferencias.length,
  });
  if (error) throw new Error(error.message);
  return { nombre, bytes };
}

export function respuestaArchivo(nombre: string, bytes: Uint8Array) {
  return new Response(Buffer.from(bytes), {
    headers: {
      "Content-Type": "text/plain; charset=windows-1252",
      "Content-Disposition": `attachment; filename="${nombre}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
