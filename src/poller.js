import { drivers } from './devices/index.js';

/** Fragt jedes Gerät in seinem eigenen Takt ab; Ausfälle bleiben auf das Gerät begrenzt. */
export function startPolling(config) {
  return Object.entries(config.devices).map(([id, cfg]) => {
    const state = {
      id,
      name: cfg.name,
      gridOnly: id === 'shelly' && cfg.role === 'grid',
      maxAgeMs: Math.max(15, cfg.intervalSeconds * 3) * 1000,
      value: null,
      updatedAt: null,
      error: null,
    };
    const tick = async () => {
      try {
        state.value = drivers[id].parse(await drivers[id].fetchRaw(cfg), cfg);
        state.updatedAt = Date.now();
        state.error = null;
      } catch (err) {
        if (state.error !== err.message) console.error(`[${id}] ${err.message}`);
        state.error = err.message;
      }
      setTimeout(tick, cfg.intervalSeconds * 1000);
    };
    tick();
    return state;
  });
}
