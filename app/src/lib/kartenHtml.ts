import { EIGNUNG, type Tierheim } from './model';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Popup-Inhalt einer Pflegestelle */
export const pflegeHtml = (t: Tierheim) => {
  const info = [t.plaetze > 0 ? `${t.plaetze} frei` : 'voll', t.maxTage ? `bis ${t.maxTage} Tage` : '', ...(t.eignung ?? []).map((e) => EIGNUNG[e] ?? e)].filter(Boolean).join(' · ');
  return `<div style="padding:3px 0"><b>${esc(t.name)}</b><br>${esc([t.strasse, `${t.plz} ${t.ort}`.trim()].filter(Boolean).join(', '))}<br><span style="color:#6d28d9">${esc(info)}</span>${t.qualifikation ? `<br><span style="color:#475569">${esc(t.qualifikation)}</span>` : ''}${t.telefon ? `<br><a href="tel:${esc(t.telefon.replace(/\s/g, ''))}" style="color:#1d4ed8;text-decoration:underline">${esc(t.telefon)}</a>` : ''}</div>`;
};
