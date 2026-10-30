/* Seals a value for the extension host: a one-time AES-GCM key wrapped with the host's RSA-OAEP public key. */
globalThis.AgentFactorySealForHost = async function (publicKeyPem, secret) {
  "use strict";
  const pem = publicKeyPem.replace(/-----[^-]+-----/g, "").replace(/\s/g, "");
  const keyBytes = Uint8Array.from(atob(pem), ch => ch.charCodeAt(0));
  const publicKey = await crypto.subtle.importKey("spki", keyBytes, { name: "RSA-OAEP", hash: "SHA-256" }, false, ["encrypt"]);
  const aes = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt"]);
  const rawKey = await crypto.subtle.exportKey("raw", aes);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, aes, new TextEncoder().encode(secret));
  const wrappedKey = await crypto.subtle.encrypt({ name: "RSA-OAEP" }, publicKey, rawKey);
  new Uint8Array(rawKey).fill(0);
  const b64 = bytes => {
    const value = new Uint8Array(bytes);
    let binary = "";
    for (let index = 0; index < value.length; index += 8192) binary += String.fromCharCode(...value.subarray(index, index + 8192));
    return btoa(binary);
  };
  return { key: b64(wrappedKey), iv: b64(iv), data: b64(encrypted) };
};
