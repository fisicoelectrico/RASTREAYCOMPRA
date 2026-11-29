import type { OfertaVigilada, PuntoHistorial, Vigilado } from "./api/index.ts";

export const fmt = (n: number) => "$" + Math.round(n).toLocaleString("es-CO");
export const pct = (n: number) => Math.abs(n).toFixed(1).replace(".", ",") + " %";

const COLORES: Record<string, string> = {
  MercadoLibre: "var(--s1)", Alkosto: "var(--s2)", Ktronix: "var(--s3)", "Éxito": "var(--s4)",
  Homecenter: "var(--s5)", Easy: "var(--s5)", Amazon: "var(--s6)", D1: "var(--s7)", "Olímpica": "var(--s8)",
};
export const colorTienda = (t: string) => COLORES[t] ?? "var(--s6)";

export function haceCuanto(iso: string | null): string {
  if (!iso) return "sin revisar";
  const min = Math.round((Date.now() - Date.parse(iso)) / 60e3);
  if (min < 1) return "hace un momento";
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `hace ${h} h`;
  return `hace ${Math.round(h / 24)} d`;
}

export const mejorOferta = (v: Vigilado): OfertaVigilada | null => {
  const disp = v.ofertas.filter((o) => o.disponible);
  const pool = disp.length ? disp : v.ofertas;
  return pool.length ? pool.reduce((a, b) => (b.precioFinal < a.precioFinal ? b : a)) : null;
};

/** Precio de una oferta en el instante t (último punto conocido antes de t). */
function precioEn(h: PuntoHistorial[], t: number): number | null {
  let p: number | null = null;
  for (const x of h) {
    if (x.t > t) break;
    if (x.disponible) p = x.precio;
  }
  return p;
}

/** Serie del mejor precio entre todas las ofertas, muestreada en `n` puntos de los últimos `dias`. */
export function serieMejor(v: Vigilado, dias: number, n = 60): { t: number; precio: number }[] {
  const fin = Date.now();
  const ini = fin - dias * 864e5;
  const salida: { t: number; precio: number }[] = [];
  for (let i = 0; i < n; i++) {
    const t = ini + ((fin - ini) * i) / (n - 1);
    const ps = v.ofertas.map((o) => precioEn(o.historial, t)).filter((p): p is number => p !== null);
    if (ps.length) salida.push({ t, precio: Math.min(...ps) });
  }
  return salida;
}

/** Variación del mejor precio en los últimos `dias` (negativo = bajó). */
export function variacion(v: Vigilado, dias = 30): number {
  const s = serieMejor(v, dias, 30);
  if (s.length < 2) return 0;
  return ((s[s.length - 1].precio - s[0].precio) / s[0].precio) * 100;
}

export function pasoBonito(raw: number): number {
  const p = Math.pow(10, Math.floor(Math.log10(raw || 1)));
  const f = raw / p;
  return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p;
}

/** Cantidad con su unidad, como se lee en una lista de mercado: "2 kg", "500 g", "12 litros", "30 und". */
export function cantidadTexto(n: number, unidad: string): string {
  const num = (x: number) => (Math.round(x * 100) / 100).toLocaleString("es-CO");
  if (unidad === "kg" && n < 1) return `${num(n * 1000)} g`;
  if (unidad === "L" && n < 1) return `${num(n * 1000)} ml`;
  if (unidad === "L") return `${num(n)} ${n === 1 ? "litro" : "litros"}`;
  if (unidad === "m") return `${num(n)} m`;
  return `${num(n)} ${unidad}`;
}
export const POR_UNIDAD: Record<string, string> = { kg: "por kg", L: "por litro", und: "por unidad", m: "por metro" };
/** Precio por unidad: con decimales solo si es pequeño (papel por metro). */
export const fmtUnidad = (n: number) => (n < 100 ? "$" + n.toFixed(1).replace(".", ",") : fmt(n));

// ------------------------------------------------------------------ búsqueda de texto
/** Minúsculas y sin tildes: "Nevéra" → "nevera". */
export const sinTildes = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

/** Palabras de una búsqueda (2+ caracteres), sin tildes y solo letras o números. */
export const palabrasBusqueda = (s: string) =>
  sinTildes(s).replace(/[^a-z0-9]+/g, " ").split(" ").filter((w) => w.length >= 2).slice(0, 6);

/** ¿El texto contiene todas las palabras? (para el modo demo y filtros locales) */
export const contieneTodas = (texto: string, palabras: string[]) => {
  const t = sinTildes(texto);
  return palabras.every((w) => t.includes(w));
};

/** Una palabra → regex de PostgreSQL que ignora tildes: "nevera" → "n[eéè]v[eéè]r[aáà]". */
export function regexSinTildes(palabra: string): string {
  const VOCALES: Record<string, string> = { a: "[aáàä]", e: "[eéèë]", i: "[iíìï]", o: "[oóòö]", u: "[uúùü]", n: "[nñ]" };
  return [...sinTildes(palabra)]
    .map((c) => VOCALES[c] ?? c) // palabrasBusqueda ya dejó solo letras y números
    .join("");
}
