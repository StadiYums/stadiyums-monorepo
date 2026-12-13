export const EXPRESS_MODULES = ["stadium", "vendor", "payments"] as const;
export type ExpressModule = typeof EXPRESS_MODULES[number];

export const EXPRESS_ROLES = ["stadium", "vendor", "runner"] as const;
export type ExpressRole = typeof EXPRESS_ROLES[number];
export type ExpressStatus = "received" | "preparing" | "ready" | "out_for_delivery" | "delivered" | "cancelled";

export function canTransition(role: ExpressRole, from: ExpressStatus, to: ExpressStatus, ownsRun: boolean) {
  if (to === "cancelled") return (role === "stadium" || role === "vendor") && (["received","preparing","ready"].includes(from) || (role === "stadium" && from === "out_for_delivery"));
  if (role === "vendor") return (from === "received" && to === "preparing") || (from === "preparing" && to === "ready");
  if (role === "runner") return (from === "ready" && to === "out_for_delivery") || (ownsRun && from === "out_for_delivery" && to === "delivered");
  return false;
}

export function seatKey(value: string) {
  const canonical = value.trim().toUpperCase();
  return /^[A-Z0-9]{1,8}-[A-Z0-9]{1,8}-[A-Z0-9]{1,8}$/.test(canonical) ? canonical : null;
}

export function normalizeItems(items: readonly {id: string; qty: number}[]) {
  if (items.length < 1 || items.length > 8 || items.some(i => !/^[a-zA-Z0-9_-]{1,64}$/.test(i.id) || !Number.isInteger(i.qty) || i.qty < 1 || i.qty > 5)) return null;
  if (new Set(items.map(i => i.id)).size !== items.length || items.reduce((n,i) => n+i.qty,0)>12) return null;
  return items.map(({id,qty}) => ({id,qty})).sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}
