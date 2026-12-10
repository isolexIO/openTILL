import {
  ArrowRight, Building2, CheckCircle2, ClipboardList, CreditCard,
  ExternalLink, Link2, ShieldCheck, Store,
} from 'lucide-react';
import {SHIFT4_DEALER_URL} from '../../../shared/card-gateway-policy';

const panel = 'rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 dark:border-slate-700 dark:bg-slate-900';
const secondary = 'text-sm leading-6 text-slate-600 dark:text-slate-300';
const primaryLink = 'inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-700 px-4 py-3 text-sm font-semibold text-white transition hover:bg-indigo-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600';
const secondaryLink = 'inline-flex items-center gap-2 rounded-lg px-1 py-2 text-sm font-semibold text-indigo-700 underline decoration-indigo-300 underline-offset-4 hover:text-indigo-900 dark:text-indigo-300 dark:hover:text-indigo-100';

function ToolLink({href, toolId, options, onOpenTool, children, primary = false, external = false}) {
  function navigate(event) {
    if (!external && toolId && typeof onOpenTool === 'function' && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      onOpenTool(toolId, options);
    }
  }
  return (
    <a href={href} onClick={navigate} className={primary ? primaryLink : secondaryLink}>
      {children}
      {external ? <ExternalLink className="h-4 w-4 shrink-0" aria-hidden="true" /> : <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />}
      {external && <span className="sr-only"> (leaves openTILL for the provider website)</span>}
    </a>
  );
}

