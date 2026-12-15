"use client";

import { SeccionRespaldos, useRespaldos } from "@/components/ui/Respaldos";
import { useState } from "react";
import Link from "next/link";
import { useConsulta } from "@/lib/consulta";
import { cuentasDeProveedores } from "@/lib/cuentas-de-proveedor";
import { usePuede } from "@/lib/sesion";
import { BuscadorProveedorPagnol } from "../ui/BuscadorProveedorPagnol";
import type { ProveedorPagnol } from "@/lib/pagnol/tipos";
import {
  Ancho,
  CampoSeleccion,
  CampoTexto,
  Campos,
  Confirmacion,
  Dialogo,
  Pie,
  useBorrado,
  useFormulario,
} from "../ui/Formulario";
import { actualizar, crear } from "@/lib/crud";
import {
  antesDeCrearProveedor,
  condicionDeProveedor,
  diasDeCondicion,
  estadosProveedor,
  formatearRut,
  normalizarRut,
  opcionesCondicionPago,
  rutValido,
  siguienteIdProveedor,
  type EstadoProveedor,
  type Proveedor,
} from "@/lib/abastecimiento";

type Borrador = {
  id: string;
  rut: string;
  razon_social: string;
  nombre_fantasia: string;
  giro: string;
  direccion: string;
  comuna: string;
  ciudad: string;
  contacto: string;
  correo: string;
  correo_pago: string;
  telefono: string;
  condicion_pago: string;
  dias_credito: number;
  rubros: string;
  estado: EstadoProveedor;
  observaciones: string;
  /** El mismo proveedor en Pagnol. Solo la referencia (contrato con Pagnol). */
  pagnol_proveedor_id: string;
};

function borradorDe(p: Proveedor | null, todos: { id: string }[]): Borrador {
  if (!p) {
    return {
      id: siguienteIdProveedor(todos),
      rut: "",
      razon_social: "",
      nombre_fantasia: "",
      giro: "",
      direccion: "",
      comuna: "",
      ciudad: "Antofagasta",
      contacto: "",
      correo: "",
      correo_pago: "",
      telefono: "",
      condicion_pago: "30 días",
      dias_credito: 30,
      rubros: "",
      estado: "activo",
      observaciones: "",
      pagnol_proveedor_id: "",
    };
  }
  return {
    id: p.id,
    rut: p.rut ? formatearRut(p.rut) : "",
    razon_social: p.razonSocial,
    nombre_fantasia: p.nombreFantasia ?? "",
    giro: p.giro ?? "",
    direccion: p.direccion ?? "",
    comuna: p.comuna ?? "",
    ciudad: p.ciudad ?? "",
    contacto: p.contacto ?? "",
    correo: p.correo ?? "",
    correo_pago: p.correoPago ?? "",
    telefono: p.telefono ?? "",
    condicion_pago: p.condicionPago,
    dias_credito: p.diasCredito,
    rubros: p.rubros.join(", "),
    estado: p.estado,
    observaciones: p.observaciones ?? "",
    pagnol_proveedor_id: p.pagnolProveedorId ?? "",
  };
}

/**
 * La cuenta con que se le paga: no se escribe en la ficha, se muestra desde el
 * registro de Cuentas bancarias (una sola fuente, donde cada cuenta se confirma).
 * Lo que antes se escribía acá se pasó a ese registro el 14-12-2026.
 */
function CuentaParaPagos({ proveedorId }: { proveedorId: string | null }) {
  const vePagos = usePuede("pagos.ver");
  const { estado } = useConsulta(cuentasDeProveedores);
  const enlace = (
    <Link href="/abastecimiento/pagos/cuentas-bancarias/" className="font-semibold text-cyan-deep hover:underline">
      Cuentas bancarias →
    </Link>
  );
  let texto: React.ReactNode;
  if (!proveedorId) texto = <>La cuenta se agrega en {enlace} una vez creado el proveedor, y se confirma ahí.</>;
  else if (!vePagos) texto = "La cuenta para pagarle la maneja Pagos, en Cuentas bancarias.";
  else if (estado.estado !== "listo") texto = estado.estado === "error" ? estado.mensaje : "Cargando la cuenta…";
  else {
    const c = estado.datos?.get(proveedorId);
    texto = c ? (
      <>
        <span className="font-semibold text-ink">{c.nombreBanco} · {c.numero}</span> a nombre de {c.titularNombre}
        {c.estado === "confirmada" ? " · confirmada" : <span className="font-semibold text-alerta"> · por confirmar</span>}.
        {" "}Para cambiarla, agrega la nueva en {enlace}
      </>
    ) : <>Sin cuenta registrada. Agrégala en {enlace}</>;
  }
  return (
    <div className="rounded-xl border border-mist-deep bg-mist/30 px-4 py-3 text-sm text-ink-soft">
      <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-soft">Cuenta para pagos</p>
      <p>{texto}</p>
    </div>
  );
}

