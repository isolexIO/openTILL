import AmbassadorBusinessDetails from '@/components/dealer/AmbassadorBusinessDetails';
import QuickGuide from '@/components/support/QuickGuide';
import {ambassadorNetworkKeys,mergeMerchantNetworks} from '@/lib/merchantAmbassadorAssignment';
import AmbassadorToolMenu from '@/components/dealer/AmbassadorToolMenu';
import MSPSubmissionGuide from '@/components/dealer/MSPSubmissionGuide';
import {RoleArtwork} from '@/components/recruitment/RecruitHero';
import {AMBASSADOR_TOOLS,ambassadorWorkspaceReducer,ambassadorWorkspaceState,ambassadorToolHref} from '@/lib/ambassadorNavigation';
import AmbassadorMining, { PhoneMiningRoute } from '../components/dealer/AmbassadorMining';
import AmbassadorTraining from '../components/dealer/AmbassadorTraining';
import {useAmbassadorFavicon} from '@/hooks/useAmbassadorFavicon';
import Shift4AmbassadorPanel from '@/components/payment/Shift4AmbassadorPanel';
import NorthSubagentPanel from '@/components/payment/NorthSubagentPanel';
import { useState, useEffect, useReducer } from 'react';
import { Navigate } from 'react-router-dom';
import DeviceShopPage from './DeviceShop';
import { openTILL } from '@/api/openTILLClient';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { createPageUrl } from '@/utils';
import {
  Store, DollarSign, TrendingUp, Settings, CreditCard, Sparkles, Users,
  LogOut, X, Globe, BarChart3, Wallet, Target, GraduationCap
} from 'lucide-react';
import StripeConnectSetup from '../components/dealer/StripeConnectSetup.jsx';
import SNSSubdomainRegistration from '../components/dealer/SNSSubdomainRegistration.jsx';
import PayoutDashboard from '../components/dealer/PayoutDashboard.jsx';
import AIMarketingTools from '../components/dealer/AIMarketingTools.jsx';
import BrochureMarketingCard from '../components/dealer/BrochureMarketingCard.jsx';
import MerchantManagement from '../components/dealer/MerchantManagement.jsx';
import LeadManagement from '../components/dealer/LeadManagement.jsx';
import StaffManagement from '../components/dealer/StaffManagement.jsx';
import MerchantAnalytics from '../components/dealer/MerchantAnalytics.jsx';
import AmbassadorRecruitment from '../components/dealer/AmbassadorRecruitment.jsx';
import DealerBrandingSettings from '../components/dealer/DealerBrandingSettings.jsx';
import ICOLink from '../components/vault/ICOLink';
import { useLanguage } from '@/lib/i18n/useLanguage';

export default function DealerDashboardPage() {
  // Old wallet bookmarks now open the dedicated page, without forwarding a
  // selected ambassador profile or other dashboard query parameters.
  if (new URLSearchParams(window.location.search).get('tab') === 'wallet') return <Navigate to="/SMPFWallet" replace />;
  const id = new URLSearchParams(window.location.search).get('miningRoute');
  if (id !== null) return <PhoneMiningRoute key={id} id={id} />;
  return <DealerDashboard />;
}

