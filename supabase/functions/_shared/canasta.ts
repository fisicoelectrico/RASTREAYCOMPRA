// Canasta familiar: compara productos equivalentes (cualquier marca) entre cadenas
// de supermercado, siempre por unidad (kilo, litro, unidad, metro) y no por paquete.
//
// Este archivo no hace red ni base de datos: recibe ofertas de los conectores VTEX
// y decide (1) cuánto trae cada paquete, (2) a qué precio sale la unidad y
// (3) cuáles parecen otra cosa (ruido), para que el usuario elija los equivalentes.
// Lo usan la Edge Function "canasta" y las pruebas.

import type { Oferta } from "./tipos.ts";
import type { TiendaVtex } from "./vtex.ts";

// ---------------------------------------------------------------------------
// Cadenas de la canasta. Las tres montan su tienda en VTEX (mismo conector).
// ARA no tiene tienda en línea: queda en espera (decisión de Fredy, 2026-11-29).
// ---------------------------------------------------------------------------
export interface TiendaCanasta extends TiendaVtex {
  /** Vendedor propio de la cadena. Lo demás es marketplace y no cuenta como precio de la cadena. */
  vendedorPropio: RegExp | null;
}
export const D1: TiendaCanasta = {
  id: "d1",
  nombre: "D1",
  dominio: "domicilios.tiendasd1.com",
  vendedorPropio: null, // sin marketplace
};
export const OLIMPICA: TiendaCanasta = {
  id: "olimpica",
  nombre: "Olímpica",
  dominio: "www.olimpica.com",
  vendedorPropio: /ol[ií]mpica/i,
};
export const EXITO_CANASTA: TiendaCanasta = {
  id: "exito",
  nombre: "Éxito",
  dominio: "www.exito.com",
  api: "exitocol.vtexcommercestable.com.br",
  vendedorPropio: /[eé]xito/i,
};
export const TIENDAS_CANASTA: TiendaCanasta[] = [D1, OLIMPICA, EXITO_CANASTA];

// ---------------------------------------------------------------------------
// Unidades
// ---------------------------------------------------------------------------
/** Lo que trae el paquete, en unidades base. */
export type Base = "g" | "ml" | "und" | "m";
/** Unidad en la que se compara un producto de la canasta. */
export type UnidadCanasta = "kg" | "L" | "und" | "m";

export const UNIDAD_DE_BASE: Record<Base, UnidadCanasta> = { g: "kg", ml: "L", und: "und", m: "m" };
const FACTOR: Record<UnidadCanasta, number> = { kg: 1000, L: 1000, und: 1, m: 1 };
export const baseDe = (u: UnidadCanasta): Base => (Object.keys(UNIDAD_DE_BASE) as Base[]).find((b) => UNIDAD_DE_BASE[b] === u)!;

export interface Tamano {
  cantidad: number; // en unidades base
  base: Base;
}

const quitarTildes = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "");
export const normalizar = (s: string) => quitarTildes(s.toLowerCase()).replace(/(\d),(\d)/g, "$1.$2");

// Medidas: "5000 gr", "(5000  gr)", "1.3L", "900 ML.", "2 Kg", "33 Mts".
const MEDIDA = /(\d+(?:\.\d+)?)\s*(kilogramos?|kilos?|kgs?|gramos?|grs?|g|litros?|lts?|l|mililitros?|ml|cc|metros?|mts?|m)(?![a-z])/g;
const A_BASE: Record<string, [Base, number]> = {
  kg: ["g", 1000], kgs: ["g", 1000], kilo: ["g", 1000], kilos: ["g", 1000], kilogramo: ["g", 1000], kilogramos: ["g", 1000],
  g: ["g", 1], gr: ["g", 1], grs: ["g", 1], gramo: ["g", 1], gramos: ["g", 1],
  l: ["ml", 1000], lt: ["ml", 1000], lts: ["ml", 1000], litro: ["ml", 1000], litros: ["ml", 1000],
  ml: ["ml", 1], cc: ["ml", 1], mililitro: ["ml", 1], mililitros: ["ml", 1],
  m: ["m", 1], mt: ["m", 1], mts: ["m", 1], metro: ["m", 1], metros: ["m", 1],
};
// Cantidad de piezas: "30 Und", "X30 Unds", "AAX30", "x 12", "18 Un", "X4 Rollos", "3x160g".
// El número no debe ir seguido de una medida ("x 160g" son gramos, no 160 unidades).
const NO_MEDIDA = String.raw`(?!\s*(?:\d|kilo|kg|gr|g\b|gramo|litro|lt|l\b|ml|cc|metro|mt|m\b|cm|mm|%))`;
const PIEZAS = [
  new RegExp(String.raw`(\d+)\s*(?:und|unds|unidades|unidad|un|u|uds|ud|rollos?|huevos|bolsas|latas|sobres|paquetes)(?![a-z])`, "g"),
  new RegExp(String.raw`x\s*(\d+)${NO_MEDIDA}`, "g"),
  /(\d+)\s*x(?=\s*\d)/g, // "3x160g": 3 paquetes de 160 g
];

