// Tipos de la app. Los de búsqueda se comparten con las Edge Functions.
export type { Condicion, FiltroCondicion, Grupo, Oferta, ResultadoBusqueda } from "../../../supabase/functions/_shared/tipos.ts";
import type { Condicion, FiltroCondicion, Grupo, Oferta, ResultadoBusqueda } from "../../../supabase/functions/_shared/tipos.ts";
export type { CandidatoCanasta, ResultadoCanasta, UnidadCanasta } from "../../../supabase/functions/_shared/canasta.ts";
import type { CandidatoCanasta, ResultadoCanasta, UnidadCanasta } from "../../../supabase/functions/_shared/canasta.ts";

export interface PuntoHistorial {
  t: number; // epoch ms
  precio: number; // precio final
  disponible: boolean;
}

export interface OfertaVigilada {
  id: string;
  clave: string; // "conector:idExterno", para descartarla sin que vuelva a aparecer
  descubierta: boolean; // la encontró la app sola (seguir modelo)
  tienda: string;
  titulo: string;
  url: string;
  vendedor: string | null;
  condicion: Condicion;
  precioFinal: number;
  envio: number | null;
  disponible: boolean;
  revisadaEn: string;
  historial: PuntoHistorial[];
}

export interface Vigilado {
  id: string;
  nombre: string;
  imagen: string | null;
  precioObjetivo: number;
  seguirModelo: boolean;
  ofertas: OfertaVigilada[];
  ultimaRevision: string | null;
}

/** Contra qué se mide la bajada en el censo. */
export type BaseCenso = "mediana" | "anterior" | "normal";
/** Contra qué se mide la bajada en la pestaña Ofertas:
 *  real     = mediana de los precios que registramos (solo productos con 7+ días)
 *  anterior = precio antes del último cambio que vimos
 *  normal   = precio tachado que declara la tienda */
export type ModoCenso = "real" | "anterior" | "normal";

export interface AreaCenso {
  id: string; // "homecenter:electricidad"
  conector: string;
  tienda: string;
  nombre: string;
  nProductos: number;
  truncada: boolean;
  ultimaPasada: string | null;
  interesa: boolean; // el usuario la eligió
}

export interface OfertaCenso {
  id: number;
  tienda: string;
  titulo: string;
  marca: string | null;
  url: string;
  imagen: string | null;
  areas: string[];
  precio: number;
  referencia: number;
  base: BaseCenso;
  bajada: number; // 0,15 = bajó 15 %
  precios30d: number[];
}

/** Seguimiento de un producto del censo: desde cuándo se vigila y sus cambios de precio. */
export interface SeguimientoCenso {
  primerVisto: string; // ISO
  vistoEn: string; // última lectura
  cambios: { dia: string; precio: number }[]; // un punto por cada cambio de precio, del más viejo al más nuevo
}

/** Un producto de una cadena guardado como equivalente (o descartado) de un producto de la canasta. */
export interface CandidatoGuardado {
  id: string;
  tienda: string;
  titulo: string;
  url: string;
  imagen: string | null;
  marca: string | null;
  tamano: number; // en la unidad del producto
  precio: number;
  precioAntes: number | null;
  precioUnidad: number;
  disponible: boolean;
  elegido: boolean;
  descubierto: boolean;
  revisadoEn: string;
}

export interface ItemCanasta {
  id: string;
  nombre: string;
  consulta: string;
  unidad: UnidadCanasta;
  cantidad: number;
  candidatos: CandidatoGuardado[];
}

export interface PreferenciasCanasta {
  ahorroMinimo: number;
  ciudad: string;
}
export interface AlertaPrecio {
  id: number;
  tipo: "objetivo" | "bajada" | "vuelve_stock" | "prueba";
  titulo: string;
  cuerpo: string;
  url: string | null;
  creadaEn: string;
  leida: boolean;
}

/** Estado de las notificaciones en este navegador/celular. */
export type EstadoNotificaciones = "no-soportado" | "bloqueadas" | "inactivas" | "activas";

export interface Api {
  modo: "supabase" | "demo";
  usuario(): Promise<{ email: string } | null>;
  entrar(email: string, clave: string, crear: boolean): Promise<void>;
  salir(): Promise<void>;
  buscar(consulta: string, filtro: FiltroCondicion): Promise<ResultadoBusqueda>;
  recientes(): Promise<string[]>;
  rastrear(grupo: Grupo, ofertas: Oferta[], precioObjetivo: number, consulta: string, filtro: FiltroCondicion): Promise<void>;
  vigilados(): Promise<Vigilado[]>;
  cambiarObjetivo(id: string, precio: number): Promise<void>;
  dejarDeRastrear(id: string): Promise<void>;
  cambiarSeguimiento(id: string, seguir: boolean): Promise<void>;
  /** Quita una oferta y la recuerda como descartada para que "seguir modelo" no la vuelva a sumar. */
  quitarOferta(vigiladoId: string, oferta: OfertaVigilada): Promise<void>;
  revisarAhora(): Promise<{ revisadas: number; cambiaron: number }>;
  areasCenso(): Promise<AreaCenso[]>;
  cambiarInteres(areaId: string, interesa: boolean): Promise<void>;
  /** `texto` busca entre todos los productos de las áreas (no solo los 200 primeros). */
  ofertasCenso(o: { areas: string[]; umbral: number; base: ModoCenso; texto?: string }): Promise<OfertaCenso[]>;
  seguimientoCenso(id: number): Promise<SeguimientoCenso>;
  // Canasta familiar
  buscarCanasta(consulta: string, unidad?: UnidadCanasta): Promise<ResultadoCanasta>;
  canasta(): Promise<ItemCanasta[]>;
  /** Guarda el producto con los equivalentes aceptados; los no aceptados quedan como descartados. */
  agregarCanasta(o: {
    nombre: string;
    consulta: string;
    unidad: UnidadCanasta;
    cantidad: number;
    aceptados: CandidatoCanasta[];
    descartados: CandidatoCanasta[];
  }): Promise<void>;
  cambiarCantidad(itemId: string, cantidad: number): Promise<void>;
  elegirCandidato(candidatoId: string, elegido: boolean): Promise<void>;
  quitarDeCanasta(itemId: string): Promise<void>;
  revisarCanasta(): Promise<{ revisados: number; cambiaron: number; descubiertos: number }>;
  preferenciasCanasta(): Promise<PreferenciasCanasta>;
  guardarPreferenciasCanasta(p: PreferenciasCanasta): Promise<void>;
  alertas(): Promise<AlertaPrecio[]>;
  marcarLeidas(): Promise<void>;
  notificaciones(): Promise<EstadoNotificaciones>;
  /** Pide permiso, suscribe el navegador (Web Push) y guarda la suscripción. */
  activarNotificaciones(): Promise<EstadoNotificaciones>;
  /** Crea una alerta de prueba y la manda a los celulares de la cuenta. */
  probarNotificacion(): Promise<{ entregas: number }>;
}

export const TIENDA_DE_CONECTOR: Record<string, string> = {
  homecenter: "Homecenter",
  "vtex:exito": "Éxito",
  mercadolibre: "MercadoLibre",
};
