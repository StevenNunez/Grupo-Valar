"use client";

import Link from "next/link";
import type { partesDelConsumo } from "@/lib/cifras";
import { useFiltro } from "@/lib/vista-guardada";

/**
 * De una cifra del Dashboard a lo que la compone: abre Egresos con ese contrato,
 * ese gasto y ese período ya puestos. Son los mismos filtros de esas pantallas,
 * así que al llegar se ven elegidos y se pueden cambiar.
 */
export function VerGasto({
  unidadId,
  parte,
  mes = null,
  children,
}: {
  unidadId: string;
  parte: (typeof partesDelConsumo)[number]["id"];
  /** Nulo = todos los meses. */
  mes?: string | null;
  children: React.ReactNode;
}) {
  const personal = parte === "recursosHumanos";
  const pantalla = personal ? "personal" : "egresos-terceros";
  const [, ponerMes] = useFiltro<string | null>(`${pantalla}:mes`, null);
  const [, ponerContrato] = useFiltro(`${pantalla}:contrato`, "todos");
  const [, ponerEstatus] = useFiltro(personal ? "personal:estatus" : "egresos-terceros:estado", "todos");
  const [, ponerGasto] = useFiltro<string>("egresos-terceros:gasto", "todo");

  return (
    <Link
      href={`/control-de-gestion/egresos/${personal ? "personal" : "terceros"}/`}
      onClick={() => {
        ponerMes(mes ?? "todos");
        ponerContrato(unidadId);
        ponerEstatus("todos");
        if (!personal) ponerGasto(parte);
      }}
      title="Ver qué lo compone"
      className="font-semibold text-cyan-deep underline-offset-2 hover:underline"
    >
      {children}
      <span aria-hidden="true"> →</span>
    </Link>
  );
}
