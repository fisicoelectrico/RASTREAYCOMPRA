// Navegación de la app: 5 pestañas (Vigilados, Buscar, Ofertas, Canasta, Alertas) y pantallas
// internas (modelo con sus ofertas, detalle con historial; en la canasta: agregar, producto y plan).
import { useCallback, useEffect, useState } from "react";
import { api, type FiltroCondicion, type Grupo, type ItemCanasta, type PreferenciasCanasta, type Vigilado } from "./api/index.ts";
import { IcBuscar, IcCampana, IcCanasta, IcCheck, IcEtiqueta, IcOjo } from "./componentes/Iconos.tsx";
import { Canasta, CanastaPlan } from "./pantallas/Canasta.tsx";
import { CanastaAgregar } from "./pantallas/CanastaAgregar.tsx";
import { CanastaProducto } from "./pantallas/CanastaProducto.tsx";
import { Alertas } from "./pantallas/Alertas.tsx";
import { Buscar, type EstadoBusqueda } from "./pantallas/Buscar.tsx";
import { Detalle } from "./pantallas/Detalle.tsx";
import { Entrar } from "./pantallas/Entrar.tsx";
import { Modelo } from "./pantallas/Modelo.tsx";
import { Ofertas } from "./pantallas/Ofertas.tsx";
import { Vigilados } from "./pantallas/Vigilados.tsx";

type Pantalla =
  | { id: "buscar" }
  | { id: "modelo"; grupo: Grupo }
  | { id: "vigilados" }
  | { id: "detalle"; vigiladoId: string }
  | { id: "ofertas" }
  | { id: "canasta" }
  | { id: "canasta-agregar"; consulta: string }
  | { id: "canasta-producto"; itemId: string; desdePlan?: boolean }
  | { id: "canasta-plan" }
  | { id: "alertas" };

