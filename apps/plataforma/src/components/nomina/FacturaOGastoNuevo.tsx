"use client";

import { useState } from "react";
import { Dialogo } from "../ui/Formulario";
import { FormularioCompra, type CompraSugerida } from "../formularios/FormularioCompra";
import { FormularioOficina } from "../vistas/VistaOficinaCentral";
import { CENTRO_GENERAL, cargarCatalogoOficina } from "@/lib/oficina-central";
import { useConsulta } from "@/lib/consulta";
import { cargarProveedores, type Proveedor } from "@/lib/abastecimiento";
import { cargarCampos, type CampoContrato } from "@/lib/campos";
import { cargarCategorias, type Categoria } from "@/lib/categorias";
import { cargarContratosBreve, esOficina, type ContratoBreve } from "@/lib/contratos";
import { cargarCompras, type Compra } from "@/lib/egresos";
import { normalizarRut } from "@/lib/facturas-sii";
import { usePuede } from "@/lib/sesion";

/**
 * «Factura o gasto nuevo»: una factura sin OC (aunque todavía no aparezca en el
 * SII) o un gasto al contado, que queda por pagar para la nómina. Es el mismo
 * formulario de Egresos. Se abre desde la nómina y desde Facturas del SII (con
 * la factura ya puesta): desde el SII también se puede ingresar ya pagada, con su
 * día; desde la nómina siempre queda por pagar. Oficina Central no es un contrato: su gasto es un
 * egreso suyo (0146), que también queda por pagar.
 */

/** Lo que trae una factura del SII; el proveedor se busca por RUT en el maestro. */
export type DocumentoSugerido = Omit<CompraSugerida, "proveedorId"> & { rut: string };

type Apoyo = { compras: Compra[]; contratos: ContratoBreve[]; campos: CampoContrato[]; proveedores: Proveedor[]; categorias: Categoria[] };

async function cargarApoyo(): Promise<Apoyo> {
  const [compras, contratos, campos, proveedores, categorias] = await Promise.all([
    cargarCompras(), cargarContratosBreve(), cargarCampos(), cargarProveedores(), cargarCategorias(),
  ]);
  return { compras: compras.filter((c) => !esOficina(c.contratoId)), contratos, campos, proveedores, categorias };
}

export function FacturaOGastoNuevo({ sugerido, alCerrar, alGuardado }: {
  sugerido?: DocumentoSugerido;
  alCerrar: () => void;
  /** Con lo que quedó por pagar (0 si se ingresó ya pagada). */
  alGuardado: (porPagar?: number) => void;
}) {
  const { estado } = useConsulta<Apoyo>(cargarApoyo);
  const [oficina, setOficina] = useState(false);
  const veOficina = usePuede("oficina_central.ver");
  if (estado.estado !== "listo") {
    return (
      <Dialogo abierto alCerrar={alCerrar} titulo="Factura o gasto nuevo">
        <p className="px-6 py-8 text-sm text-ink-soft">{estado.estado === "error" ? estado.mensaje : "Cargando…"}</p>
      </Dialogo>
    );
  }
  const d = estado.datos;
  let sugerida: CompraSugerida | undefined;
  if (sugerido) {
    const { rut, ...resto } = sugerido;
    const delMaestro = d.proveedores.find((p) => p.rut && normalizarRut(p.rut) === normalizarRut(rut));
    sugerida = { ...resto, proveedorId: delMaestro?.id ?? null, proveedor: delMaestro?.razonSocial ?? resto.proveedor };
  }
  if (oficina) return <GastoDeOficina sugerida={sugerida} alCerrar={alCerrar} alGuardado={alGuardado} />;
  return (
    <FormularioCompra compra={null} compras={d.compras} contratos={d.contratos} campos={d.campos}
      proveedores={d.proveedores} categorias={d.categorias} alCerrar={alCerrar} alGuardado={(_, porPagar) => alGuardado(porPagar)}
      alElegirOficina={veOficina ? () => setOficina(true) : undefined} paraNomina={!sugerido} sugerida={sugerida} />
  );
}

function GastoDeOficina({ sugerida, alCerrar, alGuardado }: { sugerida?: CompraSugerida; alCerrar: () => void; alGuardado: (porPagar?: number) => void }) {
  const { estado } = useConsulta(cargarCatalogoOficina);
  if (estado.estado !== "listo") {
    return (
      <Dialogo abierto alCerrar={alCerrar} titulo="Gasto de Oficina Central">
        <p className="px-6 py-8 text-sm text-ink-soft">{estado.estado === "error" ? estado.mensaje : "Cargando…"}</p>
      </Dialogo>
    );
  }
  return (
    <FormularioOficina registro={null} categoriaInicial="compras" centroInicial={CENTRO_GENERAL} catalogo={estado.datos}
      paraNomina={!sugerida} sugerida={sugerida} alCerrar={alCerrar} alGuardado={(_, porPagar) => alGuardado(porPagar)} />
  );
}
