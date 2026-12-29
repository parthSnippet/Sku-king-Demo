import { WORKFLOW } from '../utils/workflow';
import { Modal } from './ui';

const WORDS: Array<[string, string]> = [
  ['BOM', 'Bill of materials: the list of materials and parts needed to make one unit of a product.'],
  ['Work order', 'The instruction to the factory to make a quantity of one product. One customer order can have several.'],
  ['Operation', 'One stage of the work, for example winding or painting. The routing is the order in which the operations follow.'],
  ['Lot', 'A batch of units that moves through the operations together. It can be split.'],
  ['WIP', 'Work in progress: units that are started but not finished.'],
  ['Requisition', 'A request to buy something. It becomes a purchase order when a supplier is chosen.'],
  ['PO', 'Purchase order: the order you send to a supplier.'],
  ['GRN', 'Goods receipt note: the entry you make when the material arrives. It adds the material to the stock.'],
  ['Reserved', 'Stock kept aside for one order. It is still in the store.'],
  ['Issued', 'Stock given to production. It has left the store.'],
  ['Rework', 'Units that failed the check and are repaired, then checked again.'],
  ['Wastage', 'Material lost while working. Scrap that can be sold is entered as recovered value.'],
  ['Overhead', 'Costs of the factory that are shared by all orders, for example rent.'],
];

export function HelpGuide({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="How the work goes" onClose={onClose} wide>
      <section className="space-y-3">
        <p className="text-sm text-slate-700">
          Every order goes through the same 10 steps. The dashboard and the page of the order always show the next step, so you only have to follow it.
        </p>
        <ol className="divide-y divide-slate-200 border-y border-slate-200">
          {WORKFLOW.map((s, i) => (
            <li key={s.id} className="flex gap-3 py-2.5 text-sm">
              <span className="w-7 h-7 shrink-0 rounded-full bg-blue-700 text-white text-xs font-bold flex items-center justify-center" aria-hidden="true">{i + 1}</span>
              <div className="min-w-0">
                <p className="font-bold text-slate-900">{s.label}</p>
                <p className="text-slate-700">{s.what}</p>
                <p className="text-xs text-slate-600 mt-0.5">Done by: {s.who}. Page: {s.where}.</p>
              </div>
            </li>
          ))}
        </ol>
      </section>
      <section className="space-y-2">
        <h4 className="text-sm font-bold text-slate-900">Good to know</h4>
        <ul className="list-disc pl-5 space-y-1 text-sm text-slate-700">
          <li>A field with a red star has to be filled in.</li>
          <li>Material leaves the stock only when it is issued, not when an order is created or approved.</li>
          <li>A wrong entry is not deleted. Use Reverse next to it and give the reason; both entries stay visible.</li>
          <li>The data is saved in this browser on this device. Take a backup once a week from "Backup & data" in the menu.</li>
        </ul>
      </section>
      <section className="space-y-2">
        <h4 className="text-sm font-bold text-slate-900">Words used in the portal</h4>
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2.5 text-sm">
          {WORDS.map(([word, meaning]) => (
            <div key={word}>
              <dt className="font-semibold text-slate-900">{word}</dt>
              <dd className="text-slate-700">{meaning}</dd>
            </div>
          ))}
        </dl>
      </section>
    </Modal>
  );
}
