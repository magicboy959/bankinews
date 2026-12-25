import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { patchMysql2ConnectionSource, patchMysql2Types } from "./mysql2-tls-patch.mjs";

const require = createRequire(import.meta.url);
const mysql2Root = path.dirname(require.resolve("mysql2/package.json"));

test("mysql2 patch checks custom identity before the connection is considered secure", () => {
  const source = readFileSync(path.join(mysql2Root, "lib/base/connection.js"), "utf8");
  const patched = patchMysql2ConnectionSource(source);
  assert.match(patched, /checkServerIdentity: effectiveCheckServerIdentity/);
  assert.match(patched, /customCheckServerIdentity\(\s*servername \|\| this\.config\.host,/);
  assert.match(patched, /if \(typeof customCheckServerIdentity === 'function' && !rejectUnauthorized\)/);
  assert.equal(patchMysql2ConnectionSource(patched), patched, "patch is idempotent");
});

test("mysql2 sends credentials only after TLS callback succeeds", () => {
  const source = readFileSync(path.join(mysql2Root, "lib/commands/client_handshake.js"), "utf8");
  const tlsStart = source.indexOf("connection.startTLS((err) => {");
  const callbackCredentialSend = source.indexOf("this.sendCredentials(connection);", tlsStart);
  const callbackReturn = source.indexOf("return;", tlsStart);
  assert.ok(tlsStart >= 0);
  assert.ok(callbackReturn > tlsStart && callbackReturn < callbackCredentialSend);
  assert.ok(callbackCredentialSend > tlsStart);
});

test("mysql2 type patch exposes the custom TLS identity callback", () => {
  const source = readFileSync(path.join(mysql2Root, "typings/mysql/lib/Connection.d.ts"), "utf8");
  const patched = patchMysql2Types(source);
  assert.match(patched, /checkServerIdentity\?: \(hostname: string, certificate: import\('node:tls'\)\.PeerCertificate\) => Error \| undefined;/);
  assert.equal(patchMysql2Types(patched), patched);
});

test("mysql2 patch refuses an unexpected driver source", () => {
  assert.throws(() => patchMysql2ConnectionSource("unreviewed mysql2 driver source"), /anchors did not match/);
  assert.throws(() => patchMysql2Types("unreviewed mysql2 types"), /type patch anchor did not match/);
});
