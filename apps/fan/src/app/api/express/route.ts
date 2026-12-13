import { z } from "zod";
import { expressService, normalizeItems, seatKey } from "@stadiyums/db";

export const runtime = "nodejs";

const uuid = z.string().uuid();
const secret = z.string().regex(/^[a-f0-9]{64}$/);
const staffHeaders = (request:Request) => secret.safeParse(request.headers.get("authorization")?.replace(/^Bearer /,""));
const actions = z.discriminatedUnion("action",[
  z.object({action:z.literal("menu"),offer:uuid}),
  z.object({action:z.literal("place"),offer:uuid,id:uuid,token:secret,seat:z.string().max(40),items:z.array(z.object({id:z.string().max(64),qty:z.number()})).max(8)}),
  z.object({action:z.literal("track"),id:uuid,token:secret}),
  z.object({action:z.literal("queue")}),
  z.object({action:z.literal("transition"),id:uuid,version:z.number().int().min(0).max(2147483646),to:z.enum(["preparing","ready","out_for_delivery","delivered","cancelled"])}),
  z.object({action:z.literal("intake"),accepting:z.boolean()}),
  z.object({action:z.literal("add-vendor"),vendor:z.string().trim().min(1).max(100),stand:z.string().trim().min(1).max(100),
    cap:z.number().int().min(1).max(100),seats:z.array(z.string().max(40)).min(1).max(200),
    items:z.array(z.string().trim().min(1).max(100)).min(1).max(20)}),
]);
const reply = (value:unknown,status=200) => Response.json(value,{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
const error = (code:string,status:number) => reply({error:code},status);

export async function POST(request:Request) {
  if (process.env.EXPRESS_DEPLOYMENT !== "true") return error("unavailable",404);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return error("invalid",415);
  const origin=request.headers.get("origin");
  const expectedOrigin=process.env.EXPRESS_SITE_ORIGIN;
  if (!expectedOrigin || origin !== expectedOrigin) return error("denied",403);
  const reader=request.body?.getReader();
  if (!reader) return error("invalid",400);
  const decoder=new TextDecoder();
  let body="", bytes=0;
  try {
    for (;;) {
      const part=await reader.read();
      if (part.done) break;
      bytes+=part.value.byteLength;
      if(bytes>16384) {await reader.cancel();return error("invalid",413);}
      body+=decoder.decode(part.value,{stream:true});
    }
    body+=decoder.decode();
  } catch {return error("invalid",400);}
  let input: unknown;
  try {input=JSON.parse(body);} catch {return error("invalid",400);}
  const p=actions.safeParse(input);
  if (!p.success) return error("invalid",400);
  const a=p.data;
  const accepting=process.env.EXPRESS_ORDERING_ENABLED === "true";
  if(!accepting && (a.action==="place" || (a.action==="intake" && a.accepting))) return error("paused",503);
  try {
    if(a.action==="menu") {
      const data=await expressService.menu(a.offer);
      return data?reply({...data,accepting:accepting && data.accepting}):error("unavailable",404);
    }
    if(a.action==="track") {
      const data=await expressService.track(a.id,a.token);
      return data?reply(data):error("unavailable",404);
    }
    if(a.action==="place") {
      const seat=seatKey(a.seat), items=normalizeItems(a.items);
      if(!seat || !items) return error(!seat?"seat":"menu",400);
      const result=await expressService.place({...a,seat,items});
      if(typeof result!=="string")return error("retry",503);
      return result==="accepted"?reply({id:a.id}):error(result,409);
    }
    const s=staffHeaders(request);
    if(!s.success) return error("unauthorized",401);
    if(a.action==="queue") {
      const data=await expressService.queue(s.data);
      return data?reply(data):error("unauthorized",401);
    }
    if(a.action==="intake") return (await expressService.setIntake(s.data,a.accepting))?reply({ok:true}):error("denied",403);
    if(a.action==="transition") {
      const result=await expressService.transition(s.data,a.id,a.version,a.to);
      return result==="updated"?reply({ok:true}):error(result,result==="stale"?409:403);
    }
    const seats=a.seats.map(seatKey);
    if(seats.some(x=>x===null) || new Set(seats).size!==seats.length) return error("seat",400);
    const offer=await expressService.addVendor(s.data,{...a,seats:seats as string[],menu:a.items.map((name,i)=>({id:`item-${i+1}`,name,available:true}))});
    return offer?reply({offer}):error("denied",403);
  } catch {
    // Never log request bodies, scopes, staff credentials or fan tracking tokens.
    console.error("Express operation failed",a.action);
    return error("retry",503);
  }
}
