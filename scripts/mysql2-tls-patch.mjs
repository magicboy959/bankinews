const DRIVER_VERSION = "3.23.2";

const ORIGINAL_VERIFY_BLOCK = `    const rejectUnauthorized = this.config.ssl.rejectUnauthorized;
    const verifyIdentity = this.config.ssl.verifyIdentity;
    const servername = Net.isIP(this.config.host)
      ? undefined
      : this.config.host;`;

const PATCHED_VERIFY_BLOCK = `    const rejectUnauthorized = this.config.ssl.rejectUnauthorized;
    const verifyIdentity = this.config.ssl.verifyIdentity;
    const customCheckServerIdentity = this.config.ssl.checkServerIdentity;
    if (typeof customCheckServerIdentity === 'function' && !rejectUnauthorized) {
      onSecure(new Error('Custom server certificate verification requires rejectUnauthorized=true.'));
      return;
    }
    const effectiveCheckServerIdentity = typeof customCheckServerIdentity === 'function'
      ? customCheckServerIdentity
      : verifyIdentity
        ? Tls.checkServerIdentity
        : function () { return undefined; };
    const servername = Net.isIP(this.config.host)
      ? undefined
      : this.config.host;`;

const ORIGINAL_IDENTITY_OPTION = `        checkServerIdentity: verifyIdentity
          ? Tls.checkServerIdentity
          : function () {
              return undefined;
            },`;
const PATCHED_IDENTITY_OPTION = `        checkServerIdentity: effectiveCheckServerIdentity,`;

const ORIGINAL_POST_TLS_CHECK = `        if (rejectUnauthorized) {
          if (typeof servername === 'string' && verifyIdentity) {
            const cert = secureSocket.getPeerCertificate(true);
            const serverIdentityCheckError = Tls.checkServerIdentity(
              servername,
              cert
            );
            if (serverIdentityCheckError) {
              onSecure(serverIdentityCheckError);
              return;
            }
          }
        }`;

const PATCHED_POST_TLS_CHECK = `        if (rejectUnauthorized) {
          if (typeof customCheckServerIdentity === 'function') {
            const cert = secureSocket.getPeerCertificate(true);
            const identityCheckError = customCheckServerIdentity(
              servername || this.config.host,
              cert
            );
            if (identityCheckError) {
              onSecure(identityCheckError);
              secureSocket.destroy();
              return;
            }
          } else if (typeof servername === 'string' && verifyIdentity) {
            const cert = secureSocket.getPeerCertificate(true);
            const serverIdentityCheckError = Tls.checkServerIdentity(
              servername,
              cert
            );
            if (serverIdentityCheckError) {
              onSecure(serverIdentityCheckError);
              return;
            }
          }
        }`;

export function patchMysql2ConnectionSource(source) {
  if (source.includes("const effectiveCheckServerIdentity =")) {
    if (!source.includes("const identityCheckError = customCheckServerIdentity(")) {
      throw new Error("mysql2 TLS pin patch is present but incomplete.");
    }
    return source;
  }
  if (!source.includes(ORIGINAL_VERIFY_BLOCK)
      || !source.includes(ORIGINAL_IDENTITY_OPTION)
      || !source.includes(ORIGINAL_POST_TLS_CHECK)) {
    throw new Error("mysql2 3.23.2 TLS patch anchors did not match; refusing an unreviewed driver version.");
  }
  return source
    .replace(ORIGINAL_VERIFY_BLOCK, PATCHED_VERIFY_BLOCK)
    .replace(ORIGINAL_IDENTITY_OPTION, PATCHED_IDENTITY_OPTION)
    .replace(ORIGINAL_POST_TLS_CHECK, PATCHED_POST_TLS_CHECK);
}

export function patchMysql2Types(source) {
  const marker = "checkServerIdentity?: (hostname: string, certificate: import('node:tls').PeerCertificate) => Error | undefined;";
  if (source.includes(marker)) return source;
  const anchor = "  verifyIdentity?: boolean;";
  if (!source.includes(anchor)) throw new Error("mysql2 TLS type patch anchor did not match.");
  return source.replace(anchor, `${anchor}\n  ${marker}`);
}

export async function applyMysql2TlsPatch(packageRoot) {
  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  const packageJsonPath = path.join(packageRoot, "package.json");
  const packageJson = JSON.parse(await fs.readFile(packageJsonPath, "utf8"));
  if (packageJson.version !== DRIVER_VERSION) {
    throw new Error(`mysql2 TLS pin patch requires ${DRIVER_VERSION}; found ${packageJson.version}.`);
  }
  const sourcePath = path.join(packageRoot, "lib/base/connection.js");
  const typesPath = path.join(packageRoot, "typings/mysql/lib/Connection.d.ts");
  const [source, types] = await Promise.all([
    fs.readFile(sourcePath, "utf8"),
    fs.readFile(typesPath, "utf8"),
  ]);
  const patchedSource = patchMysql2ConnectionSource(source);
  const patchedTypes = patchMysql2Types(types);
  if (patchedSource !== source) await fs.writeFile(sourcePath, patchedSource);
  if (patchedTypes !== types) await fs.writeFile(typesPath, patchedTypes);
  return { version: packageJson.version, sourcePatched: patchedSource !== source, typesPatched: patchedTypes !== types };
}
