import QuickGuide from '@/components/support/QuickGuide';
import {Button} from '@/components/ui/button';
import {Badge} from '@/components/ui/badge';
import {ArrowLeft} from 'lucide-react';

// Shared page chrome. Authentication remains around the live Settings page.
export default function SettingsShell({t, merchant, user, tabs, activeTab, setActiveTab, onBack, notice, children}) {
  return (
      <div className="min-h-screen bg-gray-50 dark:bg-gray-900">
        {/* Header */}
        <div className="bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 px-6 py-4">
          <div className="max-w-7xl mx-auto flex items-center justify-between">
            <div className="flex items-center gap-4">
              <Button
                variant="ghost"
                size="icon"
                onClick={onBack}
                aria-label="Back to System Menu"
              >
                <ArrowLeft className="w-5 h-5" />
              </Button>
              <div>
                <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('settings.title')} <QuickGuide area="settings" topic={activeTab} /></h1>
                <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
                  {merchant.business_name || merchant.display_name}
                </p>
                {user?.is_impersonating && (
                  <Badge className="mt-2 bg-orange-500">
                    {t('settings.impersonating')}
                  </Badge>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Content with sidebar */}
        <div className="max-w-7xl mx-auto p-4 md:p-8">
          {notice}
          <div className="flex flex-col md:flex-row gap-6">
            {/* Left Sidebar */}
            <div className="w-full md:w-64 flex-shrink-0">
              <div className="bg-white dark:bg-gray-800 rounded-lg shadow-sm p-2 space-y-1">
                {tabs.map((tab) => {
                  const Icon = tab.icon;
                  return (
                    <button
                      key={tab.id}
                      onClick={() => setActiveTab(tab.id)}
                      className={`w-full flex items-center gap-3 px-4 py-3 rounded-lg text-left transition-colors ${
                        activeTab === tab.id
                          ? 'bg-blue-50 dark:bg-blue-900/20 text-blue-600 dark:text-blue-400 font-medium'
                          : 'text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700'
                      }`}
                    >
                      {tab.customIcon ? (
                        <img src={tab.customIcon} alt="" className="w-5 h-5" />
                      ) : (
                        Icon && <Icon className="w-5 h-5" />
                      )}
                      <span className="text-sm">{tab.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Right Content Area */}
            <div className="flex-1">
              <div className="bg-white dark:bg-gray-800 rounded-lg shadow-sm p-6">
                {children}
              </div>
            </div>
          </div>
        </div>
      </div>
  );
}
