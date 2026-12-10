import SettingsShell from '@/components/settings/SettingsShell';
import StripeMerchantSetup from '@/components/payment/StripeMerchantSetup';
import {stripeSetupVisible} from '@/lib/stripeSetupVisibility';
import usePaymentGateways from '@/hooks/usePaymentGateways';
import {usePaymentAvailability} from '@/hooks/usePaymentAvailability';
import ReceiptSettings from './ReceiptSettings';
import EvmWalletLogin from '@/components/auth/EvmWalletLogin';
import { useState, useEffect } from 'react';
import { openTILL } from '@/api/openTILLClient';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { AlertCircle, Loader2, ArrowLeft, Settings as SettingsIcon, CreditCard, DollarSign, Monitor, Layers, ShoppingBag, Globe, Wallet, Shield, Printer, Trash2, Users, Store } from 'lucide-react';
import { createPageUrl } from '@/utils';
import { useNavigate } from 'react-router-dom';
import PermissionGate from '@/components/PermissionGate';

// Import tab components
import GeneralTab from '../components/settings/GeneralTab';
import PaymentGatewaysTab from '../components/settings/PaymentGatewaysTab';
import PricingTab from '../components/settings/PricingTab';
import DevicesTab from '../components/settings/DevicesTab';
import DepartmentsTab from '../components/settings/DepartmentsTab';
import CustomerDisplayTab from '../components/settings/CustomerDisplayTab';
import WalletPaymentsTab from '../components/settings/WalletPaymentsTab';
import Web3IdentityTab from '../components/settings/Web3IdentityTab';
import StaffManagementTab from '../components/settings/StaffManagementTab';
import SecurityTab from '../components/settings/SecurityTab';
import TwoFactorTab from '../components/settings/TwoFactorTab';
import LocationsManager from '../components/locations/LocationsManager';
import { useLanguage } from '@/lib/i18n/useLanguage';

