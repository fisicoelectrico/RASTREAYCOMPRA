// Pestaña "Canasta": la lista de mercado comparada entre D1, Olímpica y Éxito por unidad,
// y el plan de compra (qué comprar en cada tienda) con el ahorro mínimo del usuario.
import { useMemo, useState } from "react";
import type { ItemCanasta, PreferenciasCanasta } from "../api/index.ts";
import { calcularPlan, type ItemParaPlan, mejoresPorTienda, type Plan } from "../../../supabase/functions/_shared/canasta_plan.ts";
import { IcAtras, IcRefrescar } from "../componentes/Iconos.tsx";
import { cantidadTexto, colorTienda, fmt, fmtUnidad, haceCuanto, POR_UNIDAD } from "../util.ts";

export const TIENDAS_CANASTA = ["D1", "Olímpica", "Éxito"];
const SUGERENCIAS = ["huevo aa", "arroz", "aceite girasol", "leche entera", "azúcar", "panela", "lenteja", "café molido"];

export const paraPlan = (items: ItemCanasta[]): ItemParaPlan[] =>
  items.map((i) => ({ id: i.id, nombre: i.nombre, cantidad: i.cantidad, unidad: i.unidad, mejorPorTienda: mejoresPorTienda(i.candidatos) }));

export function usePlan(items: ItemCanasta[] | null, prefs: PreferenciasCanasta | null): Plan | null {
  return useMemo(
    () => (items && prefs ? calcularPlan(paraPlan(items), TIENDAS_CANASTA, prefs.ahorroMinimo) : null),
    [items, prefs],
  );
}

/** La tienda única de referencia: la que tiene más productos y, entre esas, la más barata. */
function tiendaReferencia(plan: Plan) {
  return [...plan.porTienda].sort((a, b) => a.faltan.length - b.faltan.length || a.total - b.total)[0];
}

