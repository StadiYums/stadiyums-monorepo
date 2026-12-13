import { expect, test } from "@playwright/test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import pg from "pg";

const origin="http://127.0.0.1:3310", paused="http://127.0.0.1:3311";
const offer="11111111-1111-4111-8111-111111111111";
const otherOffer="22222222-2222-4222-8222-222222222222";
const vendorKey="b".repeat(64),otherKey="e".repeat(64);
const menu={event_name:"Test event",vendor_name:"Test vendor",stand_name:"Test stand",accepting:true,menu:[{id:"snack",name:"Test snack"}]};

test("staging lifecycle: persisted orders, concurrent retries and runner claims, scope, and paused tracking",async({request})=>{
  const url=new URL(process.env.EXPRESS_TEST_PG_URL);
  if(!["127.0.0.1","localhost"].includes(url.hostname)||url.pathname!=="/stadiyums_express_test")throw new Error("Expected a disposable local test DB");
  const db=new pg.Client({connectionString:url.href});
  await db.connect();
  try {
    await db.query(await readFile("packages/db/src/migrations/0001_express_delivery.sql","utf8"));
    await db.query(`
      INSERT INTO express_stadiums VALUES ('test','Test Venue'),('other','Other Venue');
      INSERT INTO express_licenses(stadium_id,module) VALUES ('test','stadium'),('test','vendor'),('other','stadium'),('other','vendor');
      INSERT INTO express_vendors VALUES ('test','first','Vendor'),('other','first','Other vendor');
      INSERT INTO express_events VALUES ('test','event','Test Game',now()-interval '1 hour',now()+interval '1 hour',true),
        ('other','event','Other Game',now()-interval '1 hour',now()+interval '1 hour',true);
    `);
    for(const [id,stadium] of [[offer,"test"],[otherOffer,"other"]]){
      await db.query(`INSERT INTO express_offers VALUES ($1,$2,'event','first','Stand',
        array['101-A-1','101-A-2'],'[{"id":"snack","name":"Test snack","available":true}]',1,true)`,[id,stadium]);
    }
    // Test fixtures only, never deploy these deterministic tokens.
    for(const [chr,stadium,role,id] of [
      ["b","test","vendor",offer],["c","test","runner",offer],["d","test","runner",offer],["e","other","vendor",otherOffer]
    ]){
      const digest=createHash("sha256").update(chr.repeat(64)).digest("hex");
      await db.query("INSERT INTO express_staff_keys VALUES ($1,$2,'event',$3,$4,now()+interval '2 hours',NULL)",[digest,stadium,role,id]);
    }
    const call=async(data,key,host=origin)=>{
      const response=await request.post(host+"/api/express",{data,headers:{Origin:host,...(key?{Authorization:`Bearer ${key}`}:{})}});
      return {code:response.status(),body:await response.json()};
    };
    const order={action:"place",offer,id:randomUUID(),token:randomBytes(32).toString("hex"),seat:"101-A-1",items:[{id:"snack",qty:1}]};
    const track={action:"track",id:order.id,token:order.token};
    expect((await request.get(paused+"/order")).status()).toBe(404);
    expect((await call({action:"menu",offer},undefined,paused)).body.accepting).toBe(false);
    expect((await call(order,undefined,paused)).code).toBe(503);
    const submissions=await Promise.all([call(order),call(order)]);
    expect(submissions.map(r=>r.body.id)).toEqual([order.id,order.id]);
    expect((await call({...order,id:randomUUID(),seat:"101-A-2"})).body.error).toBe("capacity");
    expect((await call({...track,token:"0".repeat(64)})).code).toBe(404);
    expect((await call({action:"queue"},otherKey)).body.orders).toEqual([]);
    const move=(to,version,key,host=origin)=>call({action:"transition",id:order.id,to,version},key,host);
    expect((await move("preparing",0,otherKey)).code).toBe(403);
    expect((await move("preparing",0,vendorKey,paused)).code).toBe(200);
    expect((await move("ready",1,vendorKey)).code).toBe(200);
    const runners=["c".repeat(64),"d".repeat(64)];
    const claims=await Promise.all(runners.map(key=>move("out_for_delivery",2,key)));
    expect(claims.filter(x=>x.code===200)).toHaveLength(1);
    const winner=claims.findIndex(x=>x.code===200);
    expect((await move("delivered",3,runners[1-winner])).code).toBe(403);
    expect((await move("delivered",3,runners[winner],paused)).code).toBe(200);
    expect((await call(track,undefined,paused)).body.status).toBe("delivered");
    const count=await db.query("SELECT count(*)::int AS n FROM express_orders WHERE id=$1",[order.id]);
    expect(count.rows[0].n).toBe(1);
    const audit=await db.query("SELECT to_status FROM express_order_events WHERE order_id=$1 ORDER BY version",[order.id]);
    expect(audit.rows.map(x=>x.to_status)).toEqual(["preparing","ready","out_for_delivery","delivered"]);
  } finally {await db.end();}
});