export default function SettingsPage() {
  const paymentGateways = usePaymentGateways();
  const paymentAvailability = usePaymentAvailability();
  const navigate = useNavigate();
  const { t } = useLanguage();
  const [user, setUser] = useState(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [merchant, setMerchant] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [activeTab, setActiveTab] = useState(['receipts','wallet-payments','payments','stripe','devices'].includes(new URLSearchParams(location.search).get('tab')) ? new URLSearchParams(location.search).get('tab') : 'general');

  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    try {
      setLoading(true);
      setError(null);
      console.log('Settings: Starting data load...');
      
      const pinUserJSON = openTILL.auth.isMerchantPreview() ? null : localStorage.getItem('pinLoggedInUser');
      let currentUser = null;
      
      if (pinUserJSON) {
        try {
          currentUser = JSON.parse(pinUserJSON);
          console.log('Settings: Loaded pinLoggedInUser:', {
            email: currentUser.email,
            merchant_id: currentUser.merchant_id,
            role: currentUser.role
          });
        } catch (e) {
          console.error('Settings: Error parsing pinLoggedInUser:', e);
        }
      }
      
      if (!currentUser) {
        try {
          currentUser = await openTILL.auth.me();
          console.log('Settings: Loaded from auth.me():', {
            email: currentUser?.email,
            merchant_id: currentUser?.merchant_id,
            role: currentUser?.role
          });
        } catch (e) {
          console.error('Settings: auth.me() failed:', e);
        }
      }

      if (!currentUser) {
        throw new Error('No authenticated user found. Please log in.');
      }

      setUser(currentUser);

      if (!currentUser.merchant_id) {
        throw new Error('User account is not associated with any merchant. Please contact support.');
      }

      console.log('Settings: Loading merchant ID:', currentUser.merchant_id);
      
      let merchantData = null;
      
      try {
        merchantData = await openTILL.entities.Merchant.get(currentUser.merchant_id);
        console.log('Settings: Loaded merchant via get():', merchantData?.business_name);
      } catch (getError) {
        console.warn('Settings: get() failed, trying filter...', getError.message);
        
        try {
          const merchants = await openTILL.entities.Merchant.filter({
            id: currentUser.merchant_id
          });
          
          if (merchants && merchants.length > 0) {
            merchantData = merchants[0];
            console.log('Settings: Loaded merchant via filter():', merchantData?.business_name);
          }
        } catch (filterError) {
          console.error('Settings: filter() also failed:', filterError);
        }
      }

      // Final fallback: look up by owner_email
      if (!merchantData && currentUser.email) {
        try {
          const byEmail = await openTILL.entities.Merchant.filter({ owner_email: currentUser.email });
          if (byEmail && byEmail.length > 0) {
            merchantData = byEmail[0];
            console.log('Settings: Loaded merchant via email fallback:', merchantData?.business_name);
            // Update localStorage with correct merchant_id
            const updated = { ...currentUser, merchant_id: merchantData.id };
            localStorage.setItem('pinLoggedInUser', JSON.stringify(updated));
            setUser(updated);
          }
        } catch (emailError) {
          console.error('Settings: email fallback failed:', emailError);
        }
      }

      // Backend function fallback: use service-role function that bypasses RLS
      // (needed for virtual/pin-login users who have no standard account session)
      if (!merchantData) {
        try {
          console.log('Settings: Trying manageMerchantAdmin backend function...');
          const { data: adminResult } = await openTILL.functions.invoke('manageMerchantAdmin', {
            action: 'get',
            email: currentUser.email,
            merchant_id: currentUser.merchant_id,
            session_token: localStorage.getItem('pinSessionToken')
          });
          if (adminResult && adminResult.success && adminResult.merchant) {
            merchantData = adminResult.merchant;
            console.log('Settings: Loaded merchant via manageMerchantAdmin:', merchantData?.business_name);
          }
        } catch (adminError) {
          console.error('Settings: manageMerchantAdmin fallback failed:', adminError);
        }
      }

      if (!merchantData) {
        throw new Error(`Merchant not found (ID: ${currentUser.merchant_id}). The merchant may have been deleted or you may not have access.`);
      }

      if (!merchantData.settings) {
        console.warn('Settings: Merchant has no settings object, creating default...');
        merchantData.settings = {
          timezone: 'America/New_York',
          currency: 'USD',
          tax_rate: 0.08,
          pricing_and_surcharge: {},
          payment_gateways: {},
          customer_display: {},
          age_verification: { enabled: true },
          kitchen_display: { enabled: true },
          hardware: {}
        };
      }

      setMerchant(merchantData);
      console.log('Settings: All data loaded successfully');

    } catch (error) {
      console.error('Settings: Fatal error loading data:', error);
      setError(error.message || 'Failed to load settings');
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async (updates) => {
    if (!merchant) {
      alert('Merchant not loaded. Cannot save settings.');
      return false;
    }

    setSaving(true);
    try {
      console.log('Settings: Saving updates:', updates);

      const updatedSettings = {
        ...(merchant.settings || {}),
        ...(updates.settings || {})
      };

      const updatedMerchant = {
        ...merchant,
        ...updates,
        settings: updatedSettings
      };

      let saveSuccess = false;
      try {
        await openTILL.entities.Merchant.update(merchant.id, updatedMerchant);
        saveSuccess = true;
      } catch (updateError) {
        console.warn('Settings: SDK update failed, trying backend function...', updateError.message);
      }

      if (!saveSuccess) {
        const { data: adminResult } = await openTILL.functions.invoke('manageMerchantAdmin', {
          action: 'update',
          email: user.email,
          merchant_id: merchant.id,
          data: updatedMerchant,
          session_token: localStorage.getItem('pinSessionToken')
        });
        if (!adminResult || !adminResult.success) {
          throw new Error(adminResult?.error || 'Failed to save settings via backend function');
        }
      }

      console.log('Settings: Saved successfully');

      let refreshedMerchant = null;
      try {
        refreshedMerchant = await openTILL.entities.Merchant.get(merchant.id);
      } catch (refreshError) {
        const { data: refreshResult } = await openTILL.functions.invoke('manageMerchantAdmin', {
          action: 'get',
          email: user.email,
          merchant_id: merchant.id,
          session_token: localStorage.getItem('pinSessionToken')
        });
        refreshedMerchant = refreshResult?.merchant || updatedMerchant;
      }
      setMerchant(refreshedMerchant);

      alert('Settings saved successfully!');
      return true;
    } catch (error) {
      console.error('Settings: Save error:', error);
      alert('Failed to save settings: ' + error.message);
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleUserUpdate = async (updates) => {
    if (!user) {
      alert('User not loaded. Cannot save.');
      return;
    }

    setSaving(true);
    try {
      console.log('Settings: Updating user:', updates);
      
      await openTILL.entities.User.update(user.id, updates);
      
      const updatedUser = { ...user, ...updates };
      setUser(updatedUser);
      localStorage.setItem('pinLoggedInUser', JSON.stringify(updatedUser));
      
      alert('User settings saved successfully!');
    } catch (error) {
      console.error('Settings: User update error:', error);
      alert('Failed to save: ' + error.message);
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateSettings = async (newSettings) => {
    await handleSave({ settings: newSettings });
  };

  const handleDeleteAccount = async () => {
    if (deleteConfirmText !== 'DELETE') {
      alert('Please type DELETE to confirm.');
      return;
    }
    try {
      await openTILL.entities.Merchant.update(merchant.id, { status: 'cancelled' });
      localStorage.removeItem('pinLoggedInUser');
      openTILL.auth.logout(createPageUrl('Home'));
    } catch (err) {
      alert('Failed to delete account: ' + err.message);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-gray-50 dark:bg-gray-900">
        <div className="text-center">
          <Loader2 className="w-12 h-12 animate-spin mx-auto mb-4 text-blue-600" />
          <p className="text-gray-600 dark:text-gray-400">{t('settings.loading')}</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-gray-50 dark:bg-gray-900 p-4">
        <Card className="w-full max-w-lg">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-red-600">
              <AlertCircle className="w-6 h-6" />
              {t('settings.errorLoading')}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="p-4 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg">
              <p className="text-red-800 dark:text-red-300 font-medium">{error}</p>
            </div>
            
            {user && (
              <div className="text-sm text-gray-600 dark:text-gray-400 p-4 bg-gray-50 dark:bg-gray-800 rounded-lg space-y-1">
                <p><strong>User:</strong> {user.email}</p>
                <p><strong>Role:</strong> {user.role}</p>
                <p><strong>Merchant ID:</strong> {user.merchant_id || 'None'}</p>
                {user.is_impersonating && (
                  <Badge className="mt-2 bg-orange-500">Impersonating</Badge>
                )}
              </div>
            )}

            <div className="flex gap-2">
              <Button
                variant="outline"
                onClick={() => window.location.href = createPageUrl('SystemMenu')}
                className="flex-1"
              >
                {t('settings.backToMenu')}
              </Button>
              <Button
                onClick={loadData}
                className="flex-1"
              >
                {t('settings.retry')}
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!merchant) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-gray-50 dark:bg-gray-900 p-4">
        <Card className="w-full max-w-lg">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-orange-600">
              <AlertCircle className="w-6 h-6" />
              {t('settings.noMerchant')}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-gray-600 dark:text-gray-400">
              {t('settings.noMerchantDesc')}
            </p>
            
            <Button
              onClick={() => window.location.href = createPageUrl('SystemMenu')}
              className="w-full"
            >
              {t('settings.backToMenu')}
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const tabs = [
    { id:'receipts', label:'Receipts', icon:Printer },
    { id: 'general', label: t('settings.tabGeneral'), icon: SettingsIcon },
    { id: 'wallet-payments', label: t('settings.tabWalletPayments'), icon: Wallet },
    { id: 'staff', label: t('settings.tabStaff'), icon: Users },
    { id: 'account', label: t('settings.tabAccount'), icon: Trash2 },
    { id: '2fa', label: t('settings.tab2fa'), icon: Shield },
    { id: 'payments', label: t('settings.tabPayments'), icon: CreditCard },
    ...(stripeSetupVisible(merchant,paymentGateways.enabled('stripe')) ? [{id:'stripe',label:'openTILL PAY',customIcon:'/chips/stripe_payments.svg',icon:CreditCard}] : []),
    { id: 'pricing', label: t('settings.tabPricing'), icon: DollarSign },
    { id: 'devices', label: t('settings.tabDevices'), icon: Printer },
    { id: 'locations', label: t('settings.tabLocations'), icon: Store },
    { id: 'departments', label: t('settings.tabDepartments'), icon: Layers },
    { id: 'display', label: t('settings.tabDisplay'), icon: Monitor },
    { id: 'web3identity', label: t('settings.tabWeb3'), icon: Globe },
    { id: 'security', label: t('settings.tabSecurity'), icon: Shield }
  ].filter(tab => tab.id === 'wallet-payments' ? paymentGateways.enabled('solana_pay') : tab.id === 'payments' ? stripeSetupVisible(merchant,paymentGateways.enabled('stripe')) || ['north','shift4','cardpointe','paypal','moonpay_commerce','non_integrated_terminal'].some(id=>paymentGateways.enabled(id)) || paymentAvailability.ebtAvailable : true);
  const visibleActiveTab = tabs.some(tab => tab.id === activeTab) ? activeTab : 'general';

  return (
    <PermissionGate permission="manage_settings">
      <SettingsShell t={t} merchant={merchant} user={user} tabs={tabs} activeTab={visibleActiveTab} setActiveTab={setActiveTab} onBack={()=>navigate(createPageUrl('SystemMenu'))} notice={<>{(paymentGateways.isError || (visibleActiveTab !== activeTab && ['payments','wallet-payments','stripe'].includes(activeTab))) && <div role="status" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950"><p>{paymentGateways.isLoading ? 'Checking available payment gateways…' : paymentGateways.isError ? 'Payment gateway settings are hidden until availability can be checked.' : activeTab==='stripe'?'openTILL PAY setup is available only for active, non-demo businesses in supported countries, including the US when Super Admin enables it. Your saved configuration is retained.':'That payment setup is disabled. Your saved configuration is retained.'}</p>{paymentGateways.isError && <button type="button" className="mt-2 font-semibold underline" onClick={()=>paymentGateways.refresh()}>Retry gateway availability</button>}</div>}</>}>
                {visibleActiveTab === 'receipts' && merchant && <ReceiptSettings key={merchant.id} merchant={merchant} onSaved={branding=>setMerchant(previous=>({...previous,receipt_branding:branding}))}/>}
                {visibleActiveTab === 'general' && (
                  <GeneralTab merchant={merchant} onSave={handleSave} saving={saving} />
                )}
                {visibleActiveTab === 'stripe' && stripeSetupVisible(merchant,paymentGateways.enabled('stripe')) && <StripeMerchantSetup key={merchant.id} merchantId={merchant.id}/>}
                {visibleActiveTab === 'wallet-payments' && (
                  <WalletPaymentsTab merchant={merchant} onSave={handleSave} />
                )}
                {visibleActiveTab === 'staff' && (
                  <StaffManagementTab merchant={merchant} />
                )}
                {visibleActiveTab === '2fa' && (
                  <TwoFactorTab />
                )}
                {visibleActiveTab === 'payments' && (
                  <PaymentGatewaysTab 
                    stripeSetupAvailable={stripeSetupVisible(merchant,paymentGateways.enabled('stripe'))}
                    gateways={merchant.settings?.payment_gateways || {}} 
                    onUpdateGateways={(gateways) => handleSave({ settings: { payment_gateways: gateways } })}
                  />
                )}
                {visibleActiveTab === 'pricing' && (
                  <PricingTab settings={merchant.settings} onSave={handleUpdateSettings} />
                )}
                {visibleActiveTab === 'devices' && (
                  <DevicesTab 
                    stripeSetupAvailable={stripeSetupVisible(merchant,paymentGateways.enabled('stripe'))}
                    key={merchant.id}
                    scopeKey={merchant.id}
                    hardware={merchant.settings?.hardware || {}} 
                    onUpdateHardware={(hardware) => handleSave({ settings: { hardware } })}
                  />
                )}
                {visibleActiveTab === 'locations' && (
                  <LocationsManager merchant={merchant} />
                )}
                {visibleActiveTab === 'departments' && (
                  <DepartmentsTab merchant={merchant} />
                )}
                {visibleActiveTab === 'display' && (
                  <CustomerDisplayTab 
                    settings={merchant.settings?.customer_display || {}} 
                    onUpdate={(display) => handleSave({ settings: { customer_display: display } })}
                  />
                )}
                {visibleActiveTab === 'web3identity' && (
                  <Web3IdentityTab merchant={merchant} />
                )}
                {visibleActiveTab === 'security' && (
                  <SecurityTab 
                    settings={merchant.settings || {}}
                    onSave={(securitySettings) => handleSave({ settings: securitySettings })}
                  />
                )}
                {visibleActiveTab === 'account' && (
                  <div className="space-y-6">
                    <div>
                      <h2 className="text-xl font-bold text-gray-900 dark:text-white">{t('settings.account')}</h2>
                      <p className="text-sm text-gray-500 mt-1">{t('settings.accountSub')}</p>
                    </div>

                    {!user?.is_impersonating && <EvmWalletLogin purpose="link" />}

                    {/* Delete Merchant Account */}
                    <div className="border border-red-200 dark:border-red-800 rounded-lg p-6 bg-red-50 dark:bg-red-900/10 space-y-4">
                      <div className="flex items-center gap-2 text-red-700 dark:text-red-400">
                        <Trash2 className="w-5 h-5" />
                        <h3 className="font-semibold text-lg">{t('settings.deleteAccount')}</h3>
                      </div>
                      <p className="text-sm text-red-700 dark:text-red-400">
                        {t('settings.deleteWarning')}
                      </p>
                      {!showDeleteConfirm ? (
                        <Button
                          variant="destructive"
                          onClick={() => setShowDeleteConfirm(true)}
                          className="min-h-[44px]"
                        >
                          <Trash2 className="w-4 h-4 mr-2" />
                          {t('settings.deleteMyAccount')}
                        </Button>
                      ) : (
                        <div className="space-y-3">
                          <p className="text-sm font-medium text-red-800 dark:text-red-300">
                            {t('settings.typeDelete')}
                          </p>
                          <Input
                            value={deleteConfirmText}
                            onChange={(e) => setDeleteConfirmText(e.target.value)}
                            placeholder={t('settings.typeDeletePh')}
                            className="border-red-300 focus:border-red-500"
                          />
                          <div className="flex gap-2">
                            <Button
                              variant="destructive"
                              onClick={handleDeleteAccount}
                              disabled={deleteConfirmText !== 'DELETE'}
                              className="min-h-[44px]"
                            >
                              {t('settings.confirmDelete')}
                            </Button>
                            <Button
                              variant="outline"
                              onClick={() => { setShowDeleteConfirm(false); setDeleteConfirmText(''); }}
                              className="min-h-[44px]"
                            >
                              {t('settings.cancel')}
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
      </SettingsShell>
    </PermissionGate>
  );
}
