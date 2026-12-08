"use client";

import Link from "next/link";
import { useState } from "react";
import { Chip } from "../ui/Chip";
import { Tabla, type Columna } from "../ui/Tabla";
import { Contenido, Encabezado, Panel, Resumen } from "../ui/Vista";
import { cargarTodosLosActivos, estadoOperacionDe, estadosOperacion, guardarActivos, type ActivoFila, type EstadoOperacion } from "@/lib/activos";
import { cambiarEstadoOperacionArriendo, cargarArriendos, estadoDe, estadosArriendo, type Arriendo } from "@/lib/arriendos";
import { cargarContratosBreve, type ContratoBreve } from "@/lib/contratos";
import { useConsulta } from "@/lib/consulta";
import { mensajeParaPersona } from "@/lib/errores";
import { formatearFecha } from "@/lib/formato";
import { usePuede } from "@/lib/sesion";

/**
 * Los vehículos de la empresa, propios y arrendados, en una sola lista (punto 6,
 * 08-12-2026). No guarda nada aparte: los propios son los activos de tipo
 * «Vehículo» (0155) y los arrendados, los arriendos de tipo vehículo que no se
 * han devuelto (0135). Lo único que se anota acá es el estado de operación.
 */

type Vehiculo = {
  clave: string;
  nombre: string;
  patente: string | null;
  propio: boolean;
  /** Propio: dónde está. Arrendado: a quién y para qué contrato. */
  contratoId: string | null;
  proveedor: string | null;
  estado: EstadoOperacion;
  /** Arrendado: cómo va su vigencia (al día, por renovar, sin OC…). */
  vigencia: string | null;
  vigenciaTono: "bueno" | "aviso" | "critico" | "neutro" | null;
  desde: string | null;
  activo?: ActivoFila;
  arriendo?: Arriendo;
};

type Datos = { vehiculos: Vehiculo[]; contratos: ContratoBreve[] };

async function cargar(): Promise<Datos> {
  const [propios, arriendos, contratos] = await Promise.all([
    cargarTodosLosActivos({ texto: "", propiedad: "todos", donde: "todos", origen: "todos", clase: "vehiculo" }),
    cargarArriendos().catch(() => [] as Arriendo[]),
    cargarContratosBreve(),
  ]);
  const deActivos: Vehiculo[] = propios
    .filter((a) => a.estado !== "de_baja")
    .map((a) => ({
      clave: `activo:${a.clave}`,
      nombre: a.nombre,
      patente: a.patente,
      propio: a.propiedad === "propio",
      contratoId: a.ubicacion === "contrato" ? a.contratoUbicacion : null,
      proveedor: a.propiedad === "propio" ? null : a.propiedad === "arrendado" ? "Arrendado" : "Del cliente",
      estado: a.estadoOperacion ?? "operativo",
      vigencia: null,
      vigenciaTono: null,
      desde: a.fecha,
      activo: a,
    }));
  const tonos: Record<string, Vehiculo["vigenciaTono"]> = { al_dia: "bueno", por_renovar: "aviso", sin_oc: "critico", sin_respaldo: "aviso", devuelto: "neutro" };
  const deArriendos: Vehiculo[] = arriendos
    .filter((a) => a.tipo === "vehiculo" && !a.devueltoEl)
    .map((a) => {
      const v = estadoDe(a);
      return {
        clave: `arriendo:${a.id}`,
        nombre: a.descripcion,
        patente: a.identificador,
        propio: false,
        contratoId: a.contratoId,
        proveedor: a.proveedor,
        estado: a.estadoOperacion ?? "operativo",
        vigencia: estadosArriendo.find((x) => x.id === v)?.titulo ?? v,
        vigenciaTono: tonos[v] ?? null,
        desde: a.inicio,
        arriendo: a,
      };
    });
  return { vehiculos: [...deActivos, ...deArriendos].sort((x, y) => Number(y.propio) - Number(x.propio) || x.nombre.localeCompare(y.nombre)), contratos };
}

