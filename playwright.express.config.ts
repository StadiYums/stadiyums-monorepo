import { defineConfig } from "@playwright/test";
import { resolve } from "node:path";

const origin="http://127.0.0.1:3310";
const paused="http://127.0.0.1:3311";
const db=process.env.EXPRESS_TEST_PG_URL??"postgresql://express_test:express_test@127.0.0.1:5432/stadiyums_express_test";
const env={
  EXPRESS_DEPLOYMENT:"true",
  EXPRESS_SITE_ORIGIN:origin,
  DATABASE_URL:"postgresql://unused:unused@ep.test-db.invalid/stadiyums_express_test",
  NODE_OPTIONS:`--import=${resolve("tests/express/neon-local.mjs")}`,
  EXPRESS_TEST_PG_URL:db,
};
process.env.EXPRESS_TEST_PG_URL=db;
export default defineConfig({
  testDir:"tests/express",
  workers:1,
  use:{baseURL:origin,launchOptions:{executablePath:process.env.EXPRESS_TEST_CHROMIUM}},
  webServer:[
    {command:"pnpm --filter @stadiyums/fan exec next start -H 127.0.0.1 -p 3310",url:origin+"/express",env:{...env,EXPRESS_ORDERING_ENABLED:"true"}},
    {command:"pnpm --filter @stadiyums/fan exec next start -H 127.0.0.1 -p 3311",url:paused+"/express",env:{...env,EXPRESS_SITE_ORIGIN:paused,EXPRESS_ORDERING_ENABLED:"false"}},
  ],
});
