import type { Metadata } from "next";
import { VistaFondos } from "@/components/vistas/VistaFondos";

export const metadata: Metadata = { title: "Cajas chicas y rendiciones" };

export default function Pagina() {
  return <VistaFondos />;
}