/** Más que esto en un solo paquete de mercado no es creíble: la medida ya era el total. */
const TOPE_PAQUETE = 40_000; // 40 kg o 40 L en unidades base
/**
 * ¿La medida del nombre es el total del paquete y no la de cada unidad?
 * "Arroz Paca 11,35 Kg x25 Unds" son 25 bolsas de 454 g que suman 11,35 kg, no 25 × 11,35 kg.
 * "Leche 1.3L x 6unds" sí son 6 × 1,3 L.
 */
function medidaEsTotal(t: string, medida: Tamano, piezas: number) {
  if (/\b(paca|pacas|fardo|arroba|total)\b/.test(t)) return true;
  return medida.base !== "und" && medida.base !== "m" && medida.cantidad * piezas > TOPE_PAQUETE;
}

/** Lee del nombre cuánto trae el paquete. null si no lo dice. */
export function leerTamano(titulo: string): Tamano | null {
  const t = normalizar(titulo);
  let medida: Tamano | null = null;
  for (const m of t.matchAll(MEDIDA)) {
    const [base, f] = A_BASE[m[2]];
    const cantidad = Number(m[1]) * f;
    if (cantidad > 0) {
      medida = { cantidad, base };
      break; // la primera medida es la del paquete ("Leche 1.3L x 6unds")
    }
  }
  let piezas: number | null = null;
  for (const re of PIEZAS) {
    for (const m of t.matchAll(re)) {
      const n = Number(m[1]);
      if (n >= 1 && n <= 500) {
        piezas = n;
        break;
      }
    }
    if (piezas) break;
  }
  if (medida && piezas && piezas > 1 && !medidaEsTotal(t, medida, piezas)) {
    return { cantidad: medida.cantidad * piezas, base: medida.base };
  }
  if (medida) return medida;
  if (piezas) return { cantidad: piezas, base: "und" };
  return null;
}

/** Tamaño expresado en la unidad de comparación (2000 ml → 2 L). */
export const enUnidad = (t: Tamano, u: UnidadCanasta) => t.cantidad / FACTOR[u];

// ---------------------------------------------------------------------------
// Candidatos: ofertas leídas como "producto de canasta"
// ---------------------------------------------------------------------------
export interface CandidatoCanasta {
  tienda: string;
  conector: string;
  idExterno: string;
  titulo: string;
  url: string;
  imagen: string | null;
  marca: string | null;
  precio: number;
  precioAntes: number | null;
  disponible: boolean;
  /** En la unidad del producto (2 = 2 kg). null si el nombre no dice el tamaño o no es de esa unidad. */
  tamano: number | null;
  precioUnidad: number | null;
  /** null = sirve como equivalente; texto = por qué parece otra cosa. */
  ruido: string | null;
}

export interface ResultadoCanasta {
  consulta: string;
  unidad: UnidadCanasta;
  candidatos: CandidatoCanasta[];
  errores: { tienda: string; mensaje: string }[];
}

const VACIAS = new Set(["de", "del", "la", "el", "los", "las", "en", "con", "sin", "y", "para", "por", "x", "tipo"]);
const palabras = (s: string) => normalizar(s).replace(/[^a-z0-9ñ ]/g, " ").split(/\s+/).filter((w) => w && !VACIAS.has(w));
/** "huevos" ≈ "huevo", "lentejas" ≈ "lenteja", "panelas" ≈ "panela". */
const raiz = (w: string) => w.replace(/(es|s)$/, "");
/** Para el tipo de producto exige 4 letras ("sal" no debe aceptar "salsa"); para lo demás
 *  basta el comienzo ("aa" acepta "aax30" y "aaa"). */
const coincide = (a: string, b: string, estricto = true) => {
  const ra = raiz(a), rb = raiz(b);
  return ra === rb || ((!estricto || ra.length >= 4) && rb.startsWith(ra));
};
const UNIDAD_TEXTO: Record<Base, string> = { g: "peso", ml: "volumen", und: "unidades", m: "metros" };

