import { formatMoney, type BookingTestInvoice } from '@lumin/contracts';

export function formatTestInvoiceMoney(amount: number, currency: string) {
  return currency === 'USD' ? formatMoney({ amount, currency }) : amount.toString() + ' ' + currency + ' minor units';
}

const printStyles = [
  ':root { color-scheme: light; font: 16px/1.5 system-ui, sans-serif; color: #171923; background: #fff; }',
  'body { max-width: 45rem; margin: 0 auto; padding: 1.5rem; overflow-wrap: anywhere; }',
  'header { border-bottom: 1px solid #414451; padding-bottom: .75rem; }',
  'h1 { font-size: 1.75rem; margin: .3rem 0; }',
  'h2 { font-size: 1.15rem; margin: 1.25rem 0 .5rem; }',
  'p { margin: .35rem 0; }',
  'dl { margin: 0; }',
  'dt { margin-top: .45rem; font-weight: 650; }',
  'dd { margin: 0; }',
  'li { break-inside: avoid; margin-block: .3rem; }',
  'button { font: inherit; min-height: 44px; margin-block: 1rem; padding: .45rem .85rem; }',
  'button:focus-visible { outline: 2px solid #3327a5; outline-offset: 2px; }',
  '@page { margin: 15mm; }',
  '@media print { body { max-width: none; margin: 0; padding: 0; } .print-controls { display: none; } h2 { break-after: avoid; } }',
].join('\n');

export function openTestInvoicePrintView(invoice: BookingTestInvoice, canPrint: () => boolean): Window | null {
  let popup: Window | null = null;
  try {
    popup = window.open('', '_blank', 'popup');
    if (!popup) return null;
    const preview = popup;
    preview.opener = null;

    const doc = preview.document;
    function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string) {
      const node = doc.createElement(tag);
      if (text !== undefined) node.textContent = text;
      return node;
    }

    doc.documentElement.lang = 'en';
    doc.title = 'Booking test invoice ' + invoice.invoiceId;
    const policy = element('meta');
    policy.httpEquiv = 'Content-Security-Policy';
    policy.content = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
    doc.head.append(policy, element('style', printStyles));

    const controls = element('div');
    controls.className = 'print-controls';
    const print = element('button', 'Print or save as PDF');
    print.type = 'button';
    const failure = element('p');
    failure.setAttribute('role', 'alert');
    print.addEventListener('click', () => {
      if (!canPrint()) {
        preview.close();
        return;
      }
      failure.textContent = '';
      try {
        preview.print();
      } catch {
        failure.textContent = 'Printing could not start. Try the browser’s Print command or download the text invoice from Booking Lumin.';
      }
    });
    controls.append(print, failure);

    const main = element('main');
    const header = element('header');
    header.append(
      element('h1', 'Booking test invoice'),
      element('strong', 'STAGING / SIMULATED PAYMENT'),
      element('p', 'No real money moved.'),
    );

    const issuedAt = element('time', invoice.issuedAt);
    issuedAt.dateTime = invoice.issuedAt;
    const identity = element('dl');
    const fields: ReadonlyArray<readonly [string, string | HTMLElement]> = [
      ['Invoice ID', invoice.invoiceId], ['Issued at (UTC)', issuedAt],
      ['Booking reference', invoice.bookingReference], ['Business', invoice.businessName], ['Customer', invoice.customerName],
    ];
    for (const [label, value] of fields) {
      const definition = element('dd');
      definition.append(typeof value === 'string' ? element('bdi', value) : value);
      identity.append(element('dt', label), definition);
    }

    const money = (amount: number) => formatTestInvoiceMoney(amount, invoice.currency);
    const items = element('ul');
    for (const line of invoice.lines) {
      const item = element('li');
      item.append(element('bdi', line.label), ' × ' + line.quantity + ' at ' + money(line.unitMinor));
      items.append(item);
    }
    const amounts = element('dl');
    for (const [label, value] of [
      ['Saved subtotal', invoice.subtotalMinor], ['Saved tax', invoice.taxMinor],
      ['Saved total', invoice.totalMinor], ['Recorded simulated payment at issuance', invoice.paidMinor],
    ] as const) amounts.append(element('dt', label), element('dd', money(value)));

    main.append(header, identity, element('h2', 'Saved items'), items, element('h2', 'Saved amounts'), amounts);
    doc.body.replaceChildren(controls, main);
    print.focus();
    return popup;
  } catch {
    popup?.close();
    return null;
  }
}
