import { redirect } from "next/navigation";

/** Un contrato con el plazo cumplido sigue entre los vigentes hasta que se cierra: los enlaces viejos caen ahí. */
export default function Pagina() {
  redirect("/control-de-gestion/contratos/vigentes/");
}
