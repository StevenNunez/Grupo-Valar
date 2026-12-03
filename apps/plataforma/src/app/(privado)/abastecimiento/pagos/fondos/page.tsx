import type { Metadata } from "next";
import { VistaFondos } from "@/components/vistas/VistaFondos";

export const metadata: Metadata = { title: "Fondos por rendir" };

export default function Pagina() {
  return <VistaFondos />;
}
