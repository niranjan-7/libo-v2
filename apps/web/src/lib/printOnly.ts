/**
 * Prints one part of the page at a paper size of its own. `className` goes on the body while printing; the
 * stylesheet uses it to show that part and hide the rest.
 */
export function printOnly(className: string, page: string) {
  const pageStyle = document.createElement('style');
  pageStyle.textContent = `@page { ${page} }`;
  document.head.appendChild(pageStyle);
  document.body.classList.add(className);
  const cleanup = () => {
    document.body.classList.remove(className);
    pageStyle.remove();
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  window.print();
  // Browsers that block in print() have finished by now; afterprint covers the rest.
  if (!document.body.classList.contains(className)) return;
  setTimeout(cleanup, 0);
}
