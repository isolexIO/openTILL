import {createPortal} from 'react-dom';
import {demoReceiptMarkup} from './posDemoModel.mjs';

// A body-level portal keeps printing independent of the Radix dialog's fixed
// layout and overlay. No iframe, new window, network request or CSP change.
const receiptPrintStyles = `
#opentill-public-demo-print { display: none; }
@media print {
  body > :not(#opentill-public-demo-print) { display: none !important; }
  body { margin: 0 !important; padding: 0 !important; height: auto !important; overflow: visible !important; background: white !important; }
  #opentill-public-demo-print { display: block !important; position: static !important; width: auto !important; color: #111 !important; background: white !important; font: 14px Arial, sans-serif; }
  #opentill-public-demo-print .receipt { max-width: 330px; margin: 0 auto; padding: 12px; }
  #opentill-public-demo-print h1 { text-align: center; font-size: 24px; font-weight: bold; margin: 0; }
  #opentill-public-demo-print p { text-align: center; line-height: 1.5; margin: 14px 0; }
  #opentill-public-demo-print .demo { border: 2px solid #111; padding: 10px; font-weight: bold; }
  #opentill-public-demo-print .row { display: flex; justify-content: space-between; gap: 12px; margin: 12px 0; break-inside: avoid; }
  #opentill-public-demo-print .small { font-size: 12px; }
  #opentill-public-demo-print hr { border: 0; border-top: 1px dashed #777; margin: 18px 0; }
  @page { margin: 12mm; }
}`;

export default function DemoReceiptPrint({receipt}) {
  if (!receipt || typeof document === 'undefined') return null;
  return createPortal(
    <div id="opentill-public-demo-print" aria-hidden="true">
      <style>{receiptPrintStyles}</style>
      {/* The formatter escapes receipt values and emits only local receipt HTML. */}
      <div className="receipt" dangerouslySetInnerHTML={{__html:demoReceiptMarkup(receipt)}}/>
    </div>,
    document.body,
  );
}
