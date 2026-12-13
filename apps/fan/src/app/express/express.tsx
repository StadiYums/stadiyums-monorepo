"use client";
import {useCallback,useEffect,useState,type FormEvent} from "react";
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
  unauthorized:"This staff key is invalid or expired.",stale:"Someone else updated this order. The queue has been refreshed.",retry:"Connection problem. Please retry.",paused:"New orders are paused. Existing orders can still be tracked."};
const button="rounded-lg bg-slate-900 px-4 py-2 font-semibold text-white disabled:opacity-50";
const field="rounded-lg border border-slate-400 bg-white p-2 text-slate-900";
const card="space-y-3 rounded-xl border border-slate-300 p-4";
class ExpressError extends Error {
  constructor(message:string,readonly status:number){super(message);}
}
async function call<T>(data:object,key?:string,signal?:AbortSignal):Promise<T>{
  const r=await fetch("/api/express",{method:"POST",cache:"no-store",signal,headers:{"Content-Type":"application/json",...(key?{Authorization:`Bearer ${key}`}:{})},body:JSON.stringify(data)});
  const payload=await r.json();
  if (!r.ok) throw new ExpressError(typeof payload.error==="string"?payload.error:"retry",r.status);
  return payload as T;
}
function message(error:unknown) {return errors[error instanceof ExpressError?error.message:"retry"]??"Couldn’t complete that request. Please check the details and try again."; }
function newToken(){return Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,"0")).join("");}

export function Express(){
  const params=useSearchParams();
  const offer=params.get("offer")??"";
  if(params.get("staff")==="1")return <Staff/>;
  return <Fan key={offer} offer={offer}/>;
}

function Fan({offer}:{offer:string}){
  const [menu,setMenu]=useState<Menu|null>(null),[seat,setSeat]=useState(""),[qty,setQty]=useState<Record<string,number>>({});
  const [pending,setPending]=useState<Ticket|null>(null),[track,setTrack]=useState<Tracker|null>(null);
  const [notice,setNotice]=useState(""),[menuNotice,setMenuNotice]=useState(""),[busy,setBusy]=useState(false),[loaded,setLoaded]=useState(false);
  const [menuRevision,refreshMenu]=useState(0);
  const storage=`express-order:${offer}`;
  const terminal=track?.status==="delivered"||track?.status==="cancelled";

  useEffect(()=>{
    let active=true;
    void Promise.resolve().then(()=>{
      if(!active)return;
      try {
        const saved=sessionStorage.getItem(storage);
        if(saved){
          const ticket=JSON.parse(saved) as Ticket;
          if(ticket.offer===offer && typeof ticket.id==="string" && typeof ticket.token==="string" && Array.isArray(ticket.items))setPending(ticket);
        }
      } catch { /* If storage is unavailable, keep the ticket in memory. */ }
      setLoaded(true);
    });
    return ()=>{active=false;};
  },[offer,storage]);

  useEffect(()=>{
    if(!offer || pending)return;
    const controller=new AbortController();
    let getting=false;
    async function refresh(){
      if(document.hidden||getting)return;
      getting=true;
      try {
        const next=await call<Menu>({action:"menu",offer},undefined,controller.signal);
        if(controller.signal.aborted)return;
        setMenu(next);
        setMenuNotice("");
        const available=new Set(next.menu.map(item=>item.id));
        setQty(previous=>Object.fromEntries(Object.entries(previous).filter(([id])=>available.has(id))));
      } catch(e) {
        if(!controller.signal.aborted){setMenu(null);setMenuNotice(message(e));}
      } finally {getting=false;}
    }
    void refresh();
    const tick=setInterval(refresh,6000);
    document.addEventListener("visibilitychange",refresh);
    return ()=>{controller.abort();clearInterval(tick);document.removeEventListener("visibilitychange",refresh);};
  },[offer,pending,menuRevision]);

  useEffect(()=>{
    if(!pending || busy || terminal)return;
    const controller=new AbortController();
    let getting=false;
    async function recover(ticket:Ticket){
      if(document.hidden||getting)return;
      getting=true;
      try {
        const t=await call<Tracker>({action:"track",id:ticket.id,token:ticket.token},undefined,controller.signal);
        if(!controller.signal.aborted){setTrack(t);setNotice("");}
      } catch { /* Keep polling with the original credentials even if the menu is disabled. */ }
      finally {getting=false;}
    }
    const refresh=()=>{void recover(pending);};
    refresh();
    const tick=setInterval(refresh,6000);
    document.addEventListener("visibilitychange",refresh);
    return ()=>{controller.abort();clearInterval(tick);document.removeEventListener("visibilitychange",refresh);};
  },[pending,busy,terminal]);

  const items=Object.entries(qty).filter(([id,n])=>n>0 && menu?.menu.some(item=>item.id===id)).map(([id,qty])=>({id,qty}));
  function clearTicket(){
    setPending(null);
    try {sessionStorage.removeItem(storage);} catch { /* Storage is optional. */ }
  }
  async function submit(e:FormEvent){
    e.preventDefault();
    if(busy||!loaded||(!pending&&(!menu?.accepting||!items.length)))return;
    setBusy(true);setNotice("");
    const ticket=pending??{id:crypto.randomUUID(),token:newToken(),offer,seat,items};
    setPending(ticket);
    try {sessionStorage.setItem(storage,JSON.stringify(ticket));} catch { /* Keep the retry key in memory. */ }
    try {
      await call({action:"place",...ticket});
      setTrack({id:ticket.id,seat:ticket.seat,status:"received",stand_name:menu?.stand_name??"Concession stand"});
    } catch(e) {
      setNotice(message(e));
      // Only an explicit rejection by the place endpoint can clear the original
      // receipt credentials. Network failures, 5xx, and paused intake cannot.
      if(e instanceof ExpressError && (
        (e.status===400 && ["seat","menu","invalid"].includes(e.message)) ||
        (e.status===409 && ["seat","menu","capacity","seat_busy","unavailable"].includes(e.message))
      )){
        clearTicket();setMenu(null);refreshMenu(n=>n+1);
      }
    } finally {setBusy(false);}
  }
  if(!offer)return <section className={card}><p>Scan the QR code at the participating stand or seating section to start.</p><a className="underline" href="/express?staff=1">Staff sign-in</a></section>;
  if(!loaded)return <p>Checking for an existing order…</p>;
  return <>{notice && <p role="alert">{notice}</p>}{track?<section className={card} aria-live="polite">
      <h2 className="text-2xl font-bold">{labels[track.status]}</h2><p>{track.stand_name} · Seat {track.seat}</p>
      <p>No payment was collected in the app.</p>
      {terminal&&<button className={button} onClick={()=>{clearTicket();setTrack(null);setMenu(null);setQty({});}}>Start another order</button>}
    </section>:pending?<form className={card} onSubmit={submit}>
      <h2 className="text-xl font-bold">Checking your order</h2>
      <p>Seat {pending.seat}. Keep this tab open. A retry sends the same order, not a second one.</p>
      <button className={button} disabled={busy}>{busy?"Sending…":"Retry this order"}</button>
    </form>:menu?<form className={card} onSubmit={submit}>
      <h2 className="text-xl font-bold">{menu.vendor_name} · {menu.stand_name}</h2><p>{menu.event_name}. No in-app payment.</p>
      {!menu.accepting&&<p>Ordering is closed right now.</p>}
      <label className="block">Seat (section-row-seat)<input required pattern="[A-Za-z0-9]+-[A-Za-z0-9]+-[A-Za-z0-9]+" maxLength={26} placeholder="101-A-4" className={`ml-2 ${field}`} value={seat} onChange={e=>setSeat(e.target.value)}/></label>
      {menu.menu.map(i=><label key={i.id} className="flex items-center justify-between gap-4 border-b border-slate-200 py-2">{i.name}<select aria-label={`Quantity: ${i.name}`} className={field} value={qty[i.id]??0} onChange={e=>setQty({...qty,[i.id]:Number(e.target.value)})}>
        {[0,1,2,3,4,5].map(n=><option key={n} value={n}>{n}</option>)}</select></label>)}
      <button className={button} disabled={busy||!menu.accepting||!items.length}>Send order to the stand</button>
    </form>:<section className={card}><p>{menuNotice||"Loading the menu…"}</p><button className={button} onClick={()=>refreshMenu(n=>n+1)}>Refresh menu</button></section>}</>;
}

