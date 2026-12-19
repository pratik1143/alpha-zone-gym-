/**
 * Prints the invoice on screen (#printable-official-invoice) on its own.
 *
 * The invoice sits inside a modal with a scroll box and a fixed backdrop, and printing the
 * whole page with everything else hidden left those boxes clipping it, so the sheet came out
 * blank. Instead, a copy of the invoice is placed directly in <body>, the rest of the page is
 * hidden for the print, and the copy is removed afterwards.
 */
export function printInvoice(): void {
  if (typeof document === 'undefined') return;
  const source = document.getElementById('printable-official-invoice');
  if (!source) {
    window.print();
    return;
  }

  const root = document.createElement('div');
  root.id = 'invoice-print-root';
  const copy = source.cloneNode(true) as HTMLElement;
  copy.removeAttribute('id');
  root.appendChild(copy);
  document.body.appendChild(root);
  document.body.classList.add('printing-invoice');

  const cleanup = () => {
    document.body.classList.remove('printing-invoice');
    root.remove();
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  // Let the copy render before the print dialog opens.
  setTimeout(() => window.print(), 50);
}