test("shared device does not show the previous staff queue during sign-in",async({page})=>{
  let releaseAction,releaseOther;
  const action=new Promise(r=>{releaseAction=r;});
  const other=new Promise(r=>{releaseOther=r;});
  let started;
  const actionStarted=new Promise(r=>{started=r;});
  await page.route("**/api/express",async route=>{
    const request=route.request(), payload=request.postDataJSON();
    if(payload.action==="intake"){started();await action;await route.fulfill({json:{ok:true}}).catch(()=>{});return;}
    if(request.headers().authorization===`Bearer ${vendorKey}`){
      await route.fulfill({json:{role:"stadium",orders:[{id:randomUUID(),seat:"101-A-1",stand_name:"First venue",status:"received",version:0,lines:[]}]}});
    }else {
      await other;
      await route.fulfill({json:{role:"vendor",orders:[]}}).catch(()=>{});
    }
  });
  try {
    await page.goto("/express?staff=1");
    await page.getByLabel("Event access key").fill(vendorKey);
    await page.getByRole("button",{name:"Open queue"}).click();
    await expect(page.getByText("First venue")).toBeVisible();
    await page.getByRole("button",{name:"Pause new orders"}).click();
    await actionStarted;
    await page.getByRole("button",{name:"Sign out"}).click();
    await page.getByLabel("Event access key").fill(otherKey);
    await page.getByRole("button",{name:"Open queue"}).click();
    releaseAction();
    // Keep the next session unresolved while the previous response is released.
    await page.waitForTimeout(300);
    await expect(page.getByText("First venue")).toHaveCount(0);
    await expect(page.getByRole("button",{name:"Pause new orders"})).toHaveCount(0);
    releaseOther();
    await expect(page.getByText("No active orders.")).toBeVisible();
  } finally {releaseAction();releaseOther();}
});

test("lost order response and a paused retry preserve the receipt without a menu",async({page})=>{
  const placements=[];
  let receiptAvailable=false;
  await page.route("**/api/express",async route=>{
    const p=route.request().postDataJSON();
    if(p.action==="menu"){
      await route.fulfill(placements.length?{status:404,json:{error:"unavailable"}}:{json:menu});
    }else if(p.action==="place"){
      placements.push(p);
      if(placements.length===1)await route.abort("failed");
      else {receiptAvailable=true;await route.fulfill({status:503,json:{error:"unavailable"}});}
    }else {
      if(!receiptAvailable){await route.fulfill({status:503,json:{error:"retry"}});return;}
      await route.fulfill({json:{id:placements[0].id,seat:"101-A-1",status:"preparing",stand_name:"Test stand"}});
    }
  });
  await page.goto(`/express?offer=${offer}`);
  await page.getByLabel("Seat (section-row-seat)").fill("101-A-1");
  await page.getByLabel("Quantity: Test snack").selectOption("1");
  await page.getByRole("button",{name:"Send order to the stand"}).click();
  await expect(page.getByText("Connection problem. Please retry.")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Checking your order")).toBeVisible();
  await page.getByRole("button",{name:"Retry this order"}).click();
  await expect(page.getByText("Preparing your order")).toBeVisible({timeout:10_000});
  expect(placements).toHaveLength(2);
  expect(placements[1]).toEqual(placements[0]);
});

test("menu refresh reopens ordering and removes a sold-out selection",async({page})=>{
  let accepting=false,soldOut=false;
  await page.route("**/api/express",async route=>{
    const p=route.request().postDataJSON();
    if(p.action==="menu")await route.fulfill({json:{...menu,accepting,menu:soldOut?[]:menu.menu}});
    else {soldOut=true;await route.fulfill({status:409,json:{error:"menu"}});}
  });
  await page.goto(`/express?offer=${offer}`);
  await expect(page.getByText("Ordering is closed right now.")).toBeVisible();
  accepting=true;
  await expect(page.getByText("Ordering is closed right now.")).toHaveCount(0,{timeout:10_000});
  await page.getByLabel("Seat (section-row-seat)").fill("101-A-1");
  await page.getByLabel("Quantity: Test snack").selectOption("1");
  await page.getByRole("button",{name:"Send order to the stand"}).click();
  await expect(page.getByText("Some items are unavailable or the basket is too large.")).toBeVisible();
  await expect(page.getByLabel("Quantity: Test snack")).toHaveCount(0);
  await expect(page.getByRole("button",{name:"Send order to the stand"})).toBeDisabled();
});