export function Canasta({ items, prefs, abrir, agregar, verPlan, revisar }: {
  items: ItemCanasta[] | null;
  prefs: PreferenciasCanasta | null;
  abrir: (id: string) => void;
  agregar: (consulta?: string) => void;
  verPlan: () => void;
  revisar: () => Promise<void>;
}) {
  const plan = usePlan(items, prefs);
  const [revisando, setRevisando] = useState(false);
  const ultima = items?.flatMap((i) => i.candidatos.map((c) => c.revisadoEn)).sort().at(-1) ?? null;

  if (!items || !plan) {
    return <><div className="top"><h2>Canasta</h2></div><div className="pad cargando"><div className="esqueleto" /><div className="esqueleto" /></div></>;
  }

  const ref = tiendaReferencia(plan);
  const ahorro = ref && ref.faltan.length === 0 ? ref.total - plan.total : 0;
  const mx = Math.max(1, ...plan.porTienda.map((t) => t.total));

  return (
    <>
      <div className="top">
        <div className="row"><h2>Canasta</h2><span className="chip">{prefs?.ciudad ?? "Valledupar"}</span></div>
        <div className="sub">
          {items.length} producto{items.length !== 1 ? "s" : ""} · precios de las tiendas en línea · revisado {haceCuanto(ultima)}
        </div>
      </div>
      <div className="pad">
        {items.length === 0 && (
          <div className="card" style={{ display: "grid", gap: 10 }}>
            <b>Arma tu lista de mercado</b>
            <small style={{ color: "var(--muted)" }}>
              Agrega lo que compras cada mes. Comparamos D1, Olímpica y Éxito por kilo, litro o unidad, con cualquier marca,
              y te decimos dónde comprar cada cosa.
            </small>
            <div className="chips">
              {SUGERENCIAS.map((s) => <button key={s} className="chip" onClick={() => agregar(s)}>+ {s}</button>)}
            </div>
          </div>
        )}

        {items.length > 0 && (
          <>
            <button className="hero-c" onClick={verPlan}>
              <small>{plan.paradas.length > 1 ? `Comprando en ${plan.paradas.length} tiendas` : plan.paradas.length ? `Todo en ${plan.paradas[0].tienda}` : "Sin precios todavía"}</small>
              <span className="big num">{fmt(plan.total)}</span>
              {ahorro > 0 && <span className="save num">Ahorras {fmt(ahorro)} frente a todo en {ref.tienda}</span>}
              <span className="ver">Ver plan de compra ›</span>
            </button>

            <div className="card">
              <div className="lbl" style={{ marginBottom: 10 }}>Si compras todo en una sola cadena</div>
              <div className="bars">
                {plan.porTienda.map((t) => (
                  <div key={t.tienda} className="bar">
                    <span><b>{t.tienda}</b>{t.faltan.length > 0 && <small>faltan {t.faltan.length}</small>}</span>
                    <span className="track"><span className="fill" style={{ width: `${(t.total / mx) * 100}%`, background: colorTienda(t.tienda) }} /></span>
                    <b className="num">{fmt(t.total)}</b>
                  </div>
                ))}
              </div>
              {plan.porTienda.some((t) => t.faltan.length) && (
                <small style={{ color: "var(--muted)", display: "block", marginTop: 10 }}>
                  Una cadena con productos faltantes parece más barata de lo que es. Abre el producto para ver qué falta.
                </small>
              )}
            </div>

            <div className="row">
              <div className="lbl">Tu lista</div>
              <div className="row-acc">
                <button
                  className="icbtn"
                  disabled={revisando}
                  onClick={async () => {
                    setRevisando(true);
                    try {
                      await revisar();
                    } finally {
                      setRevisando(false);
                    }
                  }}
                >
                  <IcRefrescar />{revisando ? "Revisando…" : "Revisar"}
                </button>
                <button className="icbtn" onClick={() => agregar()}>+ Agregar</button>
              </div>
            </div>

            {items.map((it) => {
              const mejores = mejoresPorTienda(it.candidatos);
              const orden = Object.entries(mejores).sort((a, b) => a[1].precioUnidad - b[1].precioUnidad);
              const mejor = orden[0];
              return (
                <button key={it.id} className="item-c" onClick={() => abrir(it.id)}>
                  <span><b>{it.nombre}</b><span className="q">{cantidadTexto(it.cantidad, it.unidad)}</span></span>
                  <span className="best num">
                    {mejor ? fmtUnidad(mejor[1].precioUnidad) : "—"}
                    <small>{mejor ? `${POR_UNIDAD[it.unidad]} · ${mejor[0]}` : "sin precios"}</small>
                  </span>
                  <span className="mini">
                    {TIENDAS_CANASTA.map((t) => (
                      <span key={t} className={`${mejor?.[0] === t ? "win" : ""} ${mejores[t] ? "" : "na"}`}>
                        {t}{mejores[t] ? "" : " ·"}
                      </span>
                    ))}
                  </span>
                </button>
              );
            })}
            <small style={{ color: "var(--muted)", textAlign: "center" }}>
              Precios de las tiendas en línea, iguales en todo el país. En el punto físico pueden variar un poco.
            </small>
          </>
        )}
      </div>
    </>
  );
}

const MINIMOS = [0, 5000, 10000, 20000, 30000];

