import DUCPrice from '@/components/shared/DUCPrice';
import {Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle} from '@/components/ui/card';
import {Button} from '@/components/ui/button';
import {Badge} from '@/components/ui/badge';
import {Clock, CheckCircle, Lock} from 'lucide-react';
import {createPageUrl} from '@/utils';
import {useLanguage} from '@/lib/i18n/useLanguage';

export const getChipStatus = (chip) => {
    if (chip.coming_soon) return 'COMING_SOON';
    if (chip.billing_type!=='INCLUDED' && chip.total_supply && chip.mints_count >= chip.total_supply) return 'SOLD_OUT';
    if (chip.start_time && new Date(chip.start_time) > new Date()) return 'COMING_SOON';
    if(chip.end_time&&new Date(chip.end_time)<new Date())return 'ENDED';
    if(chip.billing_type==='INCLUDED')return chip.activation_available?'INCLUDED':'SETUP_REQUIRED';
    if(!chip.purchase_enabled)return 'SETUP_REQUIRED';
    return 'LIVE';
  };

export function ChipGrid({ chips }) {
  const { t } = useLanguage();
  if (chips.length === 0) {
    return (
      <div className="text-center py-12">
        <Lock className="w-12 h-12 text-slate-400 mx-auto mb-4" />
        <p className="text-slate-500">{t('marketplace.noChips')}</p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
      {chips.map(chip => (
        <ChipMarketCard key={chip.id} chip={chip} status={getChipStatus(chip)} />
      ))}
    </div>
  );
}

export default function ChipMarketCard({ chip, status = getChipStatus(chip) }) {
  const { t } = useLanguage();
  const statusConfig = {
    INCLUDED: {color:'bg-emerald-700',text:'Included with core',icon:CheckCircle},
    SETUP_REQUIRED: {color:'bg-slate-700',text:'Setup required',icon:Clock},
    ENDED: {color:'bg-slate-700',text:'Offer ended',icon:Clock},
    LIVE: { color: 'bg-green-700', text: chip.activation_type==='builder_extension'?'Mint available':t('marketplace.statusLive'), icon: CheckCircle },
    COMING_SOON: { color: 'bg-amber-800', text: t('marketplace.statusComingSoon'), icon: Clock },
    SOLD_OUT: { color: 'bg-red-500', text: t('marketplace.statusSoldOut'), icon: Lock }
  };

  const config = statusConfig[status];
  const Icon = config.icon;

  return (
    <Card className="group h-full flex flex-col hover:shadow-2xl transition-all duration-300 border-2 hover:border-cyan-400">
      <CardHeader>
        <div className="relative mb-4">
          <img 
            src={chip.image_url || (chip.activation_type==='builder_extension'?'/chips/builder.svg':'/duc-token.png')} 
            alt={chip.name}
            className="w-full aspect-square rounded-lg object-cover"
          />
          <Badge className={`absolute top-2 left-2 ${config.color} text-white shadow-lg z-10`}>
            <Icon className="w-3 h-3 mr-1" />
            {config.text}
          </Badge>
        </div>
        <CardTitle className="text-xl">{chip.name}</CardTitle>
        <CardDescription>{chip.short_description}</CardDescription>
        {chip.coming_soon&&<p className="text-sm leading-5 text-amber-900 dark:text-amber-200">Preview only. Subscriptions are not open yet.</p>}
        {chip.activation_type==='builder_extension'&&<p className="text-xs leading-5 text-indigo-800 dark:text-indigo-200">{chip.runtime_available?'Mint and activate this Chip, then open its reviewed app in your merchant workspace. Follow the builder’s setup instructions.':'App setup required — openTILL deployment and testing are pending.'}</p>}
        {chip.builder_id && <a href={createPageUrl(`BuilderProfile?id=${encodeURIComponent(chip.builder_id)}`)} className="text-sm font-semibold text-cyan-800 dark:text-cyan-300 underline underline-offset-4">By {chip.builder_name || 'this builder'}</a>}
        {chip.billing_type==='INCLUDED'&&<p className="text-xs leading-5 text-emerald-800 dark:text-emerald-200">Automatically included for active merchants. No purchase, renewal or NFT transaction.</p>}
        {chip.billing_type==='FREE'&&<p className="text-xs leading-5 text-slate-600 dark:text-slate-300">$0 Chip price. Wallet approval, SOL network fees and NFT account rent still apply.</p>}
        {chip.feature_flags?.includes('moonpay_commerce')&&<p className="text-xs leading-5 text-violet-800 dark:text-violet-200">{chip.purchase_enabled?'Connect and verify your merchant account before subscribing.':chip.activation_note}</p>}
        {chip.feature_flags?.includes('paypal')&&<p className="text-xs leading-5 text-blue-800 dark:text-blue-200">Requires Chip activation and your own verified Live PayPal Business connection. Card options depend on PayPal eligibility.</p>}
      </CardHeader>
      <CardContent>
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-sm text-slate-500">{t('marketplace.type')}</span>
            <Badge variant="outline">{chip.billing_type}</Badge>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-sm text-slate-500">{t('marketplace.price')}</span>
            <span className="font-bold text-cyan-600">
              <DUCPrice chip={chip} suffix={chip.billing_type==='RECURRING' ? '/'+String(chip.interval||'period').toLowerCase().replace(/ly$/, '') : ''}/>
            </span>
          </div>
          {chip.billing_type!=='INCLUDED' && chip.total_supply && (
            <div className="flex items-center justify-between">
              <span className="text-sm text-slate-500">{t('marketplace.supply')}</span>
              <span className="text-sm">{chip.mints_count || 0}/{chip.total_supply}</span>
            </div>
          )}
        </div>
      </CardContent>
      <CardFooter className="mt-auto">
        <Button
          asChild={status !== 'SOLD_OUT'}
          className="w-full bg-cyan-600 hover:bg-cyan-700"
          disabled={status === 'SOLD_OUT'}
        >
          {status === 'SOLD_OUT' ? t('marketplace.statusSoldOut') : <a href={createPageUrl(`ChipDetail?id=${encodeURIComponent(chip.id)}`)}>{t('marketplace.viewDetails')}</a>}
        </Button>
      </CardFooter>
    </Card>
  );
}
