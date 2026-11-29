// Plan de compra de la canasta: qué comprar en cada tienda.
// Sin red ni base de datos: lo usan la app (para calcular al instante) y las pruebas.
//
// Idea: empezar comprando cada producto donde sale más barato y luego juntar tiendas.
// Cada tienda extra del plan tiene que "ganarse el viaje": si mover todos sus productos a
// otra tienda del plan cuesta menos que el ahorro mínimo que fijó el usuario, se mueven.
// Así nunca se propone ir a Olímpica para ahorrar $800 (poka-yoke contra planes absurdos).

import type { UnidadCanasta } from "./canasta.ts";

export interface PrecioEnTienda {
  precioUnidad: number;
  titulo: string;
  /** Página del producto en la tienda, para verificar el precio. */
  url?: string;
}

export interface ItemParaPlan {
  id: string;
  nombre: string;
  cantidad: number; // en su unidad (2 = 2 kg)
  unidad: UnidadCanasta;
  /** El equivalente más barato que el usuario aceptó en cada tienda (con stock). */
  mejorPorTienda: Record<string, PrecioEnTienda>;
}

export interface Parada {
  tienda: string;
  items: { item: ItemParaPlan; costo: number; titulo: string; url?: string; precioUnidad: number }[];
  total: number;
  /** Cuánto se ahorra por venir a esta tienda en vez de comprar eso en otra del plan.
   *  null = trae productos que no hay en las otras tiendas del plan (ver `soloAqui`). */
  ahorro: number | null;
  soloAqui: string[];
}

export interface Plan {
  paradas: Parada[];
  total: number;
  /** Total comprando cada cosa donde está más barata, sin juntar tiendas. */
  totalSinJuntar: number;
  sinPrecio: ItemParaPlan[];
  porTienda: { tienda: string; total: number; faltan: string[] }[];
}

/** Elige, por tienda, el candidato aceptado y disponible con menor precio por unidad. */
export function mejoresPorTienda<
  C extends { tienda: string; precioUnidad: number | null; elegido: boolean; disponible: boolean; titulo: string; url?: string },
>(candidatos: C[]): Record<string, PrecioEnTienda> {
  const r: Record<string, PrecioEnTienda> = {};
  for (const c of candidatos) {
    if (!c.elegido || !c.disponible || c.precioUnidad == null) continue;
    if (!r[c.tienda] || c.precioUnidad < r[c.tienda].precioUnidad) r[c.tienda] = { precioUnidad: c.precioUnidad, titulo: c.titulo, ...(c.url ? { url: c.url } : {}) };
  }
  return r;
}

const costo = (it: ItemParaPlan, tienda: string) => {
  const p = it.mejorPorTienda[tienda];
  return p ? p.precioUnidad * it.cantidad : null;
};

export function calcularPlan(items: ItemParaPlan[], tiendas: string[], ahorroMinimo: number): Plan {
  const sinPrecio = items.filter((it) => !tiendas.some((t) => it.mejorPorTienda[t]));
  const conPrecio = items.filter((it) => !sinPrecio.includes(it));

  // 1. Cada producto en su tienda más barata.
  const asignacion = new Map<ItemParaPlan, string>();
  for (const it of conPrecio) {
    let mejor = "";
    for (const t of tiendas) {
      const c = costo(it, t);
      if (c != null && (!mejor || c < costo(it, mejor)!)) mejor = t;
    }
    asignacion.set(it, mejor);
  }
  const totalDe = (a: Map<ItemParaPlan, string>) => [...a].reduce((s, [it, t]) => s + costo(it, t)!, 0);
  const totalSinJuntar = totalDe(asignacion);

  // Costo extra de llevar todo lo de `de` a `a` (null si `a` no tiene alguno).
  const extraMover = (de: string, a: string) => {
    let extra = 0;
    for (const [it, t] of asignacion) {
      if (t !== de) continue;
      const c = costo(it, a);
      if (c == null) return null;
      extra += c - costo(it, de)!;
    }
    return extra;
  };

  // 2. Juntar tiendas mientras la más barata de juntar ahorre menos que el mínimo.
  for (;;) {
    const enPlan = [...new Set(asignacion.values())];
    if (enPlan.length < 2) break;
    let mejor: { de: string; a: string; extra: number } | null = null;
    for (const de of enPlan) {
      for (const a of enPlan) {
        if (a === de) continue;
        const extra = extraMover(de, a);
        if (extra != null && (!mejor || extra < mejor.extra)) mejor = { de, a, extra };
      }
    }
    if (!mejor || mejor.extra >= ahorroMinimo) break;
    for (const [it, t] of asignacion) if (t === mejor.de) asignacion.set(it, mejor.a);
  }

  // 3. Paradas, con lo que aporta cada una.
  const enPlan = [...new Set(asignacion.values())];
  const paradas: Parada[] = enPlan.map((tienda) => {
    const suyos = [...asignacion].filter(([, t]) => t === tienda).map(([item]) => ({
      item,
      costo: costo(item, tienda)!,
      titulo: item.mejorPorTienda[tienda].titulo,
      url: item.mejorPorTienda[tienda].url,
      precioUnidad: item.mejorPorTienda[tienda].precioUnidad,
    }));
    const otras = enPlan.filter((t) => t !== tienda);
    const extras = otras.map((a) => extraMover(tienda, a)).filter((x): x is number => x != null);
    const soloAqui = suyos.filter(({ item }) => !otras.some((a) => item.mejorPorTienda[a])).map(({ item }) => item.nombre);
    return {
      tienda,
      items: suyos,
      total: suyos.reduce((s, x) => s + x.costo, 0),
      ahorro: otras.length === 0 ? 0 : extras.length ? Math.min(...extras) : null,
      soloAqui: otras.length ? soloAqui : [],
    };
  }).sort((a, b) => b.items.length - a.items.length || b.total - a.total);

  const porTienda = tiendas.map((tienda) => {
    let total = 0;
    const faltan: string[] = [];
    for (const it of items) {
      const c = costo(it, tienda);
      if (c == null) faltan.push(it.nombre);
      else total += c;
    }
    return { tienda, total, faltan };
  });

  return { paradas, total: totalDe(asignacion), totalSinJuntar, sinPrecio, porTienda };
}
