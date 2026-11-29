// Detalle de un producto de la canasta: precio por unidad en cada cadena, todos sus equivalentes
// (aceptar o descartar) y la cantidad que se compra.
import { useState } from "react";
import type { CandidatoGuardado, ItemCanasta } from "../api/index.ts";
import { mejoresPorTienda } from "../../../supabase/functions/_shared/canasta_plan.ts";
import { IcAtras, IcCheck } from "../componentes/Iconos.tsx";
import { cantidadTexto, colorTienda, fmt, fmtUnidad, POR_UNIDAD } from "../util.ts";
import { TIENDAS_CANASTA } from "./Canasta.tsx";

export function CanastaProducto({ item, desdePlan, volver, elegir, cambiarCantidad, quitar }: {
  item: ItemCanasta;
  desdePlan?: boolean;
  volver: () => void;
  elegir: (c: CandidatoGuardado, elegido: boolean) => void;
  cambiarCantidad: (n: number) => void;
  quitar: () => void;
}) {
  const [cant, setCant] = useState(String(item.cantidad).replace(".", ","));
  const [confirmar, setConfirmar] = useState(false);
  const mejores = mejoresPorTienda(item.candidatos);
  const orden = TIENDAS_CANASTA.map((t) => ({ t, m: mejores[t] })).sort((a, b) => (a.m?.precioUnidad ?? Infinity) - (b.m?.precioUnidad ?? Infinity));
  const ganador = orden[0]?.m ? orden[0].t : null;
  const porUnidad = POR_UNIDAD[item.unidad];

  return (
    <>
      <div className="top">
        <button className="back" onClick={volver}><IcAtras />{desdePlan ? "Plan de compra" : "Canasta"}</button>
        <h2 style={{ fontSize: 22 }}>{item.nombre}</h2>
        <div className="sub">Comparado {porUnidad} · cualquier marca · tu cantidad: {cantidadTexto(item.cantidad, item.unidad)}</div>
      </div>
      <div className="pad">
        {orden.map(({ t, m }) => (
          <div key={t} className={`offer-c ${ganador === t ? "win" : ""} ${m ? "" : "na"}`}>
            <span className="store"><span className="dot" style={{ background: colorTienda(t) }} />{t}</span>
            {m ? (
              <>
                <span className="pu num">{ganador === t && <span className="winlbl">Más barato</span>}{fmtUnidad(m.precioUnidad)} <small>{porUnidad}</small></span>
                <span className="pres">
                  {m.url ? <a href={m.url} target="_blank" rel="noopener noreferrer">{m.titulo} ↗</a> : m.titulo}
                </span>
                <span className="pp num">Tu cantidad: {fmt(m.precioUnidad * item.cantidad)}</span>
              </>
            ) : (
              <>
                <span className="pill">Sin precio</span>
                <span className="pres" style={{ gridColumn: "1/-1" }}>No hay un equivalente aceptado y con stock en {t}.</span>
              </>
            )}
          </div>
        ))}

        <div className="card" style={{ display: "grid", gap: 10 }}>
          <div className="row">
            <span><b>Cuánto compras al mes</b><small>en {item.unidad}</small></span>
            <input
              id="canasta-item-cantidad"
              className="num cant"
              inputMode="decimal"
              value={cant}
              onChange={(e) => setCant(e.target.value)}
              onBlur={() => {
                const n = Number(cant.replace(",", "."));
                if (n > 0 && n !== item.cantidad) cambiarCantidad(n);
                else setCant(String(item.cantidad).replace(".", ","));
              }}
              aria-label="Cantidad al mes"
            />
          </div>
        </div>

        <div className="lbl">Equivalentes ({item.candidatos.filter((c) => c.elegido).length} aceptados)</div>
        {TIENDAS_CANASTA.map((t) => {
          const suyos = item.candidatos.filter((c) => c.tienda === t).sort((a, b) => a.precioUnidad - b.precioUnidad);
          if (!suyos.length) return null;
          return (
            <div key={t} className="card" style={{ display: "grid", gap: 6 }}>
              <b style={{ display: "flex", gap: 6, alignItems: "center" }}><span className="dot" style={{ background: colorTienda(t) }} />{t}</b>
              {suyos.map((c) => {
                const promo = c.precioAntes && c.precioAntes > c.precio ? Math.round((1 - c.precio / c.precioAntes) * 100) : 0;
                return (
                  <div key={c.id} className={`cand ${c.elegido ? "" : "off"}`}>
                    <button className={`box ${c.elegido ? "on" : ""}`} onClick={() => elegir(c, !c.elegido)} aria-pressed={c.elegido} aria-label={c.elegido ? "Descartar" : "Aceptar"}>
                      {c.elegido && <IcCheck />}
                    </button>
                    <span style={{ minWidth: 0 }}>
                      <a href={c.url} target="_blank" rel="noopener noreferrer">{c.titulo}</a>
                      <small>
                        {fmt(c.precio)} · {fmtUnidad(c.precioUnidad)} {porUnidad}
                        {promo > 0 && <> · <span className="promo">−{promo} %</span></>}
                        {!c.disponible && " · agotado"}
                        {c.descubierto && " · nuevo"}
                      </small>
                    </span>
                  </div>
                );
              })}
            </div>
          );
        })}
        <small style={{ color: "var(--muted)" }}>
          En cada revisión (cada 6 horas) sumamos equivalentes nuevos de tamaño parecido. Lo que descartes no vuelve.
        </small>

        {!confirmar
          ? <button className="danger" onClick={() => setConfirmar(true)}>Quitar de la canasta</button>
          : (
            <div className="aviso row">
              <span>¿Quitar {item.nombre} y su historial?</span>
              <span className="row-acc">
                <button className="chip" onClick={() => setConfirmar(false)}>No</button>
                <button className="chip on" onClick={quitar}>Sí, quitar</button>
              </span>
            </div>
          )}
      </div>
    </>
  );
}
