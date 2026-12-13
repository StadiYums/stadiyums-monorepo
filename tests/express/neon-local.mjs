// Injected only into the test server. Every application SQL statement still runs in PostgreSQL.
import pg from "pg";
const url = new URL(process.env.EXPRESS_TEST_PG_URL ?? "invalid:");
if (!["127.0.0.1","localhost"].includes(url.hostname) || url.pathname !== "/stadiyums_express_test") {
  throw new Error("Express tests require the dedicated local stadiyums_express_test database");
}
const pool = new pg.Pool({connectionString:url.href,max:8});
const original = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (new URL(raw).hostname !== "api.test-db.invalid") return original(input,init);
  try {
    const {query,params} = JSON.parse(init.body);
    const r=await pool.query({text:query,values:params,rowMode:"array",types:{getTypeParser:()=>String}});
    return Response.json({rows:r.rows,fields:r.fields,rowCount:r.rowCount,command:r.command});
  } catch(e){
    // PostgreSQL reports errors through the same boundary as the hosted driver.
    return Response.json({message:e.message,code:e.code??"XX000"},{status:400});
  }
};
