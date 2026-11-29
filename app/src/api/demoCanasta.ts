// MODO DEMO de la canasta: precios reales de D1, Olímpica y Éxito consultados el 29-nov-2026
// (los de huevo, aceite y azúcar son respuestas VTEX grabadas; el resto, anotados ese día),
// pasados por la MISMA función clasificar() de la Edge Function "canasta".
import { clasificar, D1, EXITO_CANASTA, normalizar, OLIMPICA, type TiendaCanasta } from "../../../supabase/functions/_shared/canasta.ts";
import { productoAOfertas } from "../../../supabase/functions/_shared/vtex.ts";
import real from "../../../supabase/functions/_shared/fixtures/vtex_canasta_real.json";
import type { Api, CandidatoCanasta, ItemCanasta, Oferta, PreferenciasCanasta, UnidadCanasta } from "./tipos.ts";

const TIENDAS: Record<string, TiendaCanasta> = { d1: D1, olimpica: OLIMPICA, exito: EXITO_CANASTA };

const of = (t: TiendaCanasta, id: string, titulo: string, precio: number, antes: number | null = null): Oferta => ({
  tienda: t.nombre, conector: `vtex:${t.id}`, idExterno: id, titulo, url: `https://${t.dominio}`, imagen: null,
  condicion: "nueva", vendedor: t.id === "d1" ? "Tiendas D1" : t.nombre, marca: null, modelo: null, idCatalogo: null,
  precio, precioAntes: antes, envio: null, precioFinal: precio, disponible: true, nota: "",
});

const CATALOGO: Oferta[] = [
  ...Object.entries(real as Record<string, unknown[]>).flatMap(([k, ps]) => ps.flatMap((p) => productoAOfertas(p, TIENDAS[k.split(":")[0]]))),
  of(D1, "d-arr1", "Arroz Estándar Albar 2500 G", 8600),
  of(D1, "d-arr2", "Arroz Premium Albar 1000 Grs", 4100),
  of(D1, "d-arr3", "Arroz Diana 500 G", 1990),
  of(OLIMPICA, "o-arr1", "Arroz Diana 5 Kg", 18785),
  of(OLIMPICA, "o-arr2", "Arroz Diana 1 Kg", 4550),
  of(EXITO_CANASTA, "e-arr1", "Arroz DIANA blanco vitamor (5000  gr)", 20466),
  of(EXITO_CANASTA, "e-arr2", "Arroz COMUNEROS blanco premium (5000  gr)", 31000),
  of(D1, "d-lec1", "Leche Entera Pasteurizada Latti 1000 Ml", 3100),
  of(D1, "d-lec2", "Leche Entera Bolsa UHT Latti 900 Ml", 3090),
  of(OLIMPICA, "o-lec1", "Leche Olimpica Entera 800 Ml", 2950),
  of(OLIMPICA, "o-lec2", "Leche Colanta Entera 1 Lt", 4400),
  of(EXITO_CANASTA, "e-lec1", "Leche entera FRESCAMPO larga vida (900  ml)", 3550),
  of(EXITO_CANASTA, "e-lec2", "Leche entera GRANJERA ENTERA (1100  ml)", 4840),
  of(D1, "d-pan1", "Panela Redonda 1000 Grs", 6500),
  of(OLIMPICA, "o-pan1", "Panela Olimpica 900 G", 5032, 6290),
  of(OLIMPICA, "o-pan2", "PANELA OLIMPICA PASTILLA 2kg", 15360, 19200),
  of(EXITO_CANASTA, "e-pan1", "Panela Pastilla PANELA TRADICIÓN DEL CAMPO 1000  gr", 8880),
  of(OLIMPICA, "o-len1", "Lenteja Olimpica 1 Kg", 3800),
  of(OLIMPICA, "o-len2", "Lenteja Olimpica 500 G", 1950),
  of(EXITO_CANASTA, "e-len1", "Snack ESNATOS lentejas naturales (35  gr)", 3416, 4270),
  of(D1, "d-caf1", "Café Tostado/Molido Viejo Molino 500 Grs", 19450),
  of(OLIMPICA, "o-caf1", "Café Olimpica Molido 400 G", 15990),
  of(OLIMPICA, "o-caf2", "Café Cordoba Molido 500 G", 26700),
  of(EXITO_CANASTA, "e-caf1", "Café DORIGENN molido (340  gr)", 38930, 45800),
];

