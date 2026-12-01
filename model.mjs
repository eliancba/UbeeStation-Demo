const MINUTE = 60_000;
export const DAY = 1_440 * MINUTE;
export const STORAGE_KEY = "ubeestation-demo-web-v1";
export const PAYMENTS = { cash: "Efectivo", transfer: "Transferencia", account: "Cuenta corriente" };
export const MOBILES = Object.freeze([
  { id: 1, code: "01", driver: "Carlos Demo" },
  { id: 2, code: "02", driver: "Sofía Demo" },
  { id: 3, code: "03", driver: "Marina Demo" },
  { id: 4, code: "04", driver: "Andrés Demo" },
  { id: 5, code: "05", driver: "Lucía Demo" },
  { id: 6, code: "06", driver: "" },
  { id: 7, code: "07", driver: "", disabled: true },
].map(Object.freeze));
const text = (value, max = 200) => String(value ?? "").trim().slice(0, max);

export function seed(now = Date.now()) {
  const trip = (id, mobile, origin, destination, age, props = {}) => ({
    id, mobile, origin, destination, createdAt: now - age * MINUTE, startedAt: now - age * MINUTE,
    status: "active", ...props,
  });
  return { version: 1, trips: [
    trip(1, 1, "Calle de prueba 123", "Terminal ficticia", 7),
    trip(2, 2, "Plaza de prueba 45", "", 3),
    trip(3, 3, "Galería ficticia", "Avenida de prueba 200", 40, {
      status: "completed", endedAt: now - 31 * MINUTE, amount: 125050, payment: "cash", customer: "",
    }),
    trip(4, 4, "Avenida de prueba 500", "", 24, {
      status: "completed", endedAt: now - 14 * MINUTE, amount: 230000, payment: "transfer", customer: "",
    }),
    trip(5, 1, "Origen ficticio en espera", "", 2, { status: "pending", startedAt: null }),
  ], reservations: [
    { id: 6, customer: "Cliente Demo A", origin: "Plaza ficticia Norte", destination: "Terminal ficticia",
      at: now + 30 * MINUTE, status: "scheduled" },
    { id: 7, customer: "Cliente Demo B", origin: "Calle de prueba 400", destination: "",
      at: now + 90 * MINUTE, status: "scheduled" },
  ], next: 8 };
}

export function read(storage, now = Date.now()) {
  const value = storage.getItem(STORAGE_KEY);
  if (value === null) return write(storage, seed(now));
  const data = JSON.parse(value);
  if (data?.version !== 1 || !Array.isArray(data.trips) || !Array.isArray(data.reservations) ||
      !Number.isSafeInteger(data.next) || data.next < 1) throw new Error("Los datos locales no se pudieron leer.");
  return data;
}

export function write(storage, data) {
  storage.setItem(STORAGE_KEY, JSON.stringify(data));
  return data;
}

export function mobileState(data, mobile) {
  const active = data.trips.find(trip => trip.mobile === mobile.id && trip.status === "active");
  const queue = data.trips.filter(trip => trip.mobile === mobile.id && trip.status === "pending");
  return { active, queue, state: mobile.disabled ? "disabled" : !mobile.driver ? "unassigned" :
    active ? "active" : queue.length ? "waiting" : "free" };
}

function require(condition, message) {
  if (!condition) throw new Error(message);
}

export function dispatch(data, mobileId, origin, { destination = "", queue = false, now = Date.now() } = {}) {
  const mobile = MOBILES.find(item => item.id === mobileId);
  require(mobile?.driver && !mobile.disabled, "El móvil no está disponible.");
  const current = mobileState(data, mobile);
  require(queue || current.state === "free", "El móvil ya tiene un viaje o pendientes.");
  origin = text(origin);
  require(origin, "Completá el origen.");
  const trip = { id: data.next++, mobile: mobileId, origin, destination: text(destination),
    createdAt: now, startedAt: queue ? null : now, status: queue ? "pending" : "active" };
  data.trips.push(trip);
  return trip;
}

export function startPending(data, mobileId, now = Date.now()) {
  const mobile = MOBILES.find(item => item.id === mobileId);
  require(mobile, "El móvil no existe.");
  const current = mobileState(data, mobile);
  require(current.state === "waiting", "No hay pendientes disponibles para iniciar.");
  const trip = current.queue[0];
  Object.assign(trip, { status: "active", startedAt: now });
  return trip;
}

export function tripFor(data, id, status = "active") {
  const trip = data.trips.find(item => item.id === id && item.status === status);
  require(trip, "El viaje ya cambió de estado.");
  return trip;
}

export function setDestination(data, id, destination) {
  tripFor(data, id).destination = text(destination);
}

export function finish(data, id, { amount, payment, customer }, now = Date.now()) {
  const trip = tripFor(data, id);
  const value = text(amount, 15).replace(",", ".");
  require(/^\d{1,8}(?:\.\d{1,2})?$/.test(value), "Ingresá un importe válido.");
  require(Object.hasOwn(PAYMENTS, payment), "Elegí un medio de pago.");
  customer = text(customer, 120);
  require(payment !== "account" || customer, "Cuenta corriente requiere un cliente.");
  Object.assign(trip, { status: "completed", amount: Math.round(Number(value) * 100),
    payment, customer, endedAt: Math.max(now, trip.startedAt) });
}

export function scheduled(data, id) {
  const reservation = data.reservations.find(item => item.id === id && item.status === "scheduled");
  require(reservation, "La reserva ya no está programada.");
  return reservation;
}

export function saveReservation(data, id, fields, now = Date.now()) {
  const { customer, origin, destination, when } = fields;
  const current = id ? scheduled(data, id) : null;
  const at = new Date(when).getTime();
  require(text(customer, 120) && text(origin), "Completá el cliente y el origen.");
  require(Number.isFinite(at) && (at > now || (current && Math.abs(at - current.at) < MINUTE)),
    "Elegí una fecha y hora futuras.");
  const record = { customer: text(customer, 120), origin: text(origin), destination: text(destination), at };
  if (current) Object.assign(current, record);
  else data.reservations.push({ id: data.next++, ...record, status: "scheduled" });
}

export function cancelReservation(data, id) {
  scheduled(data, id).status = "cancelled";
}

export function dispatchReservation(data, id, mobile, now = Date.now()) {
  const reservation = scheduled(data, id);
  const trip = dispatch(data, mobile, reservation.origin, { destination: reservation.destination, now });
  trip.customer = reservation.customer;
  reservation.status = "dispatched";
  return trip;
}

export function financial(data, days, now = Date.now()) {
  const cutoff = days ? now - days * DAY : 0;
  const trips = data.trips.filter(trip => trip.status === "completed" && trip.endedAt >= cutoff);
  const payments = { cash: 0, transfer: 0, account: 0 };
  const mobile = {};
  for (const trip of trips) {
    payments[trip.payment] += trip.amount;
    mobile[trip.mobile] = (mobile[trip.mobile] || 0) + trip.amount;
  }
  const gross = payments.cash + payments.transfer + payments.account;
  return { gross, paid: payments.cash + payments.transfer, payments, mobile, count: trips.length,
    ticket: trips.length ? Math.round(gross / trips.length) : 0 };
}
