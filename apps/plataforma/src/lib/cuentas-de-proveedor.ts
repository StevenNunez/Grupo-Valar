"use client";

import { supabase } from "./supabase";
import { BANCOS_BCH, type TipoCuentaBch } from "./nomina-bch";

/**
 * La cuenta con que se le paga a cada proveedor sale de UN solo lugar: el
 * registro de Cuentas bancarias (0137), donde cada cuenta se confirma una por
 * una. La ficha del proveedor ya no guarda banco ni número: los muestra desde
 * acá (14-12-2026). Lo que antes estaba escrito en la ficha se pasó al registro
 * «por confirmar».
 */

export type CuentaDeProveedor = {
  id: string;
  banco: string;
  /** «Banco de Chile», no el código. */
  nombreBanco: string;
  tipoCuenta: TipoCuentaBch;
  numero: string;
  titularNombre: string;
  estado: "confirmada" | "por_confirmar";
  /** A dónde se avisa el pago, si se anotó en la cuenta. */
  correo: string | null;
};

export const nombreDeBanco = (codigo: string) => BANCOS_BCH.find((b) => b.codigo === codigo)?.nombre ?? `Banco ${codigo}`;

/**
 * La cuenta vigente de cada proveedor: la confirmada y, si no hay, la que espera
 * confirmación. `null` si quien mira no tiene acceso a Pagos (no sabemos, que
 * no es lo mismo que «no tiene cuenta»).
 */
export async function cuentasDeProveedores(): Promise<Map<string, CuentaDeProveedor> | null> {
  const { data, error } = await supabase
    .from("cuentas_bancarias")
    .select("id, proveedor_id, banco, tipo_cuenta, numero, titular_nombre, estado, correo, creado_en")
    .in("estado", ["confirmada", "por_confirmar"])
    .not("proveedor_id", "is", null)
    .order("creado_en", { ascending: false });
  if (error) return null;
  const mapa = new Map<string, CuentaDeProveedor>();
  for (const c of data ?? []) {
    const actual = mapa.get(c.proveedor_id as string);
    // La confirmada manda; entre iguales, la más nueva (vienen ordenadas).
    if (actual && (actual.estado === "confirmada" || c.estado !== "confirmada")) continue;
    mapa.set(c.proveedor_id as string, {
      id: c.id as string,
      banco: c.banco as string,
      nombreBanco: nombreDeBanco(c.banco as string),
      tipoCuenta: c.tipo_cuenta as TipoCuentaBch,
      numero: c.numero as string,
      titularNombre: c.titular_nombre as string,
      estado: c.estado as CuentaDeProveedor["estado"],
      correo: (c.correo as string | null) ?? null,
    });
  }
  return mapa;
}
