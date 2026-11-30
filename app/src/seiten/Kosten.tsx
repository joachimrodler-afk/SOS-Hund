import { KostenErklaerung } from '../components/KostenErklaerung';
import { Fehler, Laden, Seite, useLaden } from '../components/ui';
import { api } from '../lib/api';
import type { Einstellungen } from '../lib/model';

/** Öffentliche Seite: was ein Einsatz kostet und wie sich die Kosten zusammensetzen */
export default function Kosten() {
  const einst = useLaden(() => api<Einstellungen>('einstellungen'));
  return (
    <Seite titel="Kosten eines Einsatzes">
      <div className="karte p-4">
        {einst.daten ? <KostenErklaerung e={einst.daten} /> : einst.fehler ? <Fehler fehler={einst.fehler} nochmal={einst.neu} /> : <Laden />}
      </div>
    </Seite>
  );
}
