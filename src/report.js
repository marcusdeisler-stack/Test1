/** Ladebericht als PDF (A4), ohne Zusatzpakete: nur Text und Linien in Helvetica. */
const W = 595;
const H = 842;
const LEFT = 50;
const RIGHT = W - 50;
const ROWS = 30;

// Zeichenbreiten für rechtsbündige Zahlen (Helvetica, 1/1000 der Schriftgröße)
const WIDTH = { ',': 278, '.': 278, ':': 278, ' ': 278, k: 500, W: 722 + 222, h: 556 };
const widthOf = (text, size) => [...text].reduce((sum, c) => sum + (WIDTH[c] ?? 556), 0) * (size / 1000);

/** Text als PDF-Hexstring in WinAnsi, damit Umlaute und Sonderzeichen stimmen. */
function hex(text) {
  const special = { '–': 0x96, '€': 0x80, '„': 0x84, '“': 0x93 };
  const bytes = [...text].map((c) => special[c] ?? (c.charCodeAt(0) < 256 ? c.charCodeAt(0) : 0x3f));
  return `<${Buffer.from(bytes).toString('hex')}>`;
}

const kwh = (n) => `${n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} kWh`;
const when = (t) => new Date(t).toLocaleString('de-DE', {
  day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
}).replace(',', '');
export function duration(ms) {
  const min = Math.round(ms / 60_000);
  return `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')} h`;
}

export function periodName(range, date) {
  if (range === 'all') return 'Gesamter Zeitraum';
  if (range === 'year') return `Jahr ${date}`;
  const [y, m, d = 1] = date.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('de-DE', range === 'month'
    ? { month: 'long', year: 'numeric' } : { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function page(report, items, count, offset, number, pages, created) {
  const out = [];
  const text = (x, y, value, { size = 10, bold = false, gray = 0, right = false } = {}) => {
    const left = right ? x - widthOf(value, size) : x;
    out.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${gray} g ${left.toFixed(2)} ${y} Td ${hex(value)} Tj ET`);
  };
  const line = (y, gray = 0.8) => out.push(`${gray} G 0.7 w ${LEFT} ${y} m ${RIGHT} ${y} l S`);

  text(LEFT, 780, 'Ladebericht Wallbox', { size: 20, bold: true });
  text(LEFT, 756, `Zeitraum: ${periodName(report.range, report.date)}`, { size: 11 });
  text(LEFT, 740, `Erstellt am ${when(created)}`, { size: 9, gray: 0.4 });

  const S = 9;
  let y = 700;
  // Überschriften rechtsbündig: Breite von Hand, weil WIDTH nur Ziffern und kWh kennt
  text(LEFT, y, 'Nr.', { size: S, bold: true });
  text(72, y, 'Beginn', { size: S, bold: true });
  text(158, y, 'Ende', { size: S, bold: true });
  text(268, y, 'Dauer', { size: S, bold: true });
  if (report.meter) {
    text(337, y + 12, 'Berechneter Zählerstand (virtuell)', { size: 8, gray: 0.3 });
    text(347, y, 'Beginn', { size: S, bold: true });
    text(441, y, 'Ende', { size: S, bold: true });
  }
  text(RIGHT - 33, y, 'Energie', { size: S, bold: true });
  line(y - 7, 0.3);
  items.forEach((item, i) => {
    y -= 19;
    text(LEFT, y, String(offset + i + 1), { size: S });
    text(72, y, when(item.start), { size: S });
    text(158, y, `${item.active ? 'lädt noch' : when(item.end)}${item.incomplete ? ' *' : ''}`, { size: S });
    text(294, y, duration(item.end - item.start), { size: S, right: true });
    if (report.meter) {
      text(377, y, kwh(item.meterStart), { size: S, right: true });
      text(462, y, kwh(item.meterEnd), { size: S, right: true });
    }
    text(RIGHT, y, kwh(item.kwh), { size: S, right: true });
    line(y - 6);
  });
  if (!items.length) {
    y -= 22;
    text(LEFT, y, 'Keine Ladevorgänge in diesem Zeitraum.', { gray: 0.4 });
  }
  if (number === pages) {
    y -= 26;
    text(LEFT, y, `Summe (${plural(count)})`, { size: 12, bold: true });
    text(RIGHT, y, kwh(report.total), { size: 12, bold: true, right: true });
    line(y + 17, 0.3);
    line(y - 8, 0.3);
    if (report.excluded.count) {
      const many = report.excluded.count > 1;
      text(LEFT, y - 24, `Nicht enthalten: ${report.excluded.count} ${many ? 'private Ladevorgänge' : 'privater Ladevorgang'} mit ${kwh(report.excluded.kwh)}.`, { size: 9, gray: 0.3 });
    }
  }
  const notes = ['Energie berechnet aus der von der Wallbox gemeldeten Leistung (Abfrage etwa jede Minute). Kein geeichter Messwert.'];
  if (report.meter) notes.unshift('Zählerstände sind aus der geladenen Energie berechnet. Es ist kein physischer Stromzähler vorhanden, von dem sie abgelesen wurden.');
  if (items.some((i) => i.incomplete)) notes.unshift('* Zeitweise fehlten Messwerte, die tatsächliche Energie kann höher sein.');
  notes.forEach((note, i) => text(LEFT, 58 + (notes.length - 1 - i) * 12, note, { size: 8, gray: 0.3 }));
  text(LEFT, 40, `Seite ${number} von ${pages}`, { size: 8, gray: 0.4 });
  return out.join('\n');
}

const plural = (n) => `${n} ${n === 1 ? 'Ladevorgang' : 'Ladevorgänge'}`;

export function chargingPdf(report, created = Date.now()) {
  const items = report.items.filter((i) => !i.private);
  const pages = Math.max(1, Math.ceil(items.length / ROWS));
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages} /Kids [${Array.from({ length: pages }, (_, i) => `${5 + i * 2} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
  ];
  for (let i = 0; i < pages; i += 1) {
    const content = page(report, items.slice(i * ROWS, (i + 1) * ROWS), items.length, i * ROWS, i + 1, pages, created);
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Contents ${6 + i * 2} 0 R /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> >>`,
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    );
  }
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => {
    const at = pdf.length;
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}
