import layout from './layout.json';
import type { Book } from './search';

const NS = 'http://www.w3.org/2000/svg';
const S = 50; // units per metre
const { room, door, desk, tables, rack, racks, aisleY } = layout;
const X = (x: number) => (x + room.width / 2) * S;
const Y = (y: number) => (room.depth / 2 - y) * S;

function el(name: string, attrs: Record<string, string | number>, parent: Element) {
  const node = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return parent.appendChild(node);
}

const block = (cls: string, x: number, y: number, w: number, d: number, parent: Element) =>
  el('rect', { class: cls, x: X(x - w / 2), y: Y(y + d / 2), width: w * S, height: d * S }, parent);

/** The way from the door to a rack: up to the front aisle, along it, then up the gap beside the rack. */
function way(code: string): string {
  const r = racks.find((q) => q.code === code)!;
  const gap = r.x - rack.length / 2 - 0.5;
  const front = r.y - rack.depth / 2 - 0.35;
  const stop = r.x - rack.length / 2 + 0.8;
  const start = `M${X(door.x)} ${Y(-room.depth / 2 - 0.55)}V${Y(aisleY)}`;
  if (r.y === racks[3].y) return `${start}H${X(r.x)}V${Y(front - 0.05)}`;
  return `${start}H${X(gap)}V${Y(front)}H${X(stop)}`;
}

export function drawMap(host: HTMLElement) {
  const m = 0.9 * S;
  const svg = el('svg', { viewBox: `${-12} ${-12} ${room.width * S + 24} ${room.depth * S + 12 + m}`, 'aria-hidden': 'true' }, host);
  const [w, d] = [room.width * S, room.depth * S];
  const [a, b] = [X(door.x - door.width / 2), X(door.x + door.width / 2)];
  el('path', { class: 'floor', d: `M0 0H${w}V${d}H0Z` }, svg);
  el('path', { class: 'walls', d: `M${a} ${d}H0V0H${w}V${d}H${b}` }, svg);
  block('thing', desk.x, desk.y, desk.width, desk.depth, svg);
  for (const t of tables) el('circle', { class: 'thing', cx: X(t.x), cy: Y(t.y), r: t.r * S }, svg);
  const path = el('path', { class: 'way', pathLength: 1 }, svg) as SVGPathElement;
  const start = el('circle', { class: 'start', cx: X(door.x), cy: Y(-room.depth / 2 - 0.55), r: 11 }, svg);
  const shapes = new Map(
    racks.map((r) => {
      const g = el('g', { class: 'rack' }, svg);
      block('', r.x, r.y, rack.length, rack.depth, g);
      el('text', { x: X(r.x - rack.length / 2 + 0.2), y: Y(r.y) + 8 }, g).textContent = r.code;
      return [r.code, g];
    }),
  );
  const note = document.createElement('p');
  note.className = 'map-note';
  host.append(note);

  return {
    show(book: Book | undefined) {
      const lit = book && !book.due ? book.rack : undefined;
      for (const [code, g] of shapes) g.classList.toggle('lit', code === lit);
      path.style.display = start.style.display = lit ? '' : 'none';
      if (lit) {
        path.setAttribute('d', way(lit));
        path.classList.remove('draw');
        void path.getBoundingClientRect(); // restart the drawing animation
        path.classList.add('draw');
      }
      const text = !book
        ? 'Pick a book to see where it stands.'
        : book.due
          ? `${book.title} is out until ${book.due}. A reader can place a hold on it.`
          : `${book.title} is on rack ${book.rack}, shelf ${book.shelf}.`;
      note.textContent = text;
      host.setAttribute('aria-label', `Floor plan of the sample library. ${text}`);
    },
  };
}
