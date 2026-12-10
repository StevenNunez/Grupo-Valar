"use client";

import { SeccionRespaldos, useRespaldos } from "@/components/ui/Respaldos";
import { SelectorAnexo } from "../ui/SelectorAnexo";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Ancho,
  CampoFecha,
  CampoSeleccion,
  CampoTexto,
  Campos,
  Confirmacion,
  Dialogo,
  Pie,
  useBorrado,
  useFormulario,
} from "../ui/Formulario";
import { etiquetaDe, type Articulo } from "@/lib/articulos";
import { actualizar, crear, eliminar } from "@/lib/crud";
import { esOficina, opcionesDeContrato, type ContratoBreve } from "@/lib/contratos";
import { cargarCatalogoOficina, CENTRO_GENERAL } from "@/lib/oficina-central";
import {
  cargarCentroDeSolped,
  cargarItemsDeSolped,
  prioridades,
  idDeSolicitud,
  siguienteNumeroSolped,
  tiposGasto,
  type ItemSolped,
  type TipoSolicitud,
  type NumeroDeSolped,
  type Prioridad,
  type Solped,
} from "@/lib/abastecimiento";
import type { FilaCategoria } from "@/lib/dashboard";
import { useUsuario } from "@/lib/sesion";
import { CampoConPagnol, unidadDesdePagnol } from "../ui/CampoConPagnol";
import { materialIdentico, useNombresDeMateriales } from "@/lib/pagnol/buscador-materiales";
import { leerListadoPegado } from "@/lib/pegado-solicitud";
import { PanelListadoSolicitud, type ItemLeido } from "./PanelListadoSolicitud";

/**
 * La solicitud de pedido.
 *
 * NO lleva precios, y no es un olvido: en el proceso real de Valar los precios
 * aparecen recién al cotizar. Lo que se aprueba acá es la necesidad —"¿hace
 * falta esto?"—, y el monto se autoriza después, cuando hay cotización.
 *
 * NO lleva la numeración del mandante —SA, GR, RQM—. El número de requerimiento
 * ya es el número de la solicitud, y el SA identifica un servicio del mandante,
 * no un pedido de materiales: mezclarlos obliga a teclear dos veces lo mismo y a
 * decidir cuál manda cuando no coinciden.
 *
 * Sí lleva el tipo de gasto, que es el campo que decide si lo que se compre va a
 * castigar el margen o se le va a recuperar al mandante.
 *
 * OFICINA CENTRAL (0122) se elige donde va el contrato. Ahí la solicitud no
 * lleva anexo ni tipo de gasto —no hay mandante a quien cobrarle—: lleva UN
 * centro de costo para toda la solicitud y cada ítem su categoría de oficina.
 */

const claseCelda =
  "w-full rounded-lg border border-mist-deep bg-white px-2.5 py-1.5 text-sm text-ink outline-none transition-colors focus:border-cyan";

type Linea = {
  /** Del maestro, cuando se eligió del catálogo. Nulo si se escribió a mano. */
  articulo_id: string;
  id: string;
  descripcion: string;
  unidad: string;
  cantidad: number;
  categoria_id: string;
  observacion: string;
  /** El material en Pagnol, si se eligió de su catálogo. Solo la referencia. */
  pagnol_material_id: string;
  pagnol_codigo: string;
  nuevo: boolean;
};

const lineaVacia = (n: number): Linea => ({
  articulo_id: "",
  id: `nueva-${n}-${Math.random().toString(36).slice(2, 8)}`,
  descripcion: "",
  unidad: "un",
  cantidad: 1,
  categoria_id: "",
  observacion: "",
  pagnol_material_id: "",
  pagnol_codigo: "",
  nuevo: true,
});