function DealerDashboard() {
  const [workspace,dispatchWorkspace]=useReducer(ambassadorWorkspaceReducer,window.location.search,ambassadorWorkspaceState);
  const tab=workspace.active;
  const [deviceRequest,setDeviceRequest]=useState({category:'terminals'});
  const toolHref=id=>ambassadorToolHref(id,window.location.search);
  const openTool=(id,options)=>{
    if(id==='wallet'){window.location.assign('/SMPFWallet');return;}
    const next=ambassadorWorkspaceReducer(workspace,{type:'open',id});
    if(next===workspace)return;
    if(id==='devices'&&options)setDeviceRequest({...options});
    dispatchWorkspace({type:'open',id});
    if(next.active!==tab)window.history.pushState(window.history.state,'',toolHref(next.active));
  };
  const closeTool=id=>{
    const next=ambassadorWorkspaceReducer(workspace,{type:'close',id});
    dispatchWorkspace({type:'close',id});
    if(next.active!==tab)window.history.replaceState(window.history.state,'',toolHref(next.active));
  };
  useEffect(()=>{
    const restore=()=>dispatchWorkspace({type:'open',id:ambassadorWorkspaceState(window.location.search).active});
    window.addEventListener('popstate',restore);
    return ()=>window.removeEventListener('popstate',restore);
  },[]);
  const { t } = useLanguage();
  const [dealer, setDealer] = useState(null);
  const [merchants, setMerchants] = useState([]);
  const [stats, setStats] = useState({ totalMerchants: 0, activeMerchants: 0, monthlyRevenue: 0, pendingCommission: 0 });
  const [loading, setLoading] = useState(true);
  const [currentUser, setCurrentUser] = useState(null);
  useAmbassadorFavicon(dealer?.favicon_url);

  useEffect(() => { loadDealerData(); }, []);

  const loadDealerData = async () => {
    try {
      if(!dealer)setLoading(true);
      const pinUserJSON = localStorage.getItem('pinLoggedInUser');
      let user = null;
      if (pinUserJSON) { try { user = JSON.parse(pinUserJSON); } catch { } }

      let dealerData;
      let merchantList = [];

      // Ambassador Hub session (email / Google / wallet sign-up): authenticate
      // via the dealerToken JWT and load through the service role, because
      // these sessions have no platform User with dealer_id and can't read
      // Ambassador/Merchant records through the RLS-scoped client.
      const token = localStorage.getItem('dealerToken');
      if (token) {
        try {
          const { data } = await openTILL.functions.invoke('dealerAuth', { action: 'verify', token });
          if (data?.success) {
            dealerData = data.dealer;
            merchantList = data.merchants || [];
            if (data.user) user = data.user;
          } else {
            localStorage.removeItem('dealerToken');
            localStorage.removeItem('dealerData');
            localStorage.removeItem('pinLoggedInUser');
            window.location.href = createPageUrl('DealerLanding');
            return;
          }
        } catch {
          localStorage.removeItem('dealerToken');
          localStorage.removeItem('dealerData');
          window.location.href = createPageUrl('DealerLanding');
          return;
        }
      }

      // Platform-authenticated flow (root/admin impersonation or dealer_admin
      // signed in via EmailLogin with a real platform session + dealer_id).
      if (!dealerData) {
        if (!user) {
          try { user = await openTILL.auth.me(); } catch {
            window.location.href = createPageUrl('EmailLogin'); return;
          }
        }
        if (!user || !['dealer_admin', 'ambassador', 'root_admin', 'super_admin', 'admin'].includes(user.role)) {
          window.location.href = createPageUrl('EmailLogin'); return;
        }

        if (['ambassador','dealer_admin'].includes(user.role)) {
          const {data}=await openTILL.functions.invoke('dealerAuth',{action:'verify'});
          if(data?.success){dealerData=data.dealer;merchantList=data.merchants || [];user=data.user;}
        } else {
          const dealerId = new URLSearchParams(window.location.search).get('dealer_id');
          if(dealerId){
            const [canonical,legacy]=await Promise.all([
              openTILL.entities.Ambassador.get(dealerId).catch(error=>{if(error.status===404)return null;throw error;}),
              openTILL.entities.Ambassador.filter({legacy_dealer_id:dealerId}),
            ]);
            dealerData=canonical||legacy[0];
          }else dealerData=(await openTILL.entities.Ambassador.list())[0];
          if(dealerData)merchantList=mergeMerchantNetworks(await Promise.all(
            ambassadorNetworkKeys(dealerData).map(id=>openTILL.entities.Merchant.filter({dealer_id:id}))
          ));
        }
      }

      if (!dealerData) throw new Error('No dealer found');
      setCurrentUser(user);
      setDealer(dealerData);
      setMerchants(merchantList);
      const activeMerchants = merchantList.filter(m => m.status === 'active').length;
      const monthlyRevenue = merchantList.reduce((s, m) => s + (m.total_revenue || 0), 0);
      setStats({ totalMerchants: merchantList.length, activeMerchants, monthlyRevenue, pendingCommission: dealerData.commission_pending || 0 });
    } catch (err) {
      console.error(err);
    } finally { setLoading(false); }
  };

  const handleLogout = async () => {
    localStorage.removeItem('pinLoggedInUser');
    localStorage.removeItem('dealerToken');
    localStorage.removeItem('dealerData');
    try {
      // End the platform session too — Google-authenticated ambassadors would
      // otherwise bounce straight back into the dashboard via the landing
      // page's checkExistingAuth, which re-issues a dealerToken from the live
      // platform session.
      await openTILL.auth.logout(createPageUrl('DealerLanding'));
    } catch {
      window.location.href = createPageUrl('DealerLanding');
    }
  };

  if (loading) return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-purple-950 to-slate-900 flex items-center justify-center">
      <div className="text-center">
        <div className="w-12 h-12 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin mx-auto mb-4" />
        <p className="text-white/50 text-sm">{t('dealer.loading')}</p>
      </div>
    </div>
  );

  if (!dealer) return (
    <div className="min-h-screen flex items-center justify-center bg-slate-900">
      <Card className="max-w-md bg-white/5 border-white/10">
        <CardHeader><CardTitle className="text-white">{t('dealer.noAccount')}</CardTitle></CardHeader>
        <CardContent>
          <p className="text-white/50 mb-4">{t('dealer.unableLoad')}</p>
          <Button onClick={() => window.location.href = createPageUrl('DealerLanding')} className="w-full">
            {t('dealer.goLanding')}
          </Button>
        </CardContent>
      </Card>
    </div>
  );

  const isOverview=tab==='overview';
  const activeTool=AMBASSADOR_TOOLS.find(item=>item.id===tab);
  const linkedDealerId=currentUser?.dealer_id || currentUser?.ambassador_id || dealer.legacy_dealer_id || dealer.id;
  const workspaces={
    merchants:<MerchantManagement active={tab==='merchants'} dealerId={linkedDealerId} initialMerchants={merchants}/>,
    leads:<LeadManagement onBusiness={()=>openTool('business-details')} active={tab==='leads'} dealerId={(['ambassador','dealer_admin'].includes(currentUser?.role)&&(currentUser.dealer_id||currentUser.ambassador_id))||dealer.legacy_dealer_id}/>,
    mining:<AmbassadorMining/>,
    brochures:<BrochureMarketingCard dealer={dealer}/>,
    marketing:<AIMarketingTools adminView={['root_admin','super_admin','admin'].includes(currentUser?.role)} dealerId={linkedDealerId}/>,
    analytics:<MerchantAnalytics active={tab==='analytics'} dealerId={linkedDealerId}/>,
    shift4:<Shift4AmbassadorPanel/>,
    'msp-guide':<MSPSubmissionGuide toolHref={toolHref} onOpenTool={openTool}/>,
    'north-residuals':<NorthSubagentPanel ambassadorId={dealer.id}/>,
    training:<AmbassadorTraining key={currentUser?.id||dealer.id} accountId={currentUser?.id} embedded/>,
    devices:<DeviceShopPage embedded requestedFilters={deviceRequest}/>,
    payouts:<PayoutDashboard dealer={dealer} onUpdate={loadDealerData}/>,
    'chip-commissions':<PayoutDashboard chipsOnly onOpenPayouts={()=>openTool('payouts')}/>,
    ambassadors:<AmbassadorRecruitment dealer={dealer}/>,
    staff:<StaffManagement dealerId={linkedDealerId}/>,
    'business-details':<AmbassadorBusinessDetails/>,
    branding:<DealerBrandingSettings dealer={dealer} onUpdate={loadDealerData}/>,
    identity:<StripeConnectSetup dealer={dealer} onUpdate={loadDealerData}/>,
    domains:<SNSSubdomainRegistration ownerType="ambassador" ownerId={dealer.id} onUpdate={loadDealerData}/>,
    settings:<Tabs defaultValue="branding" className="space-y-4"><TabsList className="flex-wrap h-auto gap-1"><TabsTrigger value="business-details">Business details</TabsTrigger><TabsTrigger value="branding">{t('dealer.branding')}</TabsTrigger><TabsTrigger value="payments">Identity & payout wallet</TabsTrigger><TabsTrigger value="domains">{t('dealer.snsSubdomain')}</TabsTrigger></TabsList><TabsContent value="business-details"><AmbassadorBusinessDetails/></TabsContent><TabsContent value="branding"><DealerBrandingSettings dealer={dealer} onUpdate={loadDealerData}/></TabsContent><TabsContent value="payments"><StripeConnectSetup dealer={dealer} onUpdate={loadDealerData}/></TabsContent><TabsContent value="domains"><SNSSubdomainRegistration ownerType="ambassador" ownerId={dealer.id} onUpdate={loadDealerData}/></TabsContent></Tabs>,
  };

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-950">
      {/* Top Bar */}
      <div className="border-b border-white/10 dark:border-gray-800 bg-white dark:bg-gray-900 shadow-sm">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            {dealer.logo_url ? (
              <img src={dealer.logo_url} alt={dealer.name} className="h-9 object-contain" />
            ) : (
              <img src="/duc-token.png" alt="openTILL" className="w-9 h-9" />
            )}
            <div>
              <div className="font-bold text-gray-900 dark:text-white text-sm leading-none truncate max-w-[110px] sm:max-w-xs">{dealer.name}</div>
              <div className="text-xs text-gray-400 flex items-center gap-1 mt-0.5">
                {t('dealer.ambassadorDashboard')}
                {['root_admin', 'super_admin', 'admin'].includes(currentUser?.role) && (
                  <Badge variant="destructive" className="text-xs py-0 px-1.5 h-4">{t('dealer.adminView')}</Badge>
                )}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {dealer.domain && (
              <a href={`https://${dealer.domain}`} target="_blank" rel="noopener noreferrer">
                <Button variant="ghost" size="sm" className="text-gray-500 dark:text-gray-400 hidden md:flex">
                  <Globe className="w-4 h-4 mr-1" /> {dealer.domain}
                </Button>
              </a>
            )}
            <Button variant="ghost" size="sm" onClick={() => openTool('wallet')} className="text-gray-500 dark:text-gray-400">
              <Wallet className="w-4 h-4 sm:mr-1" /> <span className="hidden sm:inline">{t('dealer.wallet')}</span>
            </Button>
            <Button variant="ghost" size="sm" onClick={handleLogout} className="text-gray-500 dark:text-gray-400">
              <LogOut className="w-4 h-4 sm:mr-1" /> <span className="hidden sm:inline">{t('dealer.logout')}</span>
            </Button>
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8">
        <Tabs value={tab} onValueChange={openTool} className="space-y-6">
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1 overflow-x-auto pb-1">
              <TabsList aria-label="Open ambassador tools" className="h-auto min-w-max justify-start gap-1 border border-slate-200 bg-slate-100 p-1.5 dark:border-slate-700 dark:bg-slate-900">
                {workspace.open.map(id=>{const label=id==='overview'?'All tools':AMBASSADOR_TOOLS.find(tool=>tool.id===id)?.label||'Business settings';return <div key={id} className="flex items-center rounded-lg" role="presentation"><TabsTrigger value={id} className="min-h-11 px-4">{label}</TabsTrigger>{id!=='overview'&&<button type="button" aria-label={'Close '+label+' tab'} title="Close this tab (unsaved drafts will be cleared)" onClick={()=>closeTool(id)} className="mr-1 rounded-md p-2 text-slate-500 hover:bg-slate-200 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-white"><X aria-hidden="true" className="h-4 w-4"/></button>}</div>;})}
              </TabsList>
            </div>
            <QuickGuide area="ambassador" topic={tab} />
          </div>
        {isOverview ? <section className="mb-7 overflow-hidden rounded-3xl bg-gradient-to-br from-slate-950 via-indigo-950 to-slate-900 text-white"><div className="grid items-center gap-2 px-6 py-8 sm:px-9 md:grid-cols-[1fr_220px] md:py-5"><div className="max-w-2xl"><p className="text-xs font-bold uppercase tracking-[.18em] text-lime-300">Your co-branded business hub</p><h1 className="mt-3 text-3xl font-black leading-tight sm:text-4xl">{t('dealer.welcomeBack')}{currentUser?.full_name ? `, ${currentUser.full_name.split(' ')[0]}` : ''}.</h1><p className="mt-3 max-w-xl text-base leading-relaxed text-slate-300">Find your next opportunity, help merchants get started and keep your business moving. Your tools are grouped below.</p><div className="mt-5 flex flex-wrap gap-3"><button type="button" onClick={()=>openTool('msp-guide')} className="rounded-xl bg-lime-300 px-4 py-3 text-sm font-bold text-slate-950 hover:bg-lime-200">MSP submission guide</button><button type="button" onClick={()=>openTool('training')} className="rounded-xl border border-white/30 px-4 py-3 text-sm font-semibold text-white hover:bg-white/10">Ambassador Academy</button></div></div><RoleArtwork role="ambassador" className="hidden w-[220px] justify-self-end md:block"/></div></section> : <header className="mb-7"><button type="button" onClick={()=>openTool('overview')} className="inline-flex items-center gap-2 text-sm font-semibold text-indigo-700 hover:underline dark:text-indigo-300">← All ambassador tools</button><h1 className="mt-4 text-2xl font-black text-slate-900 sm:text-3xl dark:text-white">{activeTool?.label || 'Business settings'}</h1><p className="mt-2 max-w-3xl text-sm leading-relaxed text-slate-600 dark:text-slate-300">{activeTool?.description || 'Manage your co-branding, identity, payout wallet and SNS subdomain.'}</p>{['shift4','north-residuals'].includes(tab)&&<button type="button" onClick={()=>openTool('msp-guide')} className="mt-3 inline-flex rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm font-semibold text-blue-900 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-200">Read the MSP submission instructions</button>}</header>}

        {/* Stats */}
        {isOverview && <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-8">
          {[
            { label: t('dealer.totalMerchants'), value: stats.totalMerchants, sub: `${stats.activeMerchants} ${t('dealer.active')}`, icon: Store, color: 'text-blue-600', bg: 'bg-blue-50 dark:bg-blue-900/20' },
            { label: t('dealer.networkRevenue'), value: `$${stats.monthlyRevenue.toLocaleString()}`, sub: t('dealer.allMerchants'), icon: TrendingUp, color: 'text-emerald-600', bg: 'bg-emerald-50 dark:bg-emerald-900/20' },
            { label: t('dealer.pendingCommission'), value: `$${stats.pendingCommission.toFixed(2)}`, sub: t('dealer.awaitingPayout'), icon: DollarSign, color: 'text-purple-600', bg: 'bg-purple-50 dark:bg-purple-900/20' },
            { label: t('dealer.commissionRate'), value: `${dealer.commission_percent || 0}%`, sub: t('dealer.onMerchantFees'), icon: CreditCard, color: 'text-orange-600', bg: 'bg-orange-50 dark:bg-orange-900/20' },
          ].map((s, i) => (
            <Card key={i} className="dark:bg-gray-900 dark:border-gray-800">
              <CardContent className="p-3 sm:p-5">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-xs text-gray-500 dark:text-gray-400 font-medium">{s.label}</span>
                  <div className={`w-8 h-8 rounded-lg ${s.bg} flex items-center justify-center`}>
                    <s.icon className={`w-4 h-4 ${s.color}`} />
                  </div>
                </div>
                <div className="text-lg sm:text-2xl font-black text-gray-900 dark:text-white break-words">{s.value}</div>
                <p className="text-xs text-gray-400 mt-1">{s.sub}</p>
              </CardContent>
            </Card>
          ))}
        </div>}

        {workspace.open.map(id=><TabsContent key={id} value={id} forceMount hidden={tab!==id} className={tab===id?'space-y-6':'hidden'}>
          {id==='overview'?<><AmbassadorToolMenu onOpenTool={openTool}/><ICOLink className="mt-8"/></>:workspaces[id]}
        </TabsContent>)}
        </Tabs>

      </div>
    </div>
  );
}