/** Simula la búsqueda de las tiendas: productos cuyo nombre trae todas las palabras. */
function buscarDemo(consulta: string, unidad?: UnidadCanasta) {
  const q = normalizar(consulta).split(/\s+/).filter((w) => w.length > 1).map((w) => w.replace(/(es|s)$/, ""));
  const ofertas = CATALOGO.filter((o) => q.every((w) => normalizar(o.titulo).includes(w)));
  return clasificar(ofertas, consulta, { unidad });
}

const CLAVE = "rastreaycompra-demo-canasta-v1";
interface Estado { items: ItemCanasta[]; prefs: PreferenciasCanasta }
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

function guardado(c: CandidatoCanasta, elegido: boolean, i: number) {
  return {
    id: `${c.conector}:${c.idExterno}:${i}`, tienda: c.tienda, titulo: c.titulo, url: c.url, imagen: c.imagen, marca: c.marca,
    tamano: c.tamano!, precio: c.precio, precioAntes: c.precioAntes, precioUnidad: c.precioUnidad!, disponible: c.disponible,
    elegido, descubierto: false, revisadoEn: new Date().toISOString(),
  };
}
function itemDemo(nombre: string, consulta: string, cantidad: number, n: number): ItemCanasta {
  const { unidad, candidatos } = buscarDemo(consulta);
  return {
    id: `demo-${n}`, nombre, consulta, unidad, cantidad,
    candidatos: candidatos.filter((c) => !c.ruido).map((c, i) => guardado(c, true, n * 100 + i)),
  };
}
const inicial = (): Estado => ({
  prefs: { ahorroMinimo: 10000, ciudad: "Valledupar" },
  items: [
    itemDemo("Huevo AA", "huevo aa", 30, 1),
    itemDemo("Arroz blanco", "arroz", 5, 2),
    itemDemo("Aceite de girasol", "aceite girasol", 2, 3),
    itemDemo("Leche entera", "leche entera", 12, 4),
    itemDemo("Azúcar", "azúcar", 2, 5),
    itemDemo("Panela", "panela", 2, 6),
    itemDemo("Lenteja", "lenteja", 1, 7),
    itemDemo("Café molido", "café molido", 0.5, 8),
  ],
});
let estado: Estado = (() => {
  try {
    return JSON.parse(localStorage.getItem(CLAVE) ?? "") as Estado;
  } catch {
    return inicial();
  }
})();
const guardar = () => {
  try {
    localStorage.setItem(CLAVE, JSON.stringify(estado));
  } catch { /* modo privado */ }
};

type ApiCanasta = Pick<
  Api,
  | "buscarCanasta" | "canasta" | "agregarCanasta" | "cambiarCantidad" | "elegirCandidato" | "quitarDeCanasta"
  | "revisarCanasta" | "preferenciasCanasta" | "guardarPreferenciasCanasta"
>;

export const apiCanastaDemo: ApiCanasta = {
  async buscarCanasta(consulta, unidad) {
    await espera(400);
    const { unidad: u, candidatos } = buscarDemo(consulta, unidad);
    return { consulta, unidad: u, candidatos, errores: [] };
  },
  async canasta() {
    return estado.items;
  },
  async agregarCanasta({ nombre, consulta, unidad, cantidad, aceptados, descartados }) {
    const n = Date.now();
    estado.items = [...estado.items, {
      id: `demo-${n}`, nombre, consulta, unidad, cantidad,
      candidatos: [
        ...aceptados.map((c, i) => guardado(c, true, n + i)),
        ...descartados.filter((c) => c.tamano).map((c, i) => guardado(c, false, n + 500 + i)),
      ],
    }];
    guardar();
  },
  async cambiarCantidad(itemId, cantidad) {
    estado.items = estado.items.map((i) => (i.id === itemId ? { ...i, cantidad } : i));
    guardar();
  },
  async elegirCandidato(candidatoId, elegido) {
    estado.items = estado.items.map((i) => ({
      ...i, candidatos: i.candidatos.map((c) => (c.id === candidatoId ? { ...c, elegido } : c)),
    }));
    guardar();
  },
  async quitarDeCanasta(itemId) {
    estado.items = estado.items.filter((i) => i.id !== itemId);
    guardar();
  },
  async revisarCanasta() {
    await espera(600);
    return { revisados: estado.items.reduce((n, i) => n + i.candidatos.length, 0), cambiaron: 0, descubiertos: 0 };
  },
  async preferenciasCanasta() {
    return estado.prefs;
  },
  async guardarPreferenciasCanasta(p) {
    estado.prefs = p;
    guardar();
  },
};

export function reiniciarCanastaDemo() {
  estado = inicial();
  guardar();
}
