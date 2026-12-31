// Fragt jedes Gerät einmal ab und zeigt Rohdaten und Auswertung.
import { loadConfig } from './config.js';
import { drivers } from './devices/index.js';

const config = await loadConfig().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
if (!config) {
  console.error('Keine config.json gefunden. Vorlage: config.example.json');
  process.exit(1);
}
for (const [id, cfg] of Object.entries(config.devices)) {
  console.log(`\n=== ${cfg.name} (${id}) ===`);
  try {
    const raw = await drivers[id].fetchRaw(cfg);
    console.log('Rohdaten:', JSON.stringify(raw, null, 2));
    console.log('Ausgewertet (Watt):', drivers[id].parse(raw, cfg));
  } catch (err) {
    console.log('FEHLER:', err.message);
    process.exitCode = 1;
  }
}
process.exit(); // offene Datenströme nicht abwarten