export function CanastaPlan({ items, prefs, volver, abrir, cambiarMinimo }: {
  items: ItemCanasta[];
  prefs: PreferenciasCanasta;
  volver: () => void;
  abrir: (id: string) => void;
  cambiarMinimo: (n: number) => void;
}) {
  const plan = usePlan(items, prefs)!;
  const unicas = [...plan.porTienda].sort((a, b) => a.faltan.length - b.faltan.length || a.total - b.total);
  return (
    <>
      <div className="top">
        <button className="back" onClick={volver}><IcAtras />Canasta</button>
        <h2>Plan de compra</h2>
        <div className="sub">Con los precios de la última revisión</div>
      </div>
      <div className="pad">
        <div className="hero-c">
          <small>{plan.paradas.length > 1 ? `Dividiendo en ${plan.paradas.length} tiendas` : "En una sola tienda"}</small>
          <span className="big num">{fmt(plan.total)}</span>
          {plan.totalSinJuntar < plan.total && (
            <small>Comprando cada cosa en su tienda más barata serían {fmt(plan.totalSinJuntar)}, pero las tiendas extra ahorran menos de {fmt(prefs.ahorroMinimo)} cada una.</small>
          )}
        </div>

        {plan.paradas.map((p) => (
          <div key={p.tienda} className="stop">
            <span className="ic" style={{ background: colorTienda(p.tienda) }}>{p.tienda[0]}</span>
            <span style={{ minWidth: 0 }}>
              <b>{p.tienda}</b> <small style={{ color: "var(--muted)" }}>· {p.items.length} producto{p.items.length > 1 ? "s" : ""}</small>
              {p.ahorro != null && p.ahorro > 0 && <div className="aporta">Ir aquí te ahorra {fmt(p.ahorro)}</div>}
              {p.ahorro == null && p.soloAqui.length > 0 && (
                <div className="aporta">
                  {p.soloAqui.join(", ")} no {p.soloAqui.length > 1 ? "están" : "está"} en {plan.paradas.filter((x) => x.tienda !== p.tienda).map((x) => x.tienda).join(" ni ")}
                </div>
              )}
              <ul>
                {p.items.map((x) => (
                  <li key={x.item.id}>
                    <button className="linkbtn" onClick={() => abrir(x.item.id)}>
                      {x.item.nombre} ({cantidadTexto(x.item.cantidad, x.item.unidad)}) · <span className="num">{fmt(x.costo)}</span> ›
                    </button>
                    <small>
                      {x.url
                        ? <a href={x.url} target="_blank" rel="noopener noreferrer">{x.titulo} ↗</a>
                        : x.titulo}
                      {" · "}<span className="num">{fmtUnidad(x.precioUnidad)} {POR_UNIDAD[x.item.unidad]}</span>
                    </small>
                  </li>
                ))}
              </ul>
            </span>
            <span className="t num">{fmt(p.total)}</span>
          </div>
        ))}

        {plan.sinPrecio.length > 0 && (
          <div className="aviso">Sin precio en ninguna cadena: {plan.sinPrecio.map((i) => i.nombre).join(", ")}. Abre el producto y prueba con otro nombre.</div>
        )}

        <div className="card" style={{ display: "grid", gap: 10 }}>
          <b>Dividir la compra solo si ahorro al menos</b>
          <div className="chips">
            {MINIMOS.map((m) => (
              <button key={m} className={`chip ${prefs.ahorroMinimo === m ? "on" : ""}`} onClick={() => cambiarMinimo(m)}>
                {m === 0 ? "Siempre" : fmt(m)}
              </button>
            ))}
          </div>
          <small style={{ color: "var(--muted)" }}>
            Cada tienda extra tiene que ahorrarte al menos esto. Si no, sus productos se compran en otra tienda del plan.
          </small>
        </div>

        <div className="card">
          <div className="lbl" style={{ marginBottom: 8 }}>Si prefieres una sola tienda</div>
          {unicas.map((t) => (
            <div key={t.tienda} className="row" style={{ padding: "7px 0", borderBottom: "1px solid var(--line)" }}>
              <span>
                <span className="dot" style={{ background: colorTienda(t.tienda), display: "inline-block" }} /> <b>{t.tienda}</b>
                {t.faltan.length > 0 && <small style={{ color: "var(--muted)", display: "block", fontSize: 12 }}>no tiene: {t.faltan.join(", ")}</small>}
              </span>
              <b className="num">{fmt(t.total)}</b>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
