import { BOOKS } from './books';
import { startFilm } from './film';
import { drawMap } from './map';
import { search, type Book } from './search';

const $ = <T extends Element = HTMLElement>(s: string, root: ParentNode = document) => root.querySelector<T>(s)!;

// --- Film -------------------------------------------------------------------
const film = $('.film');
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const saver = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
const moving = !calm.matches && !saver;
const player = moving ? startFilm(film) : undefined;

const followButton = $<HTMLButtonElement>('[data-follow]');
followButton.addEventListener('click', () => {
  if (player) void player.play();
  else $('.signs').scrollIntoView();
});
// A head start on the video as soon as someone reaches for the button.
for (const e of ['pointerenter', 'pointerdown', 'focus']) followButton.addEventListener(e, () => player?.ready(), { once: true });

// --- Date slip: each stamp lands as its line comes into view ------------------
if (moving) {
  const slip = $('.slip');
  slip.classList.add('unstamped');
  const seen = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        e.target.classList.add('stamped');
        seen.unobserve(e.target);
      }
    },
    { rootMargin: '0px 0px -28% 0px' },
  );
  slip.querySelectorAll('li').forEach((li) => seen.observe(li));
}

// --- Search -------------------------------------------------------------------
const input = $<HTMLInputElement>('#q');
const results = $<HTMLUListElement>('.results');
const count = $('.count');
const map = drawMap($('.map'));

function choose(book: Book | undefined) {
  map.show(book);
  results.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.title === book?.title)));
}

function run() {
  const found = search(BOOKS, input.value).slice(0, 4);
  results.replaceChildren(
    ...found.map((book) => {
      const li = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.title = book.title;
      const name = document.createElement('strong');
      name.textContent = book.title;
      const by = document.createElement('span');
      by.textContent = `${book.author}, ${book.year}`;
      const where = document.createElement('span');
      where.className = 'where';
      where.textContent = book.due ? `Out, due back ${book.due}` : `Rack ${book.rack}, shelf ${book.shelf}`;
      button.append(name, by, where);
      button.addEventListener('click', () => choose(book));
      li.append(button);
      return li;
    }),
  );
  count.textContent = !input.value.trim()
    ? 'Type a title, an author or a year.'
    : found.length
      ? `${found.length} ${found.length === 1 ? 'book' : 'books'} found`
      : 'Nothing on this small shelf is close to that. In Libo, a reader could suggest it for the library to buy.';
  choose(found[0]);
}

input.addEventListener('input', run);
$('form').addEventListener('submit', (e) => e.preventDefault());
document.querySelectorAll<HTMLButtonElement>('[data-try]').forEach((b) =>
  b.addEventListener('click', () => {
    input.value = b.dataset.try!;
    run();
  }),
);
run();

// --- Index filter -------------------------------------------------------------
const entries = $('.entries');
$('fieldset').addEventListener('change', (e) => {
  const who = (e.target as HTMLInputElement).value;
  entries.classList.toggle('picking', who !== 'all');
  entries.querySelectorAll('dl').forEach((dl) => dl.classList.toggle('picked', $('dt', dl).dataset.who === who));
});
