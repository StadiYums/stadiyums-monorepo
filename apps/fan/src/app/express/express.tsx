"use client";
import {useEffect,useState,type FormEvent} from "react";
import {useSearchParams} from "next/navigation";

type Menu = {stand_name:string;vendor_name:string;event_name:string;accepting:boolean;menu:{id:string;name:string}[]};
type Status = "received"|"preparing"|"ready"|"out_for_delivery"|"delivered"|"cancelled";
type Tracker = {id:string;seat:string;status:Status;stand_name:string};
type Ticket = {id:string;token:string;seat:string;offer:string;items:{id:string;qty:number}[]};
type Queue={role:"stadium"|"vendor"|"runner";orders:{id:string;seat:string;stand_name:string;status:Status;version:number;assigned_to_me:boolean;lines:{id:string;name:string;qty:number}[]}[]};
const labels:Record<Status,string>={received:"Order received",preparing:"Preparing your order",ready:"Ready for a runner",out_for_delivery:"On the way",delivered:"Delivered",cancelled:"Canceled"};
const errors:Record<string,string>={unavailable:"Ordering is not available right now.",seat:"Enter an eligible seat as section-row-seat, for example 101-A-4.",
  menu:"Some items are unavailable or the basket is too large.",capacity:"The stand is busy. Please try again in a few minutes.",
  seat_busy:"There’s already an active order for that seat.",conflict:"This request doesn’t match the original order.",denied:"You don’t have access to do that.",
  unauthorized:"This staff key is invalid or expired.",stale:"Someone else updated this order. The queue has been refreshed.",retry:"Connection problem. Please retry."};
const button="rounded-lg bg-slate-900 px-4 py-2 font-semibold text-white disabled:opacity-50";
const field="rounded-lg border border-slate-400 bg-white p-2 text-slate-900";
const card="space-y-3 rounded-xl border border-slate-300 p-4";
async function call<T>(data:object,key?:string):Promise<T>{
  const r=await fetch("/api/express",{method:"POST",cache:"no-store",headers:{"Content-Type":"application/json",...(key?{Authorization:`Bearer ${key}`}:{})},body:JSON.stringify(data)});
  const payload=await r.json();
  if (!r.ok) throw new Error(typeof payload.error==="string"?payload.error:"retry");
  return payload as T;
}
function message(error:unknown) {return errors[error instanceof Error?error.message:"retry"]??"Couldn’t complete that request. Please check the details and try again."; }
function newToken(){return Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,"0")).join("");}

export function Express(){
  const params=useSearchParams();
  const offer=params.get("offer")??"";
  if(params.get("staff")==="1")return <Staff/>;
  return <Fan key={offer} offer={offer}/>;
}

