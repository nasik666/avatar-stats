const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

/** Расшифровать файл зала. Неверный пароль или испорченные данные дают ошибку. */
export async function decrypt(box, password) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: bytes(box.salt), iterations: box.iterations },
    base, { name: 'AES-GCM', length: 256 }, false, ['decrypt'],
  );
  const zipped = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(box.iv) }, key, bytes(box.data));
  const stream = new Blob([zipped]).stream().pipeThrough(new DecompressionStream('gzip'));
  return JSON.parse(await new Response(stream).text());
}
