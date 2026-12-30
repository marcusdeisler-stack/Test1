export const nf = (n, digits) =>
  n.toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits });

export function watts(w) {
  if (w === null || w === undefined) return '–';
  const abs = Math.abs(w);
  return abs >= 1000 ? `${nf(abs / 1000, 2)} kW` : `${nf(Math.round(abs), 0)} W`;
}

export function kwh(wh) {
  if (wh === null || wh === undefined) return '–';
  const k = wh / 1000;
  return `${nf(k, k >= 1000 ? 0 : k >= 100 ? 1 : 2)} kWh`;
}

export const percent = (ratio) => (ratio === null ? '–' : `${nf(Math.round(ratio * 100), 0)} %`);

export function add(parent, tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.textContent = text;
  parent.append(node);
  return node;
}

export function addSvg(parent, tag, attrs, text) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text !== undefined) node.textContent = text;
  parent.append(node);
  return node;
}