function Fan({offer}:{offer:string}){
  const [menu,setMenu]=useState<Menu|null>(null),[seat,setSeat]=useState(""),[qty,setQty]=useState<Record<string,number>>({});
  const [pending,setPending]=useState<Ticket|null>(null),[track,setTrack]=useState<Tracker|null>(null),[notice,setNotice]=useState(""),[busy,setBusy]=useState(false);
  const storage=`express-order:${offer}`;
  useEffect(()=>{
    let active=true;
    if(!offer)return;
    call<Menu>({action:"menu",offer}).then(m=>{if(active)setMenu(m);}).catch(e=>{if(active)setNotice(message(e));});
    void Promise.resolve().then(async ()=>{
      try {
        const saved=sessionStorage.getItem(storage);
        if(!saved || !active)return;
        const order=JSON.parse(saved) as Ticket;
        if(order.offer!==offer)return;
        setPending(order);
        const t=await call<Tracker>({action:"track",id:order.id,token:order.token});
        if(active)setTrack(t);
      } catch { /* A missing receipt may be an unconfirmed order. Keep its stable retry key. */ }
    });
    return ()=>{active=false;};
  },[offer,storage]);
  useEffect(()=>{
    if(!pending || !track || ["delivered","cancelled"].includes(track.status))return;
    let active=true;
    const refresh=()=>{
      if(document.hidden)return;
      call<Tracker>({action:"track",id:pending.id,token:pending.token}).then(t=>{if(active){setTrack(t);setNotice("");}}).catch(e=>{if(active)setNotice(message(e));});
    };
    const interval=setInterval(refresh,6000);
    return ()=>{active=false;clearInterval(interval);};
  },[pending,track?.status]); // eslint-disable-line react-hooks/exhaustive-deps
  const items=Object.entries(qty).filter(([,n])=>n>0).map(([id,qty])=>({id,qty}));
  async function submit(e:FormEvent){e.preventDefault();if(busy)return;setBusy(true);setNotice("");
    const ticket=pending??{id:crypto.randomUUID(),token:newToken(),offer,seat,items};
    setPending(ticket);try {sessionStorage.setItem(storage,JSON.stringify(ticket));} catch { /* Keep the retry key in memory. */ }
    try {
      await call({action:"place",...ticket});
      setTrack({id:ticket.id,seat:ticket.seat,status:"received",stand_name:menu?.stand_name??"Concession stand"});
    } catch(e){
      setNotice(message(e));
      if(e instanceof Error && ["seat","menu","capacity","seat_busy","unavailable","invalid"].includes(e.message)){
        setPending(null);try {sessionStorage.removeItem(storage);} catch { /* Storage is optional. */ }
      }
    } finally{setBusy(false);}
  }
  if(!offer)return <section className={card}><p>Scan the QR code at the participating stand or seating section to start.</p><a className="underline" href="/express?staff=1">Staff sign-in</a></section>;
  return <>{notice && <p role="alert">{notice}</p>}{track?<section className={card} aria-live="polite">
      <h2 className="text-2xl font-bold">{labels[track.status]}</h2><p>{track.stand_name} · Seat {track.seat}</p>
      <p>No payment was collected in the app.</p>
      {["delivered","cancelled"].includes(track.status)&&<button className={button} onClick={()=>{sessionStorage.removeItem(storage);setPending(null);setTrack(null);setQty({});}}>Start another order</button>}
    </section>:menu&&<form className={card} onSubmit={submit}>
      <h2 className="text-xl font-bold">{menu.vendor_name} · {menu.stand_name}</h2><p>{menu.event_name}. No in-app payment.</p>
      {!menu.accepting&&!pending&&<p>Ordering is closed right now.</p>}
      <label className="block">Seat (section-row-seat)<input required={!pending} pattern="[A-Za-z0-9]+-[A-Za-z0-9]+-[A-Za-z0-9]+" maxLength={26} placeholder="101-A-4" className={`ml-2 ${field}`} value={pending?.seat??seat} onChange={e=>setSeat(e.target.value)} disabled={!!pending}/></label>
      {menu.menu.map(i=><label key={i.id} className="flex items-center justify-between gap-4 border-b border-slate-200 py-2">{i.name}<select aria-label={`Quantity: ${i.name}`} className={field} value={pending?.items.find(line=>line.id===i.id)?.qty??qty[i.id]??0} onChange={e=>setQty({...qty,[i.id]:Number(e.target.value)})} disabled={!!pending}>
        {[0,1,2,3,4,5].map(n=><option key={n} value={n}>{n}</option>)}</select></label>)}
      <button className={button} disabled={busy||(!pending&&(!menu.accepting||!items.length))}>{busy?"Sending…":pending?"Retry this order":"Send order to the stand"}</button>
    </form>}</>;
}