export function VistaVehiculos() {
  const { estado, recargar } = useConsulta(cargar);
  const editaActivos = usePuede("gestion.editar");
  const editaArriendos = usePuede("ordenes.emitir");
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState<string | null>(null);

  async function cambiar(v: Vehiculo, nuevo: EstadoOperacion) {
    setError(null);
    setGuardando(v.clave);
    try {
      if (v.activo) await guardarActivos([v.activo], { estadoOperacion: nuevo });
      else if (v.arriendo) await cambiarEstadoOperacionArriendo(v.arriendo.id, nuevo);
      recargar();
    } catch (e) {
      setError(mensajeParaPersona(e, "estado del vehículo"));
    } finally {
      setGuardando(null);
    }
  }

  return (
    <>
      <Encabezado
        titulo="Vehículos"
        descripcion="Los propios y los arrendados en una sola lista, con su estado de operación. Los propios son los activos de tipo «Vehículo»; los arrendados salen de Arriendos. Para que un vehículo propio aparezca acá, en Activos ponle el tipo «Vehículo»."
        acciones={
          <div className="flex flex-wrap gap-2">
            <Link href="/control-de-gestion/activos/" className="rounded-full border border-mist-deep px-4 py-2 text-sm font-semibold text-ink hover:border-ink">Activos</Link>
            <Link href="/abastecimiento/arriendos/" className="rounded-full border border-mist-deep px-4 py-2 text-sm font-semibold text-ink hover:border-ink">Arriendos</Link>
          </div>
        }
      />
      {error && <p role="alert" className="mb-4 rounded-xl bg-peligro-suave px-4 py-3 text-sm font-medium text-peligro">{error}</p>}
      <Contenido consulta={estado}>
        {({ vehiculos, contratos }) => {
          const nombre = (id: string | null) => {
            if (!id) return "Oficina Central";
            const c = contratos.find((x) => x.id === id);
            return c?.nombreCorto || c?.nombre || id;
          };
          const cuenta = (e: EstadoOperacion) => vehiculos.filter((v) => v.estado === e).length;
          const columnas: Columna<Vehiculo>[] = [
            {
              clave: "v", titulo: "Vehículo", encabezado: true,
              celda: (v) => (
                <span>
                  <span className="block font-semibold text-ink">{v.nombre}</span>
                  <span className="block text-xs text-ink-soft">{v.patente ? `Patente ${v.patente}` : "Sin patente"}{v.activo ? ` · ${v.activo.codigo}` : v.arriendo ? ` · ${v.arriendo.id}` : ""}</span>
                </span>
              ),
            },
            {
              clave: "p", titulo: "De quién",
              celda: (v) => v.propio
                ? <Chip tono="bueno">Propio</Chip>
                : <span><Chip tono="neutro">Arrendado</Chip>{v.proveedor && v.arriendo && <span className="mt-1 block text-xs text-ink-soft">{v.proveedor}</span>}</span>,
            },
            { clave: "c", titulo: "Dónde", celda: (v) => nombre(v.contratoId) },
            {
              clave: "vig", titulo: "Vigencia",
              celda: (v) => v.vigencia ? <Chip tono={v.vigenciaTono ?? "neutro"}>{v.vigencia}</Chip> : <span className="text-xs text-ink-soft">{v.desde ? `Desde ${formatearFecha(v.desde)}` : "—"}</span>,
            },
            {
              clave: "e", titulo: "Estado de operación",
              celda: (v) => {
                const puede = v.activo ? editaActivos : editaArriendos;
                const e = estadoOperacionDe(v.estado);
                return puede ? (
                  <select aria-label={`Estado de ${v.nombre}`} value={v.estado} disabled={guardando === v.clave}
                    onChange={(ev) => void cambiar(v, ev.target.value as EstadoOperacion)}
                    className={`rounded-full border px-3 py-1 text-xs font-semibold ${e.tono === "bueno" ? "border-exito/40 text-exito" : e.tono === "aviso" ? "border-alerta-borde text-alerta" : "border-peligro-borde text-peligro"}`}>
                    {estadosOperacion.map((x) => <option key={x.id} value={x.id}>{x.titulo}</option>)}
                  </select>
                ) : <Chip tono={e.tono}>{e.titulo}</Chip>;
              },
            },
          ];
          return (
            <>
              <Resumen datos={[
                { etiqueta: "Vehículos", valor: String(vehiculos.length), nota: `${vehiculos.filter((v) => v.propio).length} propios · ${vehiculos.filter((v) => !v.propio).length} arrendados` },
                { etiqueta: "Operativos", valor: String(cuenta("operativo")), acento: "bueno" },
                { etiqueta: "En mantención", valor: String(cuenta("mantencion")), acento: cuenta("mantencion") ? "aviso" : "bueno" },
                { etiqueta: "Fuera de servicio", valor: String(cuenta("fuera_servicio")), acento: cuenta("fuera_servicio") ? "critico" : "bueno" },
              ]} />
              <Panel titulo="Vehículos" nota="Propios y arrendados sin devolver">
                <Tabla filas={vehiculos} claveDe={(v) => v.clave} columnas={columnas}
                  vacio="Todavía no hay vehículos: en Activos, ponle el tipo «Vehículo» a los propios; los arrendados se registran en Arriendos con tipo Vehículo." />
              </Panel>
            </>
          );
        }}
      </Contenido>
    </>
  );
}