type Borrador = {
  /** El anexo para el que se pide; vacío = contrato base. La OC lo hereda. */
  anexo_id: string;
  id: string;
  numero: string;
  contrato_id: string;
  solicitante_nombre: string;
  solicitante_cargo: string;
  area: string;
  fecha_emision: string;
  fecha_requerida: string;
  tipo_gasto: "ordinario" | "reembolsable";
  prioridad: Prioridad;
  observaciones: string;
};

const hoy = () => new Date().toISOString().slice(0, 10);

export function FormularioSolped({
  tipo = "solped",
  solped,
  todas,
  contratos,
  categorias,
  articulos,
  alCerrar,
  alGuardado,
}: {
  /** SOLPED (comprar) o SOLCOT (solo pedir precios, 0132). Lleva su propia serie. */
  tipo?: TipoSolicitud;
  solped: Solped | null;
  todas: NumeroDeSolped[];
  contratos: ContratoBreve[];
  categorias: FilaCategoria[];
  /** El maestro, para autocompletar y dejar el ítem enlazado. */
  articulos: Articulo[];
  alCerrar: () => void;
  alGuardado: () => void;
}) {
  const usuario = useUsuario();
  const editando = solped !== null;
  const solcot = (solped?.tipo ?? tipo) === "solcot";

  const f = useFormulario<Borrador>(
    solped
      ? {
          id: solped.id,
          numero: solped.numero,
          contrato_id: solped.contratoId,
          anexo_id: solped.anexoId ?? "",
          solicitante_nombre: solped.solicitanteNombre,
          solicitante_cargo: solped.solicitanteCargo ?? "",
          area: solped.area ?? "",
          fecha_emision: solped.fechaEmision,
          fecha_requerida: solped.fechaRequerida ?? "",
          tipo_gasto: solped.tipoGasto,
          prioridad: solped.prioridad,
          observaciones: "",
        }
      : {
          id: "",
          numero: siguienteNumeroSolped(todas, contratos[0], tipo),
          contrato_id: contratos[0]?.id ?? "",
          anexo_id: "",
          // Quien la crea es quien la pide: sale de la sesión, no se teclea.
          solicitante_nombre: usuario.nombre,
          solicitante_cargo: usuario.cargo,
          area: "",
          fecha_emision: hoy(),
          fecha_requerida: "",
          tipo_gasto: "ordinario",
          prioridad: "normal",
          observaciones: "",
        },
  );

  /* El número propuesto sigue al contrato elegido (cada contrato lleva su
     serie), salvo que alguien lo haya escrito a mano. */
  const numeroPropuesto = useRef(f.datos.numero);
  useEffect(() => {
    if (editando) return;
    const contrato = contratos.find((c) => c.id === f.datos.contrato_id);
    if (!contrato || f.datos.numero !== numeroPropuesto.current) return;
    const nuevo = siguienteNumeroSolped(todas, contrato, tipo);
    numeroPropuesto.current = nuevo;
    if (nuevo !== f.datos.numero) f.cambiar("numero", nuevo);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f.datos.contrato_id]);

  const [lineas, setLineas] = useState<Linea[]>(editando ? [] : [lineaVacia(0)]);
  const [eliminadas, setEliminadas] = useState<string[]>([]);

  /* Oficina Central: el centro de costo de toda la solicitud y, para los ítems,
     las categorías de oficina. El catálogo se pide recién cuando se elige. */
  const oficina = esOficina(f.datos.contrato_id);
  const eraOficina = esOficina(solped?.contratoId);
  const [centro, setCentro] = useState(CENTRO_GENERAL);
  const [catalogoOficina, setCatalogoOficina] = useState<Awaited<ReturnType<typeof cargarCatalogoOficina>> | null>(null);
  useEffect(() => {
    if (!oficina || catalogoOficina) return;
    let vigente = true;
    cargarCatalogoOficina()
      .then((c) => vigente && setCatalogoOficina(c))
      .catch(() => vigente && setCatalogoOficina({ categorias: [], centros: [] }));
    return () => {
      vigente = false;
    };
  }, [oficina, catalogoOficina]);

  /* Las categorías de un contrato no son las de Oficina Central: al pasar de uno
     a la otra, las ya elegidas en los ítems dejan de valer. */
  function cambiarContrato(id: string) {
    if (esOficina(id) !== oficina) setLineas((ls) => ls.map((l) => ({ ...l, categoria_id: "" })));
    f.cambiar("contrato_id", id);
  }

  const borrado = useBorrado("solped", solped?.id, () => {
    alGuardado();
    alCerrar();
  });

  useEffect(() => {
    if (!solped) return;
    let vigente = true;

    if (eraOficina) void cargarCentroDeSolped(solped.id).then((c) => vigente && setCentro(c));

    cargarItemsDeSolped(solped.id).then((items) => {
      if (!vigente) return;
      setLineas(
        items.map((i: ItemSolped) => ({
          id: i.id,
          articulo_id: i.articuloId ?? "",
          descripcion: i.descripcion,
          unidad: i.unidad,
          cantidad: i.cantidad,
          categoria_id: (eraOficina ? i.categoriaOficina : i.categoriaId) ?? "",
          observacion: i.observacion ?? "",
          pagnol_material_id: i.pagnolMaterialId ?? "",
          pagnol_codigo: "",
          nuevo: false,
        })),
      );
    });

    return () => {
      vigente = false;
    };
    // Solo al montar: la solicitud no cambia mientras el diálogo está abierto.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const delContrato = categorias.filter((c) => c.contratoId === f.datos.contrato_id);
  const opcionesCategoria = oficina
    ? [
        { id: "", titulo: "— Sin categoría —" },
        // Las apagadas no se ofrecen, salvo la que el ítem ya tenía.
        ...(catalogoOficina?.categorias ?? [])
          .filter((c) => c.activa || lineas.some((l) => l.categoria_id === c.id))
          .map((c) => ({ id: c.id, titulo: c.titulo })),
      ]
    : [
        { id: "", titulo: "— Sin categoría —" },
        // Una categoría aparece una vez, aunque la vista traiga una fila por mes.
        ...[...new Map(delContrato.map((c) => [c.categoriaId, c])).values()].map((c) => ({
          id: c.categoriaId,
          titulo: c.categoria,
        })),
      ];
  const opcionesCentro = (catalogoOficina?.centros ?? [])
    .filter((c) => c.activo || c.id === centro)
    .map((c) => ({ id: c.id, titulo: c.nombre }));

  const sinCategoria = lineas.filter((l) => l.descripcion.trim() && !l.categoria_id).length;

  const articulosPorId = useMemo(
    () => new Map(articulos.map((a) => [a.id, a])),
    [articulos],
  );

  /* La lista del navegador devuelve el texto de la opción, no su id. Se busca
     por la etiqueta completa —que incluye el código— y si calza se enlaza; si
     alguien escribió algo suyo, queda como texto libre y el enlace se suelta. */
  const porEtiqueta = useMemo(
    () => new Map(articulos.map((a) => [etiquetaDe(a), a])),
    [articulos],
  );

  function elegirArticulo(id: string, texto: string) {
    const articulo = porEtiqueta.get(texto);
    setLineas((ls) =>
      ls.map((l) =>
        l.id !== id
          ? l
          : articulo
            ? {
                ...l,
                articulo_id: articulo.id,
                descripcion: articulo.nombre,
                unidad: articulo.unidad,
                // La categoría sugerida del catálogo es de contrato: en Oficina Central no aplica.
                categoria_id: oficina ? l.categoria_id : articulo.categoriaSugeridaId ?? l.categoria_id,
              }
            : { ...l, descripcion: texto, articulo_id: "" },
      ),
    );
  }

  function cambiar(id: string, campo: keyof Linea, valor: unknown) {
    setLineas((ls) => ls.map((l) => (l.id === id ? { ...l, [campo]: valor } : l)));
  }

  function quitar(linea: Linea) {
    if (!linea.nuevo) setEliminadas((e) => [...e, linea.id]);
    setLineas((ls) => ls.filter((l) => l.id !== linea.id));
  }

  /* El buscador rápido: la lista de nombres de Pagnol se pide al abrir la
     solicitud, para que esté lista cuando se escriba el primer ítem. */
  const { lista: materiales } = useNombresDeMateriales();

  /* Pegar un listado: lo que se pegue se lee como ítems, y los que son
     idénticos a un material de Pagnol quedan enlazados solos. */
  const [pegando, setPegando] = useState(false);
  const [textoPegado, setTextoPegado] = useState("");
  const leidos: ItemLeido[] = useMemo(
    () =>
      leerListadoPegado(textoPegado).map((item) => {
        const material = materiales ? materialIdentico(materiales, item.descripcion) : null;
        const unidad = item.unidad ? unidadDesdePagnol(item.unidad) : material ? unidadDesdePagnol(material.unidad_medida) : "UN";
        return { ...item, unidad, material };
      }),
    [textoPegado, materiales],
  );

  function agregarLeidos(items: ItemLeido[]) {
    setLineas((ls) => {
      // La línea en blanco con que arranca la solicitud no se queda arriba del listado.
      const conAlgo = ls.filter((l) => l.descripcion.trim() || !l.nuevo);
      return [
        ...conAlgo,
        ...items.map((item, i) => ({
          ...lineaVacia(conAlgo.length + i),
          descripcion: item.material?.nombre ?? item.descripcion,
          unidad: item.unidad,
          cantidad: item.cantidad,
          observacion: item.observacion,
          pagnol_material_id: item.material?.id ?? "",
          pagnol_codigo: item.material?.codigo ?? "",
        })),
      ];
    });
    setTextoPegado("");
    setPegando(false);
  }

  /** Pegar varias filas directo en una descripción también sirve: abre el panel con ellas. */
  function alPegarEnCelda(e: React.ClipboardEvent<HTMLInputElement>) {
    const texto = e.clipboardData.getData("text");
    if (!texto.includes("\t") && !texto.trim().includes("\n")) return;
    if (leerListadoPegado(texto).length === 0) return;
    e.preventDefault();
    setTextoPegado(texto);
    setPegando(true);
  }

  const respaldos = useRespaldos("solped", editando ? solped.id : null);
  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const { id, ...campos } = f.datos;

    const cabecera = {
      ...campos,
      solicitante_cargo: campos.solicitante_cargo.trim() || null,
      area: campos.area.trim() || null,
      anexo_id: oficina ? null : campos.anexo_id || null,
      fecha_requerida: campos.fecha_requerida || null,
      observaciones: campos.observaciones.trim() || null,
      // El tipo se manda solo al crear, y solo si es SOLCOT: así una SOLPED se guarda igual sin la 0132.
      ...(editando ? {} : { solicitante_id: usuario.id, ...(solcot ? { tipo: "solcot" as const } : {}) }),
      /* Oficina Central: un centro para toda la solicitud, sin anexo ni mandante.
         En un contrato la columna no se manda (así guardar no depende de la 0122),
         salvo para vaciarla si la solicitud era de Oficina Central. */
      ...(oficina
        ? { centro_costo: centro, tipo_gasto: "ordinario" as const }
        : eraOficina
          ? { centro_costo: null }
          : {}),
    };

    const solpedId = editando
      ? solped.id
      : id.trim() || idDeSolicitud(solcot ? "solcot" : "solped", campos.contrato_id, campos.numero);

    f.enviar(
      async () => {
        if (editando) await actualizar("solped", solped.id, cabecera);
        else await crear("solped", { ...cabecera, id: solpedId });

        for (const borrada of eliminadas) await eliminar("solped_items", borrada);

        let n = 0;
        for (const l of lineas) {
          if (!l.descripcion.trim()) continue;
          n += 1;
          const fila = {
            solped_id: solpedId,
            linea: n,
            articulo_id: l.articulo_id || null,
            pagnol_material_id: l.pagnol_material_id || null,
            descripcion: l.descripcion.trim(),
            unidad: l.unidad.trim() || "un",
            cantidad: l.cantidad || 1,
            categoria_id: oficina ? null : l.categoria_id || null,
            ...(oficina ? { categoria_oficina: l.categoria_id || null } : eraOficina ? { categoria_oficina: null } : {}),
            observacion: l.observacion.trim() || null,
          };

          if (l.nuevo) {
            await crear("solped_items", {
              ...fila,
              id: `SPI-${solpedId}-${String(n).padStart(3, "0")}`,
            });
          } else {
            await actualizar("solped_items", l.id, fila);
          }
        }
      },
      () => {
        if (!editando) void respaldos.subirA(solpedId);
        alGuardado();
        alCerrar();
      },
    );
  }

  return (
    <>
      <Dialogo
        titulo={editando ? `${solcot ? "SOLCOT" : "Solicitud"} ${solped.numero}` : solcot ? "Nueva SOLCOT" : "Nueva solicitud de pedido"}
        descripcion={
          solcot
            ? "Qué necesitas que te coticen, para qué contrato y para cuándo. No se compra: Abastecimiento consigue tres precios y te avisa."
            : editando
              ? "Los precios no van acá: llegan al cotizar. Lo que se aprueba es la necesidad."
              : "Qué se necesita, para qué contrato y para cuándo. Sin precios: eso viene después, al cotizar."
        }
        abierto
        alCerrar={alCerrar}
        ancho="max-w-5xl"
      >
        <form onSubmit={onSubmit}>
          <Campos>
            <CampoTexto
              etiqueta={solcot ? "N° de SOLCOT" : "N° de solicitud"}
              requerido
              marcador={solcot ? "SOLCOT-MISC-001" : "SOLPED-MISC-001"}
              ayuda="Viene propuesto con el siguiente de la serie del contrato elegido."
              {...f.campo("numero")}
            />

            <CampoSeleccion
              etiqueta="Contrato u Oficina Central"
              requerido
              opciones={opcionesDeContrato(contratos)}
              {...f.campo("contrato_id")}
              alCambiar={cambiarContrato}
            />
            {oficina ? (
              <CampoSeleccion
                etiqueta="Centro de costo"
                requerido
                ayuda="Toda la solicitud va a un solo centro. Se administran en Oficina Central → Categorías y centros."
                opciones={opcionesCentro.length > 0 ? opcionesCentro : [{ id: centro, titulo: "General" }]}
                valor={centro}
                alCambiar={setCentro}
              />
            ) : (
              <SelectorAnexo contratoId={f.datos.contrato_id} valor={f.datos.anexo_id} alCambiar={(v) => f.cambiar("anexo_id", v)} />
            )}

            <CampoTexto
              etiqueta="Solicita"
              requerido
              ayuda="Sale de tu sesión. Es quien firma la solicitud."
              {...f.campo("solicitante_nombre")}
            />

            <CampoTexto
              etiqueta="Cargo"
              marcador="Jefe de Prevención"
              {...f.campo("solicitante_cargo")}
            />

            <CampoTexto etiqueta="Área" marcador="Prevención" {...f.campo("area")} />

            <CampoSeleccion
              etiqueta="Prioridad"
              requerido
              opciones={prioridades}
              {...f.campo("prioridad")}
            />

            <CampoFecha etiqueta="Fecha de emisión" requerido {...f.campo("fecha_emision")} />
            <CampoFecha
              etiqueta="Requerida en obra"
              ayuda="Es lo que convierte la solicitud en un compromiso con una fecha."
              {...f.campo("fecha_requerida")}
            />

            {!oficina && (
              <Ancho>
                <CampoSeleccion
                  etiqueta="Tipo de gasto"
                  requerido
                  opciones={tiposGasto}
                  ayuda="Reembolsable = se le cobra al mandante y no descuenta margen. Es el mismo campo que decide la rentabilidad del contrato."
                  {...f.campo("tipo_gasto")}
                />
              </Ancho>
            )}

            <Ancho>
              <CampoTexto
                etiqueta="Observaciones"
                marcador="Reposición por rotura en turno B"
                {...f.campo("observaciones")}
              />
            </Ancho>
          </Campos>

          {/* ── Lo que se pide ─────────────────────────────────────────────── */}
          <section className="border-t border-mist px-6 py-6">
            <div className="mb-4 flex items-center justify-between gap-4">
              <div>
                <h3 className="font-display text-base font-semibold text-ink">Lo que se pide</h3>
                {sinCategoria > 0 && (
                  <p className="mt-1 text-xs text-alerta">
                    {sinCategoria} {sinCategoria === 1 ? "ítem" : "ítems"} sin categoría:{" "}
                    {oficina
                      ? "ese gasto va a quedar en «Compras» de Oficina Central."
                      : "ese gasto no va a aparecer en el análisis de rentabilidad."}
                  </p>
                )}
              </div>
              <div className="flex shrink-0 flex-wrap justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPegando((p) => !p)}
                  aria-expanded={pegando}
                  className="inline-flex items-center gap-1.5 rounded-full border border-cyan px-4 py-2 text-sm font-semibold text-cyan-deep transition-colors hover:bg-cyan/5"
                >
                  Pegar listado
                </button>
                <button
                  type="button"
                  onClick={() => setLineas((ls) => [...ls, lineaVacia(ls.length)])}
                  className="inline-flex items-center gap-1.5 rounded-full border border-mist-deep px-4 py-2 text-sm font-semibold text-ink-soft transition-colors hover:border-ink hover:text-ink"
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
                    <path d="M12 5v14M5 12h14" strokeLinecap="round" />
                  </svg>
                  Agregar ítem
                </button>
              </div>
            </div>

            {pegando && (
              <PanelListadoSolicitud
                texto={textoPegado}
                setTexto={setTextoPegado}
                items={leidos}
                listaCargada={materiales !== null}
                alAgregar={() => agregarLeidos(leidos)}
                alCerrar={() => {
                  setTextoPegado("");
                  setPegando(false);
                }}
              />
            )}

            <div className="overflow-x-auto">
              <table className="lineas-movil w-full md:min-w-[46rem] border-collapse text-sm">
                <thead>
                  <tr className="border-b border-mist text-left text-xs font-semibold uppercase tracking-[0.1em] text-ink-soft">
                    <th className="w-8 py-2 pr-3">N°</th>
                    <th className="py-2 pr-3">Descripción</th>
                    <th className="w-40 py-2 pr-3">Categoría</th>
                    <th className="w-20 py-2 pr-3">UM</th>
                    <th className="w-24 py-2 pr-3 text-right">Cantidad</th>
                    <th className="w-48 py-2 pr-3">Observación</th>
                    <th className="w-10 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {lineas.map((l, i) => (
                    <tr key={l.id} className="border-b border-mist last:border-0">
                      <td data-label="N°" className="py-2 pr-3 tabular-nums text-ink-soft">{i + 1}</td>
                      <td data-label="Descripción" data-ancho className="py-2 pr-3">
                        {/* Autocompleta con el catálogo. Al elegir uno queda
                            enlazado, y con eso la solicitud de cotización sale
                            con el nombre técnico que el proveedor entiende. */}
                        <CampoConPagnol
                          ariaLabel="Descripción"
                          list="catalogo-articulos"
                          valor={l.descripcion}
                          alCambiar={(v) => {
                            // Escribir a mano suelta la referencia a Pagnol: ya no es ese material.
                            cambiar(l.id, "pagnol_material_id", "");
                            elegirArticulo(l.id, v);
                          }}
                          alElegir={(m) =>
                            setLineas((ls) =>
                              ls.map((x) =>
                                x.id === l.id
                                  ? { ...x, articulo_id: "", descripcion: m.nombre, unidad: unidadDesdePagnol(m.unidad_medida), pagnol_material_id: m.id, pagnol_codigo: m.codigo }
                                  : x,
                              ),
                            )
                          }
                          enlazado={l.pagnol_material_id ? l.pagnol_codigo || "enlazado" : null}
                          onPaste={alPegarEnCelda}
                          sugerencias
                          placeholder="Cinta aisladora color rojo"
                          className={claseCelda}
                        />
                        {l.articulo_id && (
                          <span className="mt-1 block text-xs text-ink-soft">
                            {l.articulo_id}
                            {articulosPorId.get(l.articulo_id)?.nombreTecnico
                              ? ` · se pide como «${articulosPorId.get(l.articulo_id)?.nombreTecnico}»`
                              : " · sin nombre técnico todavía"}
                          </span>
                        )}
                      </td>
                      <td data-label="Categoría" className="py-2 pr-3">
                        <select
                          value={l.categoria_id}
                          onChange={(e) => cambiar(l.id, "categoria_id", e.target.value)}
                          className={claseCelda}
                        >
                          {opcionesCategoria.map((o) => (
                            <option key={o.id} value={o.id}>
                              {o.titulo}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td data-label="UM" className="py-2 pr-3">
                        <input
                          value={l.unidad}
                          onChange={(e) => cambiar(l.id, "unidad", e.target.value)}
                          className={claseCelda}
                        />
                      </td>
                      <td data-label="Cantidad" className="py-2 pr-3">
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={l.cantidad}
                          onChange={(e) => cambiar(l.id, "cantidad", Number(e.target.value) || 0)}
                          className={`${claseCelda} text-right tabular-nums`}
                        />
                      </td>
                      <td data-label="Observación" className="py-2 pr-3">
                        <input
                          value={l.observacion}
                          onChange={(e) => cambiar(l.id, "observacion", e.target.value)}
                          placeholder="Reposición por rotura"
                          className={claseCelda}
                        />
                      </td>
                      <td data-acciones className="py-2 text-right">
                        <button
                          type="button"
                          onClick={() => quitar(l)}
                          aria-label={`Quitar ítem ${i + 1}`}
                          className="rounded-lg p-1.5 text-ink-soft transition-colors hover:bg-mist hover:text-peligro"
                        >
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                            <path d="M5 7h14M10 7V5h4v2M6.5 7l.8 12h9.4l.8-12" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                        </button>
                      </td>
                    </tr>
                  ))}
                  {lineas.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-ink-soft">
                        Agrega el primer ítem.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* La lista que alimenta el autocompletado de cada línea. Va una sola
            vez: son los mismos artículos para todas. */}
        <datalist id="catalogo-articulos">
          {articulos
            .filter((a) => a.activo)
            .map((a) => (
              <option key={a.id} value={etiquetaDe(a)} />
            ))}
        </datalist>

        <Pie
            extra={<SeccionRespaldos respaldos={respaldos} />}
            error={f.error}
            guardando={f.guardando}
            alCancelar={alCerrar}
            alEliminar={editando ? borrado.abrir : undefined}
            textoGuardar={editando ? "Guardar cambios" : solcot ? "Crear SOLCOT" : "Crear solicitud"}
          />
        </form>
      </Dialogo>

      <Confirmacion
        abierto={borrado.confirmando}
        titulo="Eliminar solicitud"
        detalle={`Se va a eliminar ${solped?.numero} con todos sus ítems. Si ya tiene compras asociadas, márcala como anulada en vez de borrarla.`}
        error={borrado.error}
        procesando={borrado.borrando}
        alCancelar={borrado.cerrar}
        alConfirmar={borrado.confirmar}
      />
    </>
  );
}
