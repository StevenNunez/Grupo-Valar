import type { Metadata } from "next";
import { VistaArriendos } from "@/components/vistas/VistaArriendos";

export const metadata: Metadata = { title: "Arriendos" };

export default function Pagina() {
  return <VistaArriendos />;
}