const mediana = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * Convierte las ofertas de las cadenas en candidatos y marca el ruido.
 *  1. El tipo de producto va al principio del nombre en estas cadenas ("Atún Isabel en aceite
 *     de girasol" es atún, no aceite): la primera palabra de la búsqueda debe estar entre las
 *     dos primeras del nombre, y las demás palabras en cualquier parte.
 *  2. El nombre debe decir el tamaño, y en la unidad de la mayoría (no se compara kilo con unidad).
 *  3. Solo vendedor propio de la cadena (no marketplace).
 *  4. Un precio por unidad 2,5 veces la mediana suele ser otro producto (snack, café especial).
 * Si no se pasa `unidad`, se toma la de la mayoría de los que pasan la regla 1.
 */
export function clasificar(
  ofertas: Oferta[],
  consulta: string,
  op: { unidad?: UnidadCanasta; tiendas?: TiendaCanasta[] } = {},
): { unidad: UnidadCanasta; candidatos: CandidatoCanasta[] } {
  const tiendas = op.tiendas ?? TIENDAS_CANASTA;
  const q = palabras(consulta);
  const [tipo, ...resto] = q;

  const base = ofertas.map((o) => {
    const p = palabras(o.titulo);
    const t = tiendas.find((x) => `vtex:${x.id}` === o.conector);
    let ruido: string | null = null;
    if (tipo && !p.slice(0, 2).some((w) => coincide(tipo, w))) {
      ruido = `Parece otro producto (${p.slice(0, 2).join(" ")})`;
    } else if (resto.some((r) => !p.some((w) => coincide(r, w, false)))) {
      ruido = `No dice "${resto.find((r) => !p.some((w) => coincide(r, w, false)))}"`;
    } else if (t?.vendedorPropio && o.vendedor && !t.vendedorPropio.test(o.vendedor)) {
      ruido = `Lo vende un tercero (${o.vendedor})`;
    }
    return { o, tam: leerTamano(o.titulo), ruido };
  });

  let unidad = op.unidad;
  if (!unidad) {
    const cuenta = new Map<Base, number>();
    for (const b of base) if (!b.ruido && b.tam) cuenta.set(b.tam.base, (cuenta.get(b.tam.base) ?? 0) + 1);
    const mayor = [...cuenta].sort((a, b) => b[1] - a[1])[0];
    unidad = mayor ? UNIDAD_DE_BASE[mayor[0]] : "und";
  }
  const baseU = baseDe(unidad);

  const candidatos: CandidatoCanasta[] = base.map(({ o, tam, ruido }) => {
    let r = ruido;
    if (!r && !tam) r = "No dice el tamaño";
    else if (!r && tam && tam.base !== baseU) r = `Se vende por ${UNIDAD_TEXTO[tam.base]}, no por ${UNIDAD_TEXTO[baseU]}`;
    const tamano = tam && tam.base === baseU ? enUnidad(tam, unidad!) : null;
    return {
      tienda: o.tienda,
      conector: o.conector,
      idExterno: o.idExterno,
      titulo: o.titulo,
      url: o.url,
      imagen: o.imagen,
      marca: o.marca,
      precio: o.precio,
      precioAntes: o.precioAntes,
      disponible: o.disponible,
      tamano,
      precioUnidad: tamano ? o.precio / tamano : null,
      ruido: r,
    };
  });

  const validos = candidatos.filter((c) => !c.ruido && c.precioUnidad != null).map((c) => c.precioUnidad!);
  if (validos.length >= 3) {
    const med = mediana(validos);
    for (const c of candidatos) {
      if (!c.ruido && c.precioUnidad != null && c.precioUnidad > med * 2.5) {
        c.ruido = "Precio por unidad muy distinto al resto (¿producto especial?)";
      } else if (!c.ruido && c.precioUnidad != null && c.precioUnidad < med / 2.5) {
        c.ruido = "Precio por unidad sospechosamente bajo (¿tamaño mal leído?)";
      }
    }
  }

  // Primero los que sirven, del más barato por unidad al más caro.
  candidatos.sort((a, b) =>
    Number(!!a.ruido) - Number(!!b.ruido) || (a.precioUnidad ?? Infinity) - (b.precioUnidad ?? Infinity)
  );
  return { unidad, candidatos };
}

/**
 * Rango de tamaños aceptables al descubrir equivalentes nuevos en cada revisión:
 * de la mitad del más pequeño al doble del más grande de los que el usuario eligió.
 * Evita sumar sobres de 5 g o bultos de 50 kg a una canasta de 1 kg.
 */
export function rangoTamanos(tamanos: number[]): { min: number; max: number } | null {
  const t = tamanos.filter((x) => x > 0);
  if (!t.length) return null;
  return { min: Math.min(...t) / 2, max: Math.max(...t) * 2 };
}