function Steps({items}) {
  return (
    <ol className="space-y-4">
      {items.map((item, index) => (
        <li key={item.title} className="flex gap-3">
          <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-indigo-50 text-xs font-bold text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200" aria-hidden="true">{index + 1}</span>
          <div>
            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{item.title}</p>
            <p className={secondary}>{item.body}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Open tools inside the dashboard; hrefs remain usable when it is rendered standalone. */
export default function MSPSubmissionGuide({toolHref = tab => '/DealerDashboard?tab=' + encodeURIComponent(tab), onOpenTool}) {
  return (
    <div className="space-y-6 text-slate-900 dark:text-slate-100">
      <section className="overflow-hidden rounded-3xl border border-indigo-200 bg-gradient-to-br from-indigo-50 via-white to-cyan-50 p-6 sm:p-8 dark:border-indigo-900 dark:from-indigo-950 dark:via-slate-900 dark:to-slate-900">
        <div className="flex items-start gap-4">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-indigo-700 text-white"><ClipboardList className="h-6 w-6" aria-hidden="true" /></span>
          <div className="max-w-3xl">
            <p className="text-xs font-bold uppercase tracking-widest text-indigo-700 dark:text-indigo-300">Ambassador field guide</p>
            <h2 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">Submit a merchant for card processing</h2>
            <p className="mt-3 text-base leading-7 text-slate-700 dark:text-slate-300">An MSP is a merchant services provider. Use this guide to help a business choose its processor, keep your referral attached and move its application through the right channel.</p>
          </div>
        </div>
        <nav aria-label="MSP submission guide" className="mt-6 flex flex-wrap gap-2">
          {[['shift4', 'Shift4'], ['north', 'North'], ['cardpointe', 'CardPointe'], ['checklist', 'Submission checklist']].map(([id, label]) => (
            <a key={id} href={'#msp-' + id} className="rounded-full border border-indigo-200 bg-white px-4 py-2 text-sm font-semibold text-indigo-900 hover:bg-indigo-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600 dark:border-indigo-800 dark:bg-slate-900 dark:text-indigo-100 dark:hover:bg-indigo-950">{label}</a>
          ))}
        </nav>
      </section>

      <section className="grid gap-4 md:grid-cols-3" aria-label="Before submitting a merchant">
        {[
          {icon: Store, title: '1. Record the opportunity', text: 'Save the business in Leads, confirm the contact wants to discuss payments and record the next step.', toolId: 'leads', href: toolHref('leads'), action: 'Open leads'},
          {icon: Link2, title: '2. Keep your referral attached', text: 'Share your merchant invitation link from Merchants. The merchant should use that link to join openTILL before payment setup.', toolId: 'merchants', href: toolHref('merchants'), action: 'Open merchant invitations'},
          {icon: CreditCard, title: '3. Confirm the right hardware', text: 'Check the MSP label and integration status in Device Shop. A matching manufacturer alone does not make a terminal compatible.', toolId: 'devices', options: {category:'card_readers'}, href: '/DeviceShop?category=card_readers', action: 'Compare card readers'},
        ].map(({icon: Icon, title, text, href, toolId, options, action}) => (
          <article key={title} className={panel}>
            <Icon className="h-6 w-6 text-indigo-700 dark:text-indigo-300" aria-hidden="true" />
            <h3 className="mt-3 font-bold">{title}</h3>
            <p className={'mt-2 ' + secondary}>{text}</p>
            <div className="mt-3"><ToolLink href={href} toolId={toolId} options={options} onOpenTool={onOpenTool}>{action}</ToolLink></div>
          </article>
        ))}
      </section>

      <section id="msp-checklist" className={panel + ' scroll-mt-40'}>
        <div className="flex items-center gap-3"><CheckCircle2 className="h-6 w-6 text-emerald-700 dark:text-emerald-300" aria-hidden="true" /><h3 className="text-xl font-bold">Have these details ready</h3></div>
        <ul className="mt-4 grid gap-3 text-sm leading-6 sm:grid-cols-2">
          {[
            'Legal business name, DBA and business type.',
            'Authorized contact name, business email and phone.',
            'Business location, country and website, if available.',
            'Estimated monthly card volume and average sale in USD.',
            'Number of locations and terminals, plus existing processor and device models.',
            'Preferred start date and permission to share the business details with openTILL.',
          ].map(item => <li key={item} className="flex gap-2"><span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-600" aria-hidden="true" /><span>{item}</span></li>)}
        </ul>
        <div className="mt-5 flex gap-3 rounded-xl bg-slate-100 p-4 dark:bg-slate-800">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-slate-600 dark:text-slate-300" aria-hidden="true" />
          <p className={secondary}>Enter card numbers, bank details, tax IDs, identity documents and signed processing agreements only in the provider’s secure underwriting workflow. Keep them out of lead notes, openTILL setup forms and review messages. Never collect wallet recovery phrases or API keys.</p>
        </div>
      </section>

      <section id="msp-shift4" className={panel + ' scroll-mt-40'} aria-labelledby="msp-shift4-title">
        <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
          <div><p className="text-xs font-bold uppercase tracking-widest text-indigo-700 dark:text-indigo-300">MSP · Shift4</p><h3 id="msp-shift4-title" className="mt-1 text-xl font-bold">Submit through your own dealer account</h3></div>
          <span className="rounded-full bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-900 dark:bg-indigo-950 dark:text-indigo-200">Direct provider submission</span>
        </div>
        <Steps items={[
          {title: 'Sign in to the official Shift4 Dealer portal with your own account.', body: 'Use your Shift4-issued dealer credentials and confirm that the portal shows your dealer account. Do not use another ambassador’s credentials or the agency’s shared login.'},
          {title: 'Start and submit the merchant application in Shift4.', body: 'Follow the merchant-application workflow available to your dealer account and enter the information Shift4 requests. Complete sensitive underwriting details and agreements through the provider’s secure process. An openTILL form is not required before submitting directly.'},
          {title: 'Keep the openTILL lead and referral record current.', body: 'Have the merchant join through your openTILL invitation. Record the non-sensitive next step and application reference in the lead record so you can follow up. openTILL referral attribution and Shift4 dealer attribution are separate; confirm the provider account and application details in the portal.'},
          {title: 'Track approval in Shift4 and coordinate terminal activation.', body: 'Follow application status and requests for information in your dealer portal. Once approved, coordinate the merchant account and provisioned terminal with the merchant and Super Admin. Submission or provider approval alone does not activate the openTILL terminal connector.'},
        ]} />
        <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2">
          <ToolLink href={SHIFT4_DEALER_URL} primary external>Log in to your Shift4 dealer account</ToolLink>
          <ToolLink href={toolHref('shift4')} toolId="shift4" onOpenTool={onOpenTool}>Dealer access & support</ToolLink>
          <ToolLink href="/DeviceShop?msp=shift4" toolId="devices" options={{msp:'shift4',category:'card_readers'}} onOpenTool={onOpenTool}>Shift4 terminals</ToolLink>
        </div>
        <p className={'mt-3 ' + secondary}>Need your own dealer access? Use the dealer signup request in the Shift4 tool. You can also request optional application support from Super Admin. These internal requests do not create portal credentials, submit the merchant’s Shift4 application or accept a partner agreement.</p>
      </section>

      <section id="msp-north" className={panel + ' scroll-mt-40'} aria-labelledby="msp-north-title">
        <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
          <div><p className="text-xs font-bold uppercase tracking-widest text-indigo-700 dark:text-indigo-300">MSP · North</p><h3 id="msp-north-title" className="mt-1 text-xl font-bold">Use your assigned AppSubmit profile</h3></div>
          <span className="rounded-full bg-cyan-50 px-3 py-1.5 text-xs font-semibold text-cyan-950 dark:bg-cyan-950 dark:text-cyan-100">Ambassador-specific application link</span>
        </div>
        <Steps items={[
          {title: 'Check your AppSubmit profile in the North tool.', body: '“Ambassador North AppSubmit profiles” shows your campaign and whether its attachment is active. If approval is pending, no profile is assigned, or the attachment is paused, ask Super Admin to resolve it before sending a North application.'},
          {title: 'Have the merchant join through your openTILL invitation.', body: 'The merchant’s stored referral is used when they request North setup. They can continue from System menu → Payments → North cards using the application link assigned to that referral.'},
          {title: 'Use “Open your North application link” when sharing AppSubmit.', body: 'Copy or open the actual link shown on your assigned profile. Do not substitute a general agency link, another ambassador’s link or a made-up campaign suffix.'},
          {title: 'Follow up on provider approval and activation.', body: 'The merchant completes North’s application and agreements. Super Admin coordinates account and device approval. AppSubmit attachment records attribution; processing statements and the agreed compensation terms determine earned residuals.'},
        ]} />
        <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2">
          <ToolLink href={toolHref('north-residuals')} toolId="north-residuals" onOpenTool={onOpenTool} primary>Open North & AppSubmit</ToolLink>
          <ToolLink href={toolHref('merchants')} toolId="merchants" onOpenTool={onOpenTool}>Merchant invitations</ToolLink>
          <ToolLink href="/DeviceShop?msp=north" toolId="devices" options={{msp:'north',category:'card_readers'}} onOpenTool={onOpenTool}>North terminals</ToolLink>
        </div>
      </section>

      <section id="msp-cardpointe" className={panel + ' scroll-mt-40'} aria-labelledby="msp-cardpointe-title">
        <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
          <div><p className="text-xs font-bold uppercase tracking-widest text-indigo-700 dark:text-indigo-300">MSP · CardPointe</p><h3 id="msp-cardpointe-title" className="mt-1 text-xl font-bold">Coordinate the merchant’s terminal connection</h3></div>
          <span className="rounded-full bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-800 dark:bg-slate-800 dark:text-slate-200">Merchant setup request</span>
        </div>
        <Steps items={[
          {title: 'Record the lead and preserve your referral.', body: 'Use the same openTILL merchant invitation process. Record the business’s existing CardPointe account and terminal model as non-sensitive setup information; never request their API key or login password.'},
          {title: 'Guide the merchant owner or Super Admin to Card terminals.', body: 'In the merchant’s payment settings, choose CardPointe and complete the connection request. The owner or authorized merchant administrator submits from their own account; Super Admin can also coordinate the linked merchant setup.'},
          {title: 'Confirm provisioning before ordering or promising activation.', body: 'A CardPointe-provisioned terminal, correct merchant association and provider integration access are required. Device Shop distinguishes listed provider hardware from an active openTILL payment connector.'},
        ]} />
        <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2">
          <ToolLink href="/DeviceShop?msp=cardpointe" toolId="devices" options={{msp:'cardpointe',category:'card_readers'}} onOpenTool={onOpenTool} primary>View CardPointe terminals</ToolLink>
          <ToolLink href={toolHref('merchants')} toolId="merchants" onOpenTool={onOpenTool}>Open your merchants</ToolLink>
        </div>
      </section>

      <section className="grid gap-5 lg:grid-cols-2">
        <article className={panel}>
          <div className="flex items-center gap-3"><Building2 className="h-5 w-5 text-indigo-700 dark:text-indigo-300" aria-hidden="true" /><h3 className="text-lg font-bold">Track optional openTILL requests</h3></div>
          <p className={'mt-3 ' + secondary}>These statuses cover dealer-access and optional setup-support requests sent to Super Admin. Check your Shift4 merchant application’s actual status in your own dealer portal.</p>
          <dl className="mt-4 space-y-3 text-sm">
            {[
              ['Submitted to openTILL', 'Saved in the Super Admin queue.'],
              ['Super Admin reviewing', 'The team is checking the setup details.'],
              ['Information needed', 'Read the review message and update your request.'],
              ['Handed to provider', 'Super Admin recorded the handoff; provider approval is still separate.'],
              ['Closed', 'The internal request is closed. Read the final message before starting another request.'],
            ].map(([title, description]) => <div key={title}><dt className="font-semibold">{title}</dt><dd className="mt-0.5 text-slate-600 dark:text-slate-300">{description}</dd></div>)}
          </dl>
        </article>
        <article className={panel}>
          <h3 className="text-lg font-bold">Know what is ready to sell</h3>
          <p className={'mt-3 ' + secondary}>Super Admin controls gateway availability in openTILL. You can submit a merchant application through your own approved Shift4 dealer account while its openTILL terminal connector is pending. Automatic Shift4 and CardPointe terminal payment dispatch still requires their connectors, approved integration access and device testing. North’s existing terminal flow also requires an approved, configured merchant and compatible device.</p>
          <p className={'mt-3 ' + secondary}>Do not promise a live date, a specific processing rate, approval, hardware reuse or residual earnings until the relevant provider and Super Admin confirm them.</p>
          <div className="mt-4 rounded-xl bg-indigo-50 p-4 dark:bg-indigo-950">
            <p className="font-semibold text-indigo-950 dark:text-indigo-100">Build confidence before your next merchant conversation.</p>
            <ToolLink href={toolHref('training')} toolId="training" onOpenTool={onOpenTool}>Open Ambassador Academy</ToolLink>
          </div>
        </article>
      </section>
    </div>
  );
}
