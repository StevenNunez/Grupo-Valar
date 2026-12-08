import type { Metadata } from "next";
import { VistaVehiculos } from "@/components/vistas/VistaVehiculos";

export const metadata: Metadata = { title: "Vehículos" };

export default function Pagina() {
  return <VistaVehiculos />;
}
