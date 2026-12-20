import QuickGuide from '@/components/support/QuickGuide';
import {Card, CardContent, CardHeader, CardTitle, CardDescription} from '@/components/ui/card';
import {Badge} from '@/components/ui/badge';
import {motion} from 'framer-motion';
import {Link2,Clock,AlertCircle,HelpCircle,DollarSign} from 'lucide-react';

export function SystemMenuTile({item, onNavigate:handleNavigate}) {
    const tile = (
      <Card
        key={item.id}
        className={`group h-full hover:shadow-xl hover:scale-105 transition-all cursor-pointer dark:bg-gray-800 bg-white overflow-hidden`}
        onClick={item.external_url ? undefined : () => handleNavigate(item.path)}
        role={item.external_url ? undefined : 'button'}
        tabIndex={item.external_url ? undefined : 0}
        onKeyDown={item.external_url ? undefined : event => {if(event.key==='Enter'||event.key===' '){event.preventDefault();handleNavigate(item.path);}}}
      >
        <CardHeader className="p-3 sm:p-6">
          {item.artwork || item.id === 'opentill_payments' ? (
            <div className="mb-3 flex h-24 items-center justify-center overflow-hidden transition-transform group-hover:scale-105 sm:mb-4 sm:h-28">
              {item.icon}
            </div>
          ) : (
            <div className={`w-9 h-9 sm:w-12 sm:h-12 rounded-lg bg-gradient-to-r ${item.color} flex items-center justify-center mb-3 sm:mb-4 group-hover:scale-110 transition-transform`}>
              {item.icon}
            </div>
          )}
          <CardTitle className="font-semibold text-sm sm:text-lg text-gray-900 dark:text-white mb-1 break-words leading-tight">
            {item.title}
          </CardTitle>
          <CardDescription className="text-xs sm:text-sm text-gray-500 dark:text-gray-400 break-words leading-snug">
            {item.description}
          </CardDescription>
          {item.badge && <Badge variant="secondary" className="mt-3 w-fit text-xs">{item.badge}</Badge>}
        </CardHeader>
      </Card>
    );
    return item.external_url ? (
      <a key={item.id} href={item.external_url}
        target={item.external_same_tab ? undefined : '_blank'}
        rel={item.external_same_tab ? undefined : 'noopener noreferrer'}
        className="block h-full rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500">
        {tile}
      </a>
    ) : tile;
}

export default function SystemMenuView({t, user, stats, CATEGORIES, visibleItems, renderTile, handleNavigate, community=null, communityFooter=null, advertising=null, walletAttendance=null, sessionActions=null, setupBanner=true, showStats=Boolean(user?.merchant_id), paymentGateways={isError:false}}) {
  return (
    <div className="min-h-screen bg-gradient-to-br from-gray-50 to-gray-100 dark:from-gray-900 dark:to-gray-800 p-4 md:p-8">
      {setupBanner && user?.role==='merchant_owner'&&<a href="/MerchantSetup" className="block rounded-lg border border-cyan-200 bg-cyan-50 px-5 py-3 font-semibold text-cyan-900">Business setup · wallet, features and payments →</a>}
      <div className="max-w-7xl mx-auto">
        <motion.div
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          className="text-center mb-12"
        >
          <div className="flex justify-center mb-6">
            <div className="w-24 h-24 rounded-2xl flex items-center justify-center shadow-2xl"
                 style={{background: 'linear-gradient(135deg, #42A5F5 0%, #C6EF50 100%)'}}>
              <Link2 className="w-14 h-14 text-white" />
            </div>
          </div>
          <h1 className="text-4xl sm:text-5xl font-bold text-gray-900 dark:text-white mb-2">
            {t('menu.title')}
          </h1>
          <p className="text-base sm:text-xl text-gray-600 dark:text-gray-400 mb-4">
            {t('menu.subtitle')}
          </p>
          {community}
        </motion.div>

        {showStats && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-8">
            <Card className="bg-white dark:bg-gray-800 overflow-hidden">
              <CardContent className="p-4 sm:p-6">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs sm:text-sm text-gray-500 dark:text-gray-400 truncate">{t('menu.pendingOrders')}</p>
                    <p className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-white">{stats.pendingOrders}</p>
                  </div>
                  <Clock className="w-6 h-6 sm:w-8 sm:h-8 text-blue-500 flex-shrink-0" />
                </div>
              </CardContent>
            </Card>

            <Card className="bg-white dark:bg-gray-800 overflow-hidden">
              <CardContent className="p-4 sm:p-6">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs sm:text-sm text-gray-500 dark:text-gray-400 truncate">{t('menu.lowStockItems')}</p>
                    <p className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-white">{stats.lowStockItems}</p>
                  </div>
                  <AlertCircle className="w-6 h-6 sm:w-8 sm:h-8 text-orange-500 flex-shrink-0" />
                </div>
              </CardContent>
            </Card>

            <Card className="bg-white dark:bg-gray-800 overflow-hidden">
              <CardContent className="p-4 sm:p-6">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs sm:text-sm text-gray-500 dark:text-gray-400 truncate">{t('menu.openTickets')}</p>
                    <p className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-white">{stats.openTickets}</p>
                  </div>
                  <QuickGuide topic="tickets" />
                </div>
              </CardContent>
            </Card>

            <Card className="bg-white dark:bg-gray-800 overflow-hidden">
              <CardContent className="p-4 sm:p-6">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs sm:text-sm text-gray-500 dark:text-gray-400 truncate">{t('menu.todaySales')}</p>
                    <p className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-white">${stats.todaySales}</p>
                  </div>
                  <DollarSign className="w-6 h-6 sm:w-8 sm:h-8 text-green-500 flex-shrink-0" />
                </div>
              </CardContent>
            </Card>
          </div>
        )}

        <div className="mb-8">
          {advertising}
        </div>

        {paymentGateways.isError && <div role="alert" className="mb-6 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950"><p>Payment gateway setup tiles are hidden while availability is unavailable.</p><button type="button" className="mt-2 font-semibold underline" onClick={()=>paymentGateways.refresh()}>Retry gateway availability</button></div>}
        {CATEGORIES.map((cat) => {
          const catItems = visibleItems.filter((i) => i.category === cat.id);
          if (catItems.length === 0) return null;
          return (
            <div key={cat.id} className="mb-8">
              <h2 className="text-xs sm:text-sm font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500 mb-3 px-1">
                {cat.label}
              </h2>
              <div className="grid grid-cols-2 md:grid-cols-3 gap-3 sm:gap-6">
                {catItems.map(item => (
                  <div key={item.id} className="relative min-w-0">
                    {renderTile(item)}
                    <QuickGuide variant="tile" topic={item.id} label={item.title} />
                  </div>
                ))}
              </div>
            </div>
          );
        })}

        <div className="mt-8 text-center">
          <button
            onClick={() => handleNavigate('Support')}
            className="inline-flex items-center gap-2 text-blue-600 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300"
          >
            <HelpCircle className="w-5 h-5" />
            <span>{t('menu.needHelp')}</span>
          </button>
        </div>

        <div className="mt-10 border-t dark:border-gray-700 pt-8">
          {communityFooter}
        </div>

        {sessionActions}

      </div>
    </div>
  );
}
