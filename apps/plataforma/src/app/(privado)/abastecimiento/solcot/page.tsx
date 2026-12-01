import type { Metadata } from "next";
import { VistaSolped } from "@/components/vistas/VistaSolped";

export const metadata: Metadata = { title: "Solicitudes de cotización" };

/** SOLCOT: la misma pantalla que las SOLPED, para lo que solo pide precios (0132). */
export default function Pagina() {
  return <VistaSolped tipo="solcot" />;
}
