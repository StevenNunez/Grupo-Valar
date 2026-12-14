import type { Metadata } from "next";
import { VistaContratos } from "@/components/vistas/VistaContratos";

export const metadata: Metadata = { title: "Contratos terminados por cerrar" };

export default function Pagina() {
  return <VistaContratos vista="por-cerrar" />;
}