export function App() {
  const [usuario, setUsuario] = useState<{ email: string } | null | undefined>(undefined);
  const [pantalla, setPantalla] = useState<Pantalla>({ id: "buscar" });
  const [filtro, setFiltro] = useState<FiltroCondicion>("ambas");
  const [busqueda, setBusqueda] = useState<EstadoBusqueda>({ texto: "", resultado: null, cargando: false, error: null });
  const [vigilados, setVigilados] = useState<Vigilado[] | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [canasta, setCanasta] = useState<ItemCanasta[] | null>(null);
  const [prefs, setPrefs] = useState<PreferenciasCanasta | null>(null);

  useEffect(() => {
    api.usuario().then(setUsuario);
  }, []);

  const recargar = useCallback(async () => {
    setVigilados(await api.vigilados());
  }, []);

  useEffect(() => {
    if (usuario) recargar().then(() => {});
  }, [usuario, recargar]);

  const recargarCanasta = useCallback(async () => {
    setCanasta(await api.canasta());
  }, []);
  const enCanasta = pantalla.id.startsWith("canasta");
  useEffect(() => {
    if (usuario && enCanasta && canasta === null) {
      recargarCanasta().catch(() => setCanasta([]));
      api.preferenciasCanasta().then(setPrefs);
    }
  }, [usuario, enCanasta, canasta, recargarCanasta]);

  // Si ya hay productos vigilados, se abre en esa pestaña.
  useEffect(() => {
    if (vigilados && vigilados.length && pantalla.id === "buscar" && !busqueda.texto) setPantalla({ id: "vigilados" });
    // solo al cargar por primera vez
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vigilados === null]);

  const ir = (p: Pantalla) => {
    setPantalla(p);
    window.scrollTo(0, 0);
  };
  const avisar = (t: string) => {
    setToast(t);
    setTimeout(() => setToast(null), 3200);
  };

  if (usuario === undefined) return <div className="app" />;
  if (usuario === null) return <div className="app"><Entrar alEntrar={() => api.usuario().then(setUsuario)} /></div>;

  const pestaña = pantalla.id === "buscar" || pantalla.id === "modelo"
    ? "buscar"
    : pantalla.id === "alertas" || pantalla.id === "ofertas"
    ? pantalla.id
    : enCanasta
    ? "canasta"
    : "vigilados";

  return (
    <div className="app">
      <main className="screen">
        {pantalla.id === "buscar" && (
          <Buscar
            estado={busqueda}
            setEstado={setBusqueda}
            filtro={filtro}
            setFiltro={setFiltro}
            abrir={(g) => ir({ id: "modelo", grupo: g })}
          />
        )}
        {pantalla.id === "modelo" && (
          <Modelo
            grupo={pantalla.grupo}
            consulta={busqueda.resultado?.consulta ?? busqueda.texto}
            filtro={filtro}
            setFiltro={setFiltro}
            volver={() => ir({ id: "buscar" })}
            alRastrear={async (n) => {
              await recargar();
              ir({ id: "vigilados" });
              avisar(`Listo. Rastreando ${n} oferta${n > 1 ? "s" : ""} de ${pantalla.grupo.nombre.split(" ").slice(0, 5).join(" ")}`);
            }}
          />
        )}
        {pantalla.id === "vigilados" && (
          <Vigilados
            lista={vigilados}
            abrir={(id) => ir({ id: "detalle", vigiladoId: id })}
            irABuscar={() => ir({ id: "buscar" })}
            revisar={async () => {
              const r = await api.revisarAhora();
              await recargar();
              avisar(`Revisadas ${r.revisadas} ofertas · ${r.cambiaron} cambiaron de precio`);
            }}
          />
        )}
        {pantalla.id === "detalle" && (() => {
          const v = vigilados?.find((x) => x.id === pantalla.vigiladoId);
          if (!v) return null;
          return (
            <Detalle
              v={v}
              volver={() => ir({ id: "vigilados" })}
              cambiarObjetivo={async (p) => {
                await api.cambiarObjetivo(v.id, p);
                await recargar();
              }}
              cambiarSeguimiento={async (seguir) => {
                await api.cambiarSeguimiento(v.id, seguir);
                await recargar();
              }}
              quitarOferta={async (o) => {
                await api.quitarOferta(v.id, o);
                await recargar();
                avisar(`Quitamos la oferta de ${o.tienda}; no volverá a sumarse`);
              }}
              dejar={async () => {
                await api.dejarDeRastrear(v.id);
                await recargar();
                ir({ id: "vigilados" });
                avisar("Dejaste de rastrear este producto");
              }}
            />
          );
        })()}
        {pantalla.id === "ofertas" && <Ofertas avisar={avisar} />}
        {pantalla.id === "canasta" && (
          <Canasta
            items={canasta}
            prefs={prefs}
            abrir={(id) => ir({ id: "canasta-producto", itemId: id })}
            agregar={(consulta = "") => ir({ id: "canasta-agregar", consulta })}
            verPlan={() => ir({ id: "canasta-plan" })}
            revisar={async () => {
              const r = await api.revisarCanasta();
              await recargarCanasta();
              avisar(`Revisados ${r.revisados} productos · ${r.cambiaron} cambiaron de precio${r.descubiertos ? ` · ${r.descubiertos} equivalentes nuevos` : ""}`);
            }}
          />
        )}
        {pantalla.id === "canasta-agregar" && (
          <CanastaAgregar
            inicial={pantalla.consulta}
            volver={() => ir({ id: "canasta" })}
            alAgregar={async (nombre) => {
              await recargarCanasta();
              ir({ id: "canasta" });
              avisar(`${nombre} quedó en tu canasta`);
            }}
          />
        )}
        {pantalla.id === "canasta-producto" && (() => {
          const item = canasta?.find((i) => i.id === pantalla.itemId);
          if (!item) return null;
          return (
            <CanastaProducto
              item={item}
              desdePlan={pantalla.desdePlan}
              volver={() => ir({ id: pantalla.desdePlan ? "canasta-plan" : "canasta" })}
              elegir={async (c, elegido) => {
                setCanasta((xs) => xs?.map((i) => i.id !== item.id ? i : { ...i, candidatos: i.candidatos.map((x) => x.id === c.id ? { ...x, elegido } : x) }) ?? null);
                try {
                  await api.elegirCandidato(c.id, elegido);
                } catch (e) {
                  avisar((e as Error).message);
                  await recargarCanasta();
                }
              }}
              cambiarCantidad={async (n) => {
                await api.cambiarCantidad(item.id, n);
                await recargarCanasta();
              }}
              quitar={async () => {
                await api.quitarDeCanasta(item.id);
                await recargarCanasta();
                ir({ id: "canasta" });
                avisar(`Quitaste ${item.nombre} de la canasta`);
              }}
            />
          );
        })()}
        {pantalla.id === "canasta-plan" && canasta && prefs && (
          <CanastaPlan
            items={canasta}
            prefs={prefs}
            volver={() => ir({ id: "canasta" })}
            abrir={(id) => ir({ id: "canasta-producto", itemId: id, desdePlan: true })}
            cambiarMinimo={async (n) => {
              const p = { ...prefs, ahorroMinimo: n };
              setPrefs(p);
              try {
                await api.guardarPreferenciasCanasta(p);
              } catch (e) {
                avisar((e as Error).message);
              }
            }}
          />
        )}
                {pantalla.id === "alertas" && <Alertas modo={api.modo} avisar={avisar} salir={async () => { await api.salir(); setUsuario(null); }} />}
      </main>

      <nav className="tabbar" aria-label="Secciones">
        <button className={pestaña === "vigilados" ? "on" : ""} onClick={() => ir({ id: "vigilados" })}><IcOjo />Vigilados</button>
        <button className={pestaña === "buscar" ? "on" : ""} onClick={() => ir({ id: "buscar" })}><IcBuscar />Buscar</button>
        <button className={pestaña === "ofertas" ? "on" : ""} onClick={() => ir({ id: "ofertas" })}><IcEtiqueta />Ofertas</button>
        <button className={pestaña === "canasta" ? "on" : ""} onClick={() => ir({ id: "canasta" })}><IcCanasta />Canasta</button>
        <button className={pestaña === "alertas" ? "on" : ""} onClick={() => ir({ id: "alertas" })}>
          <IcCampana />Alertas
        </button>
      </nav>

      {toast && <div className="toast" role="status"><span style={{ width: 16, height: 16, display: "inline-flex" }}><IcCheck /></span>{toast}</div>}
    </div>
  );
}
