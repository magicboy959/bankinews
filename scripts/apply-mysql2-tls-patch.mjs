import path from "node:path";
import { createRequire } from "node:module";
import { applyMysql2TlsPatch } from "./mysql2-tls-patch.mjs";

const require = createRequire(import.meta.url);
const packageRoot = path.dirname(require.resolve("mysql2/package.json"));
const result = await applyMysql2TlsPatch(packageRoot);
console.log(`mysql2 ${result.version} TLS pin hook ready.`);