export function FormularioProveedor({
  proveedor,
  proveedores,
  alCerrar,
  alGuardado,
}: {
  proveedor: Proveedor | null;
  /** Basta con los códigos: es para proponer el siguiente PRV. */
  proveedores: { id: string }[];
  alCerrar: () => void;
  /** Con el código con que quedó, para seleccionarlo donde se pidió (una compra). */
  alGuardado: (id?: string) => void;
}) {
  const f = useFormulario<Borrador>(borradorDe(proveedor, proveedores));
  const editando = proveedor !== null;
  // El nombre con que se enlazó en esta edición; si ya venía enlazado, basta con saberlo.
  const [nombrePagnol, setNombrePagnol] = useState<string | null>(null);

  /* Lo que Pagnol tiene se copia; lo que no (el plazo) se completa acá.
     No se pisa lo que ya estaba escrito con un vacío de Pagnol. */
  function elegirDePagnol(p: ProveedorPagnol) {
    setNombrePagnol(p.razon_social);
    f.setDatos((d) => ({
      ...d,
      pagnol_proveedor_id: p.id,
      razon_social: p.razon_social || d.razon_social,
      rut: p.rut ? formatearRut(p.rut) : d.rut,
      nombre_fantasia: p.nombre_fantasia ?? d.nombre_fantasia,
      correo: p.email ?? d.correo,
      telefono: p.telefono ?? d.telefono,
    }));
  }
  const borrado = useBorrado("proveedores", proveedor?.id, () => {
    alGuardado();
    alCerrar();
  });

  const rutEscrito = f.datos.rut.trim();
  // Se avisa al escribir, no al guardar: un dígito verificador malo se corrige
  // en el momento, y después nadie sabe cuál era el RUT bueno.
  const avisoRut =
    rutEscrito.length > 3 && !rutValido(rutEscrito)
      ? "El dígito verificador no calza. Revísalo antes de guardar."
      : undefined;

  const respaldos = useRespaldos("proveedores", editando ? proveedor.id : null);
  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    // Banco y cuenta ya no se guardan en la ficha (ver CuentaParaPagos): lo viejo queda como estaba.
    const { id, rubros, ...campos } = f.datos;

    const fila = {
      ...campos,
      rut: normalizarRut(campos.rut) || null,
      nombre_fantasia: campos.nombre_fantasia.trim() || null,
      giro: campos.giro.trim() || null,
      direccion: campos.direccion.trim() || null,
      comuna: campos.comuna.trim() || null,
      ciudad: campos.ciudad.trim() || null,
      contacto: campos.contacto.trim() || null,
      correo: campos.correo.trim() || null,
      correo_pago: campos.correo_pago.trim() || null,
      telefono: campos.telefono.trim() || null,
      observaciones: campos.observaciones.trim() || null,
      pagnol_proveedor_id: campos.pagnol_proveedor_id || null,
      // "Ferretería, EPP, aceros" → tres rubros. Se escribe con comas porque es
      // como los dicta cualquiera, y se guarda como lista para poder filtrar.
      rubros: rubros
        .split(",")
        .map((r) => r.trim())
        .filter(Boolean),
    };

    let creado = id.trim();
    f.enviar(
      async () => {
        if (editando) return actualizar("proveedores", proveedor.id, fila);
        /* El código y el RUT se revisan contra la base al guardar, no contra
           la lista con que se abrió el formulario: esa puede estar atrasada. */
        const antes = await antesDeCrearProveedor(fila.rut);
        if (antes.mismoRut) {
          throw new Error(
            `Ese RUT ya está registrado como ${antes.mismoRut.razonSocial} (${antes.mismoRut.id}). Búscalo en la lista de proveedores en vez de crearlo de nuevo.`,
          );
        }
        // Si el código propuesto ya se usó mientras tanto, se toma el siguiente libre.
        const propuesto = siguienteIdProveedor(proveedores);
        if (!creado || creado === propuesto) creado = antes.id;
        await crear("proveedores", { ...fila, id: creado });
      },
      () => {
        if (!editando) void respaldos.subirA(creado);
        alGuardado(editando ? proveedor.id : creado);
        alCerrar();
      },
    );
  }

  return (
    <>
      <Dialogo
        titulo={editando ? "Editar proveedor" : "Nuevo proveedor"}
        descripcion={
          editando
            ? `${proveedor.razonSocial} · cada cambio queda registrado con tu nombre y la hora.`
            : "El RUT es la identidad del proveedor: el nombre cambia, el RUT no. De acá sale el gasto por proveedor."
        }
        abierto
        alCerrar={alCerrar}
      >
        <form onSubmit={onSubmit}>
          <Campos>
            <Ancho>
              <BuscadorProveedorPagnol
                enlazado={f.datos.pagnol_proveedor_id ? (nombrePagnol ?? f.datos.razon_social) : null}
                alElegir={elegirDePagnol}
                alSoltar={() => {
                  setNombrePagnol(null);
                  f.cambiar("pagnol_proveedor_id", "");
                }}
              />
            </Ancho>

            <CampoTexto
              etiqueta="RUT"
              marcador="77.256.185-7"
        ayuda={
                avisoRut ??
                "Se guarda sin puntos. Puede quedar vacío mientras la ficha esté por completar."
              }
              {...f.campo("rut")}
            />

            <CampoSeleccion
              etiqueta="Estado"
              requerido
              opciones={estadosProveedor}
              ayuda="«Por completar» es el que se creó al vuelo y le faltan datos."
              {...f.campo("estado")}
            />

            <Ancho>
              <CampoTexto
                etiqueta="Razón social"
                requerido
                marcador="Comercial Ferretera del Norte SpA"
                {...f.campo("razon_social")}
              />
            </Ancho>

            <CampoTexto
              etiqueta="Nombre de fantasía"
              marcador="Ferretería del Norte"
              {...f.campo("nombre_fantasia")}
            />

            <CampoTexto etiqueta="Giro" marcador="Venta de materiales" {...f.campo("giro")} />

            <Ancho>
              <CampoTexto
                etiqueta="Rubros"
                marcador="Ferretería, EPP, aceros"
                ayuda="Separados por coma. Sirven para saber a quién pedirle cotización."
                {...f.campo("rubros")}
              />
            </Ancho>

            <CampoTexto etiqueta="Contacto" marcador="Marcela Rojas" {...f.campo("contacto")} />
            <CampoTexto
              etiqueta="Correo"
              marcador="ventas@ferreteria.cl"
              {...f.campo("correo")}
            />
            <CampoTexto
              etiqueta="Correo de facturación"
              marcador="cobranza@ferreteria.cl"
              ayuda="A dónde se manda la OC y de dónde llega la factura, si no es el de ventas."
              {...f.campo("correo_pago")}
            />

            <CampoTexto etiqueta="Teléfono" marcador="+56 55 245 1234" {...f.campo("telefono")} />
            <CampoTexto
              etiqueta="Dirección"
              marcador="Av. Pedro Aguirre Cerda 1234"
              {...f.campo("direccion")}
            />
            <CampoTexto etiqueta="Comuna" marcador="Antofagasta" {...f.campo("comuna")} />
            <CampoTexto etiqueta="Ciudad" marcador="Antofagasta" {...f.campo("ciudad")} />

            {/* Un solo control para las dos columnas: los días son con los que
                se calcula el vencimiento y el texto es lo que se imprime en la
                orden. Editándolos por separado se podían contradecir. */}
            <Ancho>
              <CampoSeleccion
                etiqueta="Condición de pago"
                requerido
                opciones={opcionesCondicionPago}
                ayuda="Con esto se calcula el vencimiento de cada factura de este proveedor, y es lo que sale impreso en sus órdenes de compra."
                valor={condicionDeProveedor({
                  condicionPago: f.datos.condicion_pago,
                  diasCredito: f.datos.dias_credito,
                })}
                alCambiar={(v) => {
                  f.cambiar("condicion_pago", v);
                  f.cambiar("dias_credito", diasDeCondicion(v));
                }}
              />
            </Ancho>

            <Ancho>
              <CuentaParaPagos proveedorId={editando ? proveedor.id : null} />
            </Ancho>

            <Ancho>
              <CampoTexto
                etiqueta="Observaciones"
                marcador="Despacha a faena sin costo sobre $200.000"
                {...f.campo("observaciones")}
              />
            </Ancho>
          </Campos>

          <Pie
            extra={<SeccionRespaldos respaldos={respaldos} />}
            error={f.error}
            guardando={f.guardando}
            alCancelar={alCerrar}
            alEliminar={editando ? borrado.abrir : undefined}
            textoGuardar={editando ? "Guardar cambios" : "Crear proveedor"}
          />
        </form>
      </Dialogo>

      <Confirmacion
        abierto={borrado.confirmando}
        titulo="Eliminar proveedor"
        detalle={`Se va a eliminar ${proveedor?.razonSocial}. Si tiene órdenes o facturas asociadas, la base no lo va a permitir: en ese caso márcalo como inactivo.`}
        error={borrado.error}
        procesando={borrado.borrando}
        alCancelar={borrado.cerrar}
        alConfirmar={borrado.confirmar}
      />
    </>
  );
}
