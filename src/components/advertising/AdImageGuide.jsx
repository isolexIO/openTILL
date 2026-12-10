import {AD_PLACEMENTS} from '../../../shared/ad-commerce-policy.js';

export const AD_IMAGE_GUIDANCE = Object.freeze({
  wallet: {size:'2400 × 800',tip:'Use a bold headline and large logo that stay readable on a phone.'},
  system_menu: {size:'2400 × 800',tip:'Keep the offer clear at a glance in the merchant workspace.'},
  customer_display: {size:'1800 × 600',tip:'Use large text with strong contrast for customers viewing from a distance.'},
  home: {size:'2400 × 800',tip:'A sharp, wide banner works across desktop and mobile home pages.'},
  duc_dispenser: {size:'1200 × 400',tip:'Appears below the duck’s medallion. Use large text and a clear logo for the compact banner.'},
});

export default function AdImageGuide() {
  return <section aria-labelledby="ad-image-guide-title" className="space-y-5 rounded-2xl border border-slate-700 bg-slate-900/80 p-5 sm:p-6">
    <div>
      <h2 id="ad-image-guide-title" className="text-xl font-bold">Image sizes by placement</h2>
      <p className="mt-2 text-sm leading-relaxed text-slate-300">Design a wide banner with a 3:1 ratio (three times as wide as it is tall). These are recommended export sizes, not upload requirements.</p>
    </div>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {AD_PLACEMENTS.map(placement=><div key={placement.id} className="rounded-xl border border-slate-700 bg-slate-950/60 p-4">
        <h3 className="font-semibold text-white">{placement.label}</h3>
        <p className="mt-2 text-lg font-bold text-indigo-200">{AD_IMAGE_GUIDANCE[placement.id].size} px</p>
        <p className="mt-1 text-sm text-slate-300">3:1 wide banner</p>
        <p className="mt-3 text-sm leading-relaxed text-slate-300">{AD_IMAGE_GUIDANCE[placement.id].tip}</p>
      </div>)}
    </div>
    <div className="space-y-2 border-t border-slate-700 pt-4 text-sm leading-relaxed text-slate-300">
      <p><strong className="text-white">One image for every placement:</strong> a 2400 × 800 px banner works everywhere. Keep logos and essential text at least 5% inside each edge.</p>
      <p><strong className="text-white">Make it readable:</strong> use one large headline and a clear logo. Put smaller details in your campaign title or destination page. The whole image is shown without cropping; narrow screens may add dark space around it.</p>
    </div>
  </section>;
}