function Staff(){
 const [key,setKey]=useState(""),[auth,setAuth]=useState(""),[queue,setQueue]=useState<Queue|null>(null),[notice,setNotice]=useState(""),[busy,setBusy]=useState(false),[created,setCreated]=useState("");
 useEffect(()=>{
  if(!auth)return;
  let active=true, getting=false;
  async function refresh(){
    if(document.hidden||getting)return;
    getting=true;
    try {const q=await call<Queue>({action:"queue"},auth);if(active)setQueue(q);}
    catch(e){if(active){setNotice(message(e));if(e instanceof Error&&e.message==="unauthorized"){setQueue(null);setAuth("");}}}
    finally{getting=false;}
  }
  void refresh();const tick=setInterval(refresh,6000);
  return ()=>{active=false;clearInterval(tick);};
 },[auth]);
 async function run(command:object,after?:(x:{offer?:string})=>void){setBusy(true);setNotice("");try{
    const data=await call<{offer?:string}>(command,auth);after?.(data);
  }catch(e){setNotice(message(e));}finally{
    try{setQueue(await call<Queue>({action:"queue"},auth));}catch(e){setNotice(message(e));}
    setBusy(false);
  }}
 if(!auth)return <form className={card} onSubmit={e=>{e.preventDefault();setNotice("");setAuth(key.trim());setKey("");}}><h2 className="font-bold">Express staff sign-in</h2>
   {notice&&<p role="alert">{notice}</p>}<label className="block">Event access key <input className={field} type="password" required value={key} onChange={e=>setKey(e.target.value)} autoComplete="off"/></label>
   <button className={button}>Open queue</button>
 </form>;
 return <section className="space-y-4"><div className="flex justify-between gap-3"><h2 className="text-xl font-bold">Order queue</h2>
   <button className={button} onClick={()=>{setAuth("");setQueue(null);setNotice("");setCreated("");}}>Sign out</button></div>
   {notice&&<p role="alert">{notice}</p>}
   {queue?.role==="stadium"&&<><div className="flex flex-wrap gap-2">
   <button className={button} disabled={busy} onClick={()=>void run({action:"intake",accepting:false},()=>setNotice("Intake paused. Existing orders stay in the queue."))}>Pause new orders</button>
   <button className={button} disabled={busy} onClick={()=>void run({action:"intake",accepting:true},()=>setNotice("Intake enabled for approved offers during the event window."))}>Enable intake</button></div>
   <details className={card}><summary className="font-semibold">Add a vendor and stand</summary>
     <form className="space-y-3" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);
       const value=(n:string)=>String(f.get(n)??"");const lines=(n:string)=>value(n).split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
       void run({action:"add-vendor",vendor:value("vendor"),stand:value("stand"),cap:Number(value("cap")),seats:lines("seats"),items:lines("menu")},r=>setCreated(r.offer??""));}}>
       <label className="block">Vendor <input className={field} name="vendor" required maxLength={100}/></label>
       <label className="block">Stand <input className={field} name="stand" required maxLength={100}/></label>
       <label className="block">Maximum active orders <input className={field} name="cap" type="number" defaultValue={10} min={1} max={100} required/></label>
       <label className="block">Approved seats, one section-row-seat per line <textarea className={`block w-full ${field}`} name="seats" required/></label>
       <label className="block">Menu items, one per line <textarea className={`block w-full ${field}`} name="menu" required/></label>
       <button className={button} disabled={busy}>Save vendor and stand</button>
     </form>
     {created&&<p role="status">Stand saved as disabled. Offer ID: <code>{created}</code>. A release operator must review and enable it.</p>}
   </details></>}
   {queue?.orders.length===0&&<p>No active orders.</p>}
   {queue?.orders.map(o=>{
    const go=(to:Status)=>void run({action:"transition",id:o.id,version:o.version,to});
    const next=queue.role==="vendor" ? o.status==="received"?"preparing":o.status==="preparing"?"ready":null
      :queue.role==="runner"?o.status==="ready"?"out_for_delivery":o.status==="out_for_delivery"&&o.assigned_to_me?"delivered":null:null;
    const actionLabel = {preparing:"Start preparing",ready:"Ready for pickup",out_for_delivery:"Claim delivery",delivered:"Mark delivered"} as const;
    return <article key={o.id} className={card}><h3 className="text-xl font-bold">Seat {o.seat}</h3><p>{o.stand_name} · {labels[o.status]}</p>
     <ul>{o.lines.map(i=><li key={i.id}>{i.qty} × {i.name}</li>)}</ul>
     {next&&<button className={button} disabled={busy} onClick={()=>go(next)}>{actionLabel[next]}</button>}
     {queue.role!=="runner"&&(["received","preparing","ready"].includes(o.status)||(queue.role==="stadium"&&o.status==="out_for_delivery"))&&<button className="ml-3 underline" disabled={busy} onClick={()=>{if(confirm("Cancel this order?"))go("cancelled");}}>Cancel order</button>}
    </article>;})}
 </section>;
}