function Staff(){
  const [key,setKey]=useState(""),[auth,setAuth]=useState(""),[notice,setNotice]=useState("");
  const exit=useCallback((message="")=>{setAuth("");setNotice(message);},[]);
  if(auth)return <StaffSession key={auth} auth={auth} exit={exit}/>;
  return <form className={card} onSubmit={e=>{e.preventDefault();setNotice("");setAuth(key.trim());setKey("");}}><h2 className="font-bold">Express staff sign-in</h2>
    {notice&&<p role="alert">{notice}</p>}<label className="block">Event access key <input className={field} type="password" required value={key} onChange={e=>setKey(e.target.value)} autoComplete="off"/></label>
    <button className={button}>Open queue</button>
  </form>;
}

function StaffSession({auth,exit}:{auth:string;exit:(notice?:string)=>void}){
 const [queue,setQueue]=useState<Queue|null>(null),[notice,setNotice]=useState(""),[busy,setBusy]=useState(false),[created,setCreated]=useState("");
 const [session]=useState(()=>new AbortController());
 // This child is unmounted per sign-out, so the next key never inherits its state.
 // Abort outstanding requests synchronously on sign-out as well.
 function signOut(text=""){session.abort();exit(text);}
 useEffect(()=>{
  const poll=new AbortController();
  let getting=false;
  async function refresh(){
    if(document.hidden||getting||session.signal.aborted)return;
    getting=true;
    try {
      const q=await call<Queue>({action:"queue"},auth,poll.signal);
      if(!poll.signal.aborted&&!session.signal.aborted)setQueue(q);
    } catch(e){
      if(!poll.signal.aborted&&!session.signal.aborted){
        if(e instanceof ExpressError && e.status===401){session.abort();exit(message(e));}
        else setNotice(message(e));
      }
    } finally{getting=false;}
  }
  if(!busy)void refresh();const tick=busy?undefined:setInterval(refresh,6000);
  return ()=>{poll.abort();clearInterval(tick);};
 },[auth,busy,exit,session]);
 async function run(command:object,after?:(x:{offer?:string})=>void){
   if(busy||!queue||session.signal.aborted)return;
   setBusy(true);setNotice("");
   try{
    const data=await call<{offer?:string}>(command,auth,session.signal);
    if(!session.signal.aborted)after?.(data);
   }catch(e){
    if(!session.signal.aborted){
      if(e instanceof ExpressError && e.status===401)signOut(message(e));
      else setNotice(message(e));
    }
   }finally{
    if(!session.signal.aborted)setBusy(false);
   }
 }
 return <section className="space-y-4"><div className="flex justify-between gap-3"><h2 className="text-xl font-bold">Order queue</h2>
   <button className={button} onClick={()=>signOut()}>Sign out</button></div>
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
