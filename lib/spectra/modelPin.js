import { AsyncLocalStorage } from "node:async_hooks";

/**
 * A model he picked for one chat turn in the app, carried to the provider without threading
 * it through every function between. Absent means Auto: the router and the chain decide.
 */
const store = new AsyncLocalStorage();

export function withModelPin(pin, fn) {
  return pin?.model || pin?.effort ? store.run({ model: pin.model || null, effort: pin.effort || null }, fn) : fn();
}

export function currentModelPin() {
  return store.getStore() || null;
}
