/** Tiny bounded TTL cache. `undefined` means "miss"; cache `null` to remember "does not exist". */
export class TtlCache {
  #map = new Map();
  #ttl;
  #max;

  constructor({ ttl = 60_000, max = 5_000 } = {}) {
    this.#ttl = ttl;
    this.#max = max;
  }

  get(key) {
    const hit = this.#map.get(key);
    if (!hit) return undefined;
    if (hit.expires < Date.now()) {
      this.#map.delete(key);
      return undefined;
    }
    return hit.value;
  }

  set(key, value, ttl = this.#ttl) {
    if (this.#map.size >= this.#max) this.#map.delete(this.#map.keys().next().value);
    this.#map.set(key, { value, expires: Date.now() + ttl });
  }

  delete(key) {
    this.#map.delete(key);
  }
}
