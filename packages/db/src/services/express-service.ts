import { createHash, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { getDb } from "../client";
import { canTransition, type ExpressRole, type ExpressStatus } from "../lib/express/policy";

const hash = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");
const db = () => getDb();
const active = (module: "stadium" | "vendor") => sql`EXISTS (SELECT 1 FROM express_licenses l
  WHERE l.stadium_id = e.stadium_id AND l.module = ${module} AND l.starts_at <= now() AND l.revoked_at IS NULL
  AND (l.expires_at IS NULL OR l.expires_at > now()))`;
type MenuItem = {id: string; name: string; available: boolean};
type Actor = {key_hash: string; stadium_id: string; event_id: string; role: ExpressRole; offer_id: string | null};
type Order = {id: string; seat: string; stand_name: string; status: ExpressStatus; version: number;
  lines: Array<{id:string; name:string; qty:number}>; created_at: string; assigned_to_me: boolean};

async function staff(key: string): Promise<Actor | undefined> {
  const r = await db().execute(sql`SELECT k.key_hash,k.stadium_id,k.event_id,k.role,k.offer_id
    FROM express_staff_keys k LEFT JOIN express_offers o ON o.id=k.offer_id
    WHERE k.key_hash=${hash(key)} AND k.revoked_at IS NULL AND k.expires_at>now()
      AND (k.role='stadium' OR (o.stadium_id=k.stadium_id AND o.event_id=k.event_id))`);
  return r.rows[0] as Actor | undefined;
}
const scope = (a: Actor) => sql`o.stadium_id=${a.stadium_id} AND o.event_id=${a.event_id} AND
 (${a.role}='stadium' OR o.id=${a.offer_id}) AND EXISTS (SELECT 1 FROM express_staff_keys k
 WHERE k.key_hash=${a.key_hash} AND k.revoked_at IS NULL AND k.expires_at>now())`;

export const expressService = {
  async menu(offer: string) {
    const r = await db().execute(sql`SELECT o.stand_name,v.name AS vendor_name,e.name AS event_name,o.menu,
      (e.accepting AND e.opens_at<=now() AND e.closes_at>now() AND ${active("stadium")} AND ${active("vendor")}) AS accepting
      FROM express_offers o JOIN express_events e ON e.stadium_id=o.stadium_id AND e.id=o.event_id
      JOIN express_vendors v ON v.stadium_id=o.stadium_id AND v.id=o.vendor_id WHERE o.id=${offer} AND o.enabled`);
    const row = r.rows[0] as {stand_name:string;vendor_name:string;event_name:string;menu:MenuItem[];accepting:boolean} | undefined;
    return row ? {...row, menu: row.menu.filter(i=>i.available).map(({id,name})=>({id,name}))} : null;
  },
  async place(input: {offer:string; id:string; token:string; seat:string; items:readonly {id:string;qty:number}[]}) {
    const {offer,id,token,seat,items} = input;
    const r = await db().execute(sql`SELECT express_create_order(${offer},${id}::uuid,${hash(token)},${seat},${JSON.stringify(items)}::jsonb) AS result`);
    return r.rows[0]?.result;
  },
  async track(id: string, token: string) {
    const r = await db().execute(sql`SELECT q.id,q.seat,q.status,q.updated_at,o.stand_name FROM express_orders q
      JOIN express_offers o ON o.id=q.offer_id WHERE q.id=${id}::uuid AND q.tracking_hash=${hash(token)}`);
    return r.rows[0] ?? null;
  },
  async queue(key: string) {
    const a=await staff(key);
    if (!a) return null;
    const r = await db().execute(sql`SELECT q.id,q.seat,q.status,q.version,q.created_at,o.stand_name,
      q.items->'lines' AS lines,COALESCE(q.runner_key_hash=${a.key_hash},false) AS assigned_to_me
      FROM express_orders q JOIN express_offers o ON o.id=q.offer_id
      WHERE ${scope(a)} AND q.status NOT IN ('delivered','cancelled')
      AND (${a.role}<>'runner' OR q.status='ready' OR q.runner_key_hash=${a.key_hash})
      ORDER BY q.created_at LIMIT 200`);
    return {role:a.role,orders:r.rows as Order[]};
  },
  async transition(key:string,id:string,version:number,to:ExpressStatus) {
    const a=await staff(key);
    if (!a) return "unauthorized";
    const prior=await db().execute(sql`SELECT q.status,q.runner_key_hash FROM express_orders q
      JOIN express_offers o ON o.id=q.offer_id WHERE q.id=${id}::uuid AND ${scope(a)}`);
    const row=prior.rows[0] as {status:ExpressStatus;runner_key_hash:string|null} | undefined;
    if (!row || !canTransition(a.role,row.status,to,row.runner_key_hash===a.key_hash)) return "denied";
    const r=await db().execute(sql`WITH changed AS (UPDATE express_orders q SET status=${to},version=q.version+1,updated_at=now(),
      delivered_at=CASE WHEN ${to}='delivered' THEN now() ELSE q.delivered_at END,
      runner_key_hash=CASE WHEN ${to}='out_for_delivery' THEN ${a.key_hash} ELSE q.runner_key_hash END
      FROM express_offers o WHERE q.offer_id=o.id AND q.id=${id}::uuid AND q.status=${row.status}
        AND q.version=${version} AND ${scope(a)} RETURNING q.id,q.version)
      INSERT INTO express_order_events(order_id,version,actor_key_hash,from_status,to_status)
      SELECT id,version,${a.key_hash},${row.status},${to} FROM changed RETURNING order_id`);
    return r.rows.length ? "updated" : "stale";
  },
  async setIntake(key:string,accepting:boolean) {
    const a=await staff(key);
    if (a?.role!=="stadium") return false;
    const r=await db().execute(sql`UPDATE express_events e SET accepting=${accepting}
      WHERE e.stadium_id=${a.stadium_id} AND e.id=${a.event_id}
      AND (NOT ${accepting} OR (${active("stadium")} AND ${active("vendor")}))
      AND EXISTS (SELECT 1 FROM express_staff_keys k WHERE k.key_hash=${a.key_hash} AND k.revoked_at IS NULL AND k.expires_at>now())
      RETURNING e.id`);
    return r.rows.length===1;
  },
  async addVendor(key:string,input:{vendor:string;stand:string;seats:string[];menu:MenuItem[];cap:number}) {
    const a=await staff(key);
    if (a?.role!=="stadium") return null;
    const vendor=randomUUID(),offer=randomUUID();
    // The CTE creates a vendor and its first offer together. Offers start disabled; SQL
    // operator review also provisions separate vendor/runner access before enabling an offer.
    const r=await db().execute(sql`WITH v AS (INSERT INTO express_vendors(stadium_id,id,name)
      SELECT e.stadium_id,${vendor},${input.vendor} FROM express_events e
      WHERE e.stadium_id=${a.stadium_id} AND e.id=${a.event_id} AND ${active("stadium")}
      AND EXISTS (SELECT 1 FROM express_staff_keys k WHERE k.key_hash=${a.key_hash} AND k.revoked_at IS NULL AND k.expires_at>now())
      RETURNING stadium_id,id)
      INSERT INTO express_offers(id,stadium_id,event_id,vendor_id,stand_name,seats,menu,max_active)
      SELECT ${offer},v.stadium_id,${a.event_id},v.id,${input.stand},
      ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(input.seats)}::jsonb)),
      ${JSON.stringify(input.menu)}::jsonb,${input.cap}
      FROM v RETURNING id`);
    return r.rows[0]?.id ?? null;
  },
};
