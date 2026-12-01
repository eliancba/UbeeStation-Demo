import { MOBILES, PAYMENTS, STORAGE_KEY, cancelReservation, dispatch, dispatchReservation, financial, finish,
  mobileState, read, saveReservation, scheduled, seed, setDestination, startPending, tripFor, write } from "./model.mjs";

const pages = new Set(["despacho", "reservas", "historial", "analytics"]);
const workspace = document.querySelector("#workspace");
const notice = document.querySelector("#notice");
const dialog = document.querySelector("#editor");
const fields = document.querySelector("#fields");
const editorError = document.querySelector("#editor-error");
const theme = document.querySelector("#theme");
const currency = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS" });
const dateTime = new Intl.DateTimeFormat("es-AR", { dateStyle: "short", timeStyle: "short" });
const h = value => String(value ?? "").replace(/[&<>"']/g, char =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const money = cents => currency.format(cents / 100);
const date = timestamp => timestamp ? dateTime.format(timestamp) : "—";
const localInput = timestamp => {
  const value = new Date(timestamp);
  return new Date(timestamp - value.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
const title = (name, action = "") => `<header class="page-heading"><h1>${name}</h1>${action}</header>`;
const button = (action, label, id = "", kind = "secondary") =>
  `<button type="button" class="${kind}" data-action="${h(action)}" data-id="${h(id)}">${h(label)}</button>`;
const statusNames = { active: "En viaje", free: "Libre", waiting: "En espera", disabled: "Deshabilitado", unassigned: "Sin chofer" };
const reservationNames = { scheduled: "Programada", dispatched: "Despachada", cancelled: "Cancelada" };

let page = "despacho";
let period = 7;
let search = "";
let reservationFilter = "scheduled";
let editor;
let trigger;
let timer;

function message(element, value = "") {
  element.textContent = value;
  element.hidden = !value;
}

function clocks() {
  const now = Date.now();
  const running = workspace.querySelectorAll("[data-started-at]");
  for (const node of running) {
    const seconds = Math.max(0, Math.floor((now - Number(node.dataset.startedAt)) / 1000));
    const hours = Math.floor(seconds / 3600);
    const values = [Math.floor(seconds / 60) % 60, seconds % 60].map(v => String(v).padStart(2, "0"));
    node.textContent = (hours ? String(hours).padStart(2, "0") + ":" : "") + values.join(":");
  }
  if (running.length && timer === undefined) timer = setInterval(clocks, 1000);
  if (!running.length && timer !== undefined) {
    clearInterval(timer);
    timer = undefined;
  }
}

function card(data, mobile) {
  const { active, queue, state } = mobileState(data, mobile);
  const id = mobile.id;
  let content = '<p class="muted station-inactive">Fuera de despacho</p>';
  if (state === "free") {
    content = `<div class="station-origin"><form class="stack" data-dispatch="${id}">
      <label>Origen<input name="origin" maxlength="200" required placeholder="Indicá el origen"></label>
      <button class="primary">Despachar</button></form></div>`;
  } else if (active) {
    content = `<div class="station-route"><p class="station-ellipsis" title="${h(active.origin)}">${h(active.origin)}</p>
      <small>Destino</small>${button("destination", active.destination || "Sin destino · Editar", active.id)}</div>
      <div class="station-actions">${button("finish", "Finalizar", active.id)}
      ${button("queue", "Agregar pendiente", id)}</div>`;
  } else if (state === "waiting") {
    content = `<div class="station-route"><small>Próximo pendiente</small><p>${h(queue[0].origin)}</p></div>
      <div class="station-actions">${button("start", "Iniciar próximo", id, "primary")}${button("queue", "Agregar pendiente", id)}</div>`;
  }
  return `<article class="panel station-unit" data-state="${state}" id="movil-${id}">
    <header><h2><span class="station-sr">Móvil </span>${mobile.code}</h2>
    <span class="badge ${state === "free" ? "ready" : state === "active" || state === "waiting" ? "active" : ""}">${statusNames[state]}</span></header>
    <div class="station-driver"><span class="station-ellipsis">${h(mobile.driver || "Sin chofer asignado")}</span>
    <div class="station-clock">${active ? `<span class="timer" data-started-at="${h(active.startedAt)}" aria-label="Tiempo de ocupación"></span>` : ""}</div></div>
    <div class="station-card-body"><div data-card-home>${content}</div></div></article>`;
}

function tripTable(rows) {
  const values = rows.map(trip => {
    const mobile = MOBILES.find(item => item.id === trip.mobile);
    return `<tr><td>${date(trip.endedAt)}</td><td>${h(mobile?.code)}</td><td>${h(mobile?.driver)}</td>
      <td>${h(trip.origin)}</td><td>${h(trip.destination || "—")}</td>
      <td>${h(PAYMENTS[trip.payment])}</td><td>${money(trip.amount)}</td></tr>`;
  }).join("");
  return `<div class="table-wrap" tabindex="0" aria-label="Viajes finalizados" role="region">
    <table class="demo-small-table"><thead><tr>
    <th>Finalizado</th><th>Móvil</th><th>Chofer</th><th>Origen</th><th>Destino</th><th>Pago</th><th>Importe</th>
    </tr></thead><tbody>${values || '<tr><td colspan="7">Sin viajes para mostrar.</td></tr>'}</tbody></table></div>`;
}

const tripsClosed = data => data.trips.filter(item => item.status === "completed").sort((a, b) => b.endedAt - a.endedAt);
const metric = (label, value) => `<div class="panel metric"><dt>${label}</dt><dd>${value}</dd></div>`;

function board(data) {
  const states = MOBILES.map(mobile => mobileState(data, mobile));
  const counts = key => states.filter(item => item.state === key).length;
  const total = data.trips.filter(item => item.status === "pending").length;
  const scheduledCount = data.reservations.filter(item => item.status === "scheduled").length;
  const pending = data.trips.filter(item => item.status === "pending").map(item =>
    `<li><a href="#movil-${h(item.mobile)}">Móvil ${MOBILES.find(m => m.id === item.mobile)?.code}</a>
      <span>${h(item.origin)}</span></li>`).join("");
  return `<section id="station">${title("Dispatch Station", '<span class="muted">Central ficticia</span>')}
    <dl class="metrics operational dispatch-indicators">${metric("Libres", counts("free"))}${metric("En viaje", counts("active"))}
    ${metric("Pendientes", total)}${metric("Reservas programadas", scheduledCount)}</dl>
    <div class="station-fleet"><div class="station-grid">${MOBILES.map(m => card(data, m)).join("")}</div></div>
    <section class="panel station-bottom"><div class="station-queue"><header><h2>Pendientes</h2></header>
      ${pending ? `<ul>${pending}</ul>` : "<p>Sin pendientes.</p>"}</div>
      <h2>Últimos viajes</h2>${tripTable(tripsClosed(data).slice(0, 5))}</section></section>`;
}

function reservations(data) {
  const rows = data.reservations.filter(item => reservationFilter === "all" || item.status === reservationFilter)
    .sort((a, b) => a.at - b.at).map(item => `<tr><td>${date(item.at)}</td><td>${h(item.customer)}</td>
    <td>${h(item.origin)}</td><td>${h(item.destination || "—")}</td><td>${reservationNames[item.status]}</td>
    <td><div class="action-row">${item.status === "scheduled" ? button("reserve-edit", "Editar", item.id) +
    button("reserve-go", "Despachar", item.id) + button("reserve-cancel", "Cancelar", item.id, "quiet") : ""}</div></td></tr>`).join("");
  return `${title("Reservas", button("reserve-new", "Nueva reserva", "", "primary"))}
    <div class="panel reservation-panel"><div class="demo-filters"><label>Estado<select id="reservation-filter">
      <option value="all">Todas</option>${Object.entries(reservationNames).map(([key, label]) =>
      `<option value="${key}"${key === reservationFilter ? " selected" : ""}>${label}</option>`).join("")}</select></label></div>
      <div class="table-wrap" role="region" aria-label="Reservas" tabindex="0"><table class="demo-small-table">
      <thead><tr><th>Fecha y hora</th><th>Cliente</th><th>Origen</th><th>Destino</th><th>Estado</th><th>Acciones</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="6">Sin reservas para mostrar.</td></tr>'}</tbody></table></div></div>`;
}

function history(data) {
  const word = search.toLocaleLowerCase("es-AR");
  const rows = tripsClosed(data).filter(t => [t.origin, t.destination, t.customer, MOBILES.find(m => m.id === t.mobile)?.driver]
    .some(value => (value ?? "").toLocaleLowerCase("es-AR").includes(word)));
  return `${title("Historial")}<div class="panel breakdown">
    <form class="demo-filters" id="history-filter"><label>Buscar viaje<input name="query" value="${h(search)}"
    placeholder="Origen, destino, cliente o chofer" maxlength="120"></label><button class="secondary">Buscar</button></form>
    <p class="muted">${rows.length} viajes finalizados</p>${tripTable(rows)}</div>`;
}

function analytics(data) {
  const metrics = financial(data, period);
  const graph = (heading, entries) => {
    const maximum = Math.max(1, ...entries.map(entry => entry[1]));
    return `<section class="panel graph"><h2>${heading}</h2><ul>${entries.map(([label, value]) =>
      `<li><span>${h(label)}</span><meter max="${maximum}" value="${value}" aria-label="${h(label)}"></meter><strong>${money(value)}</strong></li>`).join("")}</ul></section>`;
  };
  return `${title("Analytics")}<div class="demo-filters"><label>Período<select id="period">
    ${[[7, "Últimos 7 días"], [30, "Últimos 30 días"], [0, "Todo el historial"]].map(([key, caption]) =>
    `<option value="${key}"${period === key ? " selected" : ""}>${caption}</option>`).join("")}</select></label></div>
    <div class="demo-dashboard"><dl class="metrics">${metric("Facturación", money(metrics.gross))}
    ${metric("Cobrado", money(metrics.paid))}${metric("Viajes finalizados", metrics.count)}${metric("Ticket promedio", money(metrics.ticket))}</dl>
    <div class="demo-chart-panels analytics-section">${graph("Medios de pago", Object.entries(PAYMENTS).map(([key, label]) => [label, metrics.payments[key]]))}
    ${graph("Facturación por móvil", MOBILES.filter(m => m.driver).map(m => [`Móvil ${m.code}`, metrics.mobile[m.id] || 0]))}</div></div>`;
}

function route() {
  const hash = location.hash.slice(1);
  if (pages.has(hash)) page = hash;
  else if (!/^movil-\d+$/.test(hash) && hash !== "contenido") page = "despacho";
  for (const link of document.querySelectorAll(".demo-nav a")) {
    if (link.hash === "#" + page) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
}

function render() {
  try {
    const data = read(localStorage);
    workspace.innerHTML = { despacho: board, reservas: reservations, historial: history, analytics }[page](data);
  } catch {
    workspace.replaceChildren();
    message(notice, "No se pudieron leer los datos locales. Habilitá el almacenamiento del navegador o restaurá la demo.");
  }
  clocks();
}

function mutate(change) {
  const operation = () => {
    const data = read(localStorage);
    change(data);
    write(localStorage, data);
  };
  return navigator.locks ? navigator.locks.request(STORAGE_KEY, operation) : Promise.resolve().then(operation);
}

const input = (label, name, value = "", max = 200, required = true) =>
  `<label>${label}<input name="${name}" value="${h(value)}" maxlength="${max}"${required ? " required" : ""}></label>`;

function open(action, id, target) {
  trigger = target;
  editor = { action, id };
  const data = action === "reset" ? null : read(localStorage);
  const confirmation = (question, submit) => [question, "<p>Esta acción solo afecta a la demostración.</p>", submit];
  let spec;
  switch (action) {
    case "destination":
      spec = ["Editar destino", input("Destino", "destination", tripFor(data, id).destination, 200, false), "Guardar destino"];
      break;
    case "finish": {
      const trip = tripFor(data, id);
      spec = ["Finalizar viaje", `<label>Importe<input name="amount" inputmode="decimal" required maxlength="15"></label>
        <label>Medio de pago<select name="payment">${Object.entries(PAYMENTS).map(([key, label]) =>
          `<option value="${key}">${label}</option>`).join("")}</select></label>` +
        input("Cliente (obligatorio para cuenta corriente)", "customer", trip.customer, 120, false), "Finalizar viaje"];
      break;
    }
    case "queue":
      spec = ["Agregar pendiente", input("Origen", "origin"), "Guardar pendiente"];
      break;
    case "reserve-new":
    case "reserve-edit": {
      const item = action === "reserve-edit" ? scheduled(data, id) : {};
      spec = [item.id ? "Editar reserva" : "Nueva reserva",
        input("Cliente", "customer", item.customer, 120) + input("Origen", "origin", item.origin) +
        input("Destino", "destination", item.destination, 200, false) +
        `<label>Fecha y hora<input type="datetime-local" name="when" required value="${localInput(item.at ?? Date.now() + 60 * 60_000)}"></label>`,
        "Guardar reserva"];
      break;
    }
    case "reserve-go": {
      const available = MOBILES.filter(m => mobileState(data, m).state === "free");
      if (!available.length) throw new Error("No hay móviles libres para despachar la reserva.");
      spec = ["Despachar reserva", `<label>Móvil<select name="mobile">${available.map(m =>
        `<option value="${m.id}">${m.code} · ${h(m.driver)}</option>`).join("")}</select></label>`, "Despachar"];
      break;
    }
    case "reserve-cancel":
      scheduled(data, id);
      spec = confirmation("¿Cancelar esta reserva?", "Cancelar reserva");
      break;
    case "reset":
      spec = ["Restaurar datos originales", "<p>Se perderán tus cambios locales y volverán los datos ficticios de ejemplo.</p>",
        "Restaurar demo"];
      break;
    default: return;
  }
  const [heading, content, label] = spec;
  document.querySelector("#editor-title").textContent = heading;
  message(editorError);
  fields.innerHTML = content + `<button class="primary demo-dialog-actions">${label}</button>`;
  dialog.showModal();
}

document.addEventListener("click", async event => {
  const control = event.target.closest("[data-action]");
  if (!control || control.disabled) return;
  const { action } = control.dataset;
  const id = Number(control.dataset.id);
  message(notice);
  try {
    if (action === "start") {
      await mutate(data => startPending(data, id));
      render();
    } else open(action, id, control);
  } catch (error) {
    message(notice, error.message);
  }
});

workspace.addEventListener("submit", async event => {
  const form = event.target;
  event.preventDefault();
  const values = new FormData(form);
  if (form.id === "history-filter") {
    search = String(values.get("query") || "").trim();
    render();
    return;
  }
  if (!form.dataset.dispatch) return;
  try {
    await mutate(data => dispatch(data, Number(form.dataset.dispatch), values.get("origin")));
    message(notice);
    render();
  } catch (error) {
    message(notice, error.message);
  }
});

fields.addEventListener("submit", async event => {
  event.preventDefault();
  const { action, id } = editor;
  const values = Object.fromEntries(new FormData(fields));
  const operations = {
    destination: data => setDestination(data, id, values.destination),
    finish: data => finish(data, id, values),
    queue: data => dispatch(data, id, values.origin, { queue: true }),
    "reserve-new": data => saveReservation(data, null, values),
    "reserve-edit": data => saveReservation(data, id, values),
    "reserve-go": data => dispatchReservation(data, id, Number(values.mobile)),
    "reserve-cancel": data => cancelReservation(data, id),
  };
  try {
    if (action === "reset") {
      const reset = () => write(localStorage, seed());
      if (navigator.locks) await navigator.locks.request(STORAGE_KEY, reset);
      else reset();
      search = "";
      reservationFilter = "scheduled";
      period = 7;
    } else await mutate(operations[action]);
    dialog.close();
    message(notice);
    render();
  } catch (error) {
    message(editorError, error.message);
  }
});

workspace.addEventListener("change", event => {
  if (event.target.id === "reservation-filter") reservationFilter = event.target.value;
  else if (event.target.id === "period") period = Number(event.target.value);
  else return;
  const id = event.target.id;
  render();
  document.getElementById(id)?.focus();
});
document.querySelector("#dismiss").addEventListener("click", () => dialog.close());
dialog.addEventListener("close", () => {
  if (trigger?.isConnected) trigger.focus();
  else workspace.querySelector("h1")?.scrollIntoView({ block: "nearest" });
});
function applyTheme(mode) {
  document.documentElement.dataset.theme = mode;
  theme.setAttribute("aria-pressed", String(mode === "dark"));
  theme.textContent = mode === "dark" ? "Tema claro" : "Tema oscuro";
}
try { applyTheme(localStorage.getItem(STORAGE_KEY + "-theme") === "dark" ? "dark" : "light"); } catch {}
theme.addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  try { localStorage.setItem(STORAGE_KEY + "-theme", next); } catch {}
  applyTheme(next);
});
window.addEventListener("storage", event => {
  if (event.key === STORAGE_KEY && !dialog.open) render();
});
window.addEventListener("hashchange", () => { route(); render(); });
document.addEventListener("visibilitychange", clocks);
route();
render();
