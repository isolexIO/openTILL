import usePaymentGateways from '@/hooks/usePaymentGateways';

import DUCPrice from '@/components/shared/DUCPrice';

import {usePaymentAvailability} from '@/hooks/usePaymentAvailability';

import PaymentAvailabilityNotice from '@/components/payment/PaymentAvailabilityNotice';

import { useState, useEffect } from 'react';

import { useToast } from "@/components/ui/use-toast";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

import { Button } from '@/components/ui/button';

import { Input } from '@/components/ui/input';

import { Label } from '@/components/ui/label';

import { Switch } from '@/components/ui/switch';

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

import { Alert, AlertDescription } from '@/components/ui/alert';

import { Save, AlertTriangle, ShieldCheck, AlertCircle, Terminal, Lock, Cpu } from 'lucide-react';



import { useFeatureAccess } from '@/components/motherboard/useFeatureAccess';

import { openTILL } from '@/api/openTILLClient';

import { createPageUrl } from '@/utils';



export default function PaymentGatewaysTab({ gateways, onUpdateGateways, stripeSetupAvailable=false }) {

  const { toast } = useToast();

  const availability=usePaymentAvailability();

  const activeGateways=usePaymentGateways();

  const manualAvailable=activeGateways.enabled('non_integrated_terminal');

  const { hasAccess } = useFeatureAccess(['non_integrated_terminal']);

  const [unlockChip, setUnlockChip] = useState(null);



  useEffect(() => {

    openTILL.entities.Chip.filter({ is_active: true })

      .then((list) => {

        const chip = (list || []).find(

          (c) => Array.isArray(c.feature_flags) && c.feature_flags.includes('non_integrated_terminal')

        );

        setUnlockChip(chip || null);

      })

      .catch(() => setUnlockChip(null));

  }, []);



  const [localGateways, setLocalGateways] = useState(() => ({

    

    

    non_integrated: { 

      enabled: false, 

      terminal_type: '', 

      require_approval_code: true, 

      require_last_4: true, 

      allow_notes: true, 

      ...gateways?.non_integrated 

    },

    ebt: {

      enabled: false,

      provider: 'manual',

      test_mode: true,

      require_pin: true,

      max_transaction_amount: 0,

      merchant_id: '',

      terminal_id: '',

      store_number: '',

      manual_entry_mode: false,

      ...gateways?.ebt

    }

  }));



  useEffect(() => {

    setLocalGateways({

      

      

      non_integrated: { 

        enabled: false, 

        terminal_type: '', 

        require_approval_code: true, 

        require_last_4: true, 

        allow_notes: true, 

        ...gateways?.non_integrated 

      },

      ebt: {

        enabled: false,

        provider: 'manual',

        test_mode: true,

        require_pin: true,

        max_transaction_amount: 0,

        merchant_id: '',

        terminal_id: '',

        store_number: '',

        manual_entry_mode: false,

        ...gateways?.ebt

      }

    });

  }, [gateways]);



  const handleStripeChange = (field, value) => {

    setLocalGateways(prev => ({

      ...prev,

      stripe: { ...prev.stripe, [field]: value }

    }));

  };



  const handleShift4Change = (field, value) => {

    setLocalGateways(prev => ({

      ...prev,

      shift4: { ...prev.shift4, [field]: value }

    }));

  };



  const handleNonIntegratedChange = (field, value) => {

    setLocalGateways(prev => ({

      ...prev,

      non_integrated: { ...prev.non_integrated, [field]: value }

    }));

  };



  const handleSave = () => {

    if (!activeGateways.ready || activeGateways.isError) return;

    const retained = {...gateways};

    delete retained.stripe; delete retained.shift4;

    if (manualAvailable) retained.non_integrated = localGateways.non_integrated;

    if (availability.ebtAvailable) retained.ebt = localGateways.ebt;

    onUpdateGateways(retained);

    toast({

      title: "Success",

      description: "Payment gateway settings saved.",

    });

  };



  if (activeGateways.isLoading) return <p role="status">Checking available payment gateways…</p>;

  if (activeGateways.isError) return <div className="space-y-3"><p role="alert">Payment gateway availability could not be checked.</p><Button variant="outline" onClick={()=>activeGateways.refresh()}>Retry</Button></div>;

  return (

    <div className="space-y-6">

      <PaymentAvailabilityNotice merchantOnly/>

      {stripeSetupAvailable&&activeGateways.enabled('stripe')&&<Card><CardHeader><CardTitle>openTILL PAY</CardTitle><CardDescription>Stripe-powered card payments for eligible businesses in the US and other supported countries. Activate the openTILL PAY Chip, connect your own account and register supported internet card readers.</CardDescription></CardHeader><CardContent className="flex flex-wrap gap-3"><Button asChild><a href="/Settings?tab=stripe">Connect account &amp; readers</a></Button><Button variant="outline" asChild><a href="/Marketplace?search=openTILL%20PAY">Find openTILL PAY Chip</a></Button></CardContent></Card>}

      {activeGateways.enabled('solana_pay') && <Button variant="outline" onClick={()=>window.location.href='/Settings?tab=wallet-payments'}>Configure Solana Pay</Button>}

      {activeGateways.enabled('paypal') && <Card><CardHeader><CardTitle>PayPal checkout</CardTitle><CardDescription>Activate the PayPal Chip and connect your own PayPal Business account. Card options depend on PayPal eligibility and your merchant account approval.</CardDescription></CardHeader><CardContent className="flex flex-wrap gap-3"><Button onClick={()=>window.location.href='/OpenTILLPayments?tab=paypal'}>Configure PayPal</Button><Button variant="outline" onClick={()=>window.location.href='/Marketplace?search=PayPal'}>Find PayPal Chip</Button></CardContent></Card>}

      {activeGateways.enabled('moonpay_commerce') && <Card><CardHeader><CardTitle>Card payments settled in USDC</CardTitle><CardDescription>MoonPay Commerce merchant checkout requires approval and a verified business settlement wallet. Customers do not need DUC.</CardDescription></CardHeader><CardContent><Button onClick={()=>window.location.href='/OpenTILLPayments?tab=commerce'}>Configure cards → USDC</Button></CardContent></Card>}

      {/* Non-Integrated Terminal Card */}

      {manualAvailable && <Card>

        <CardHeader>

          <div className="flex items-center justify-between">

            <div>

              <CardTitle className="flex items-center gap-2">

                <Terminal className="w-5 h-5 text-purple-600" />

                Non-Integrated Card Terminal{!availability.cardsAvailable&&<span className="text-sm text-amber-800">Coming soon</span>}

              </CardTitle>

              <CardDescription>

                Use a standalone card terminal with manual confirmation (e.g., Verifone, Ingenico, Clover)

              </CardDescription>

            </div>

            {hasAccess ? (

              <Switch

                disabled={!availability.cardsAvailable}

                checked={availability.cardsAvailable&&localGateways.non_integrated?.enabled}

                onCheckedChange={(checked) => handleNonIntegratedChange('enabled', checked)}

              />

            ) : (

              <Lock className="w-5 h-5 text-gray-400" />

            )}

          </div>

        </CardHeader>

        {availability.cardsAvailable && !hasAccess && (

          <CardContent className="space-y-3">

            <Alert>

              <Lock className="h-4 w-4" />

              <AlertDescription>

                This feature is locked. A Super Admin can activate it manually, or unlock it by purchasing the

                <strong> Non-Integrated Terminal</strong> Chip with $DUC.

              </AlertDescription>

            </Alert>

            <Button

              onClick={() => window.location.href = unlockChip

                ? createPageUrl(`ChipDetail?id=${unlockChip.id}`)

                : createPageUrl('Marketplace')}

            >

              <Cpu className="w-4 h-4 mr-2" />

              {unlockChip ? <span>Unlock · <DUCPrice chip={unlockChip}/></span> : 'View Marketplace'}

            </Button>

          </CardContent>

        )}

        {availability.cardsAvailable && localGateways.non_integrated?.enabled && hasAccess && (

          <CardContent className="space-y-4">

            <Alert>

              <AlertCircle className="h-4 w-4" />

              <AlertDescription>

                <strong>How it works:</strong> Cashiers will process payments on your standalone terminal, 

                then manually confirm the transaction in the POS by entering approval codes and card details.

              </AlertDescription>

            </Alert>



            <div className="space-y-2">

              <Label htmlFor="terminal-type">Terminal Type/Model (Optional)</Label>

              <Input

                id="terminal-type"

                value={localGateways.non_integrated?.terminal_type || ''}

                onChange={(e) => handleNonIntegratedChange('terminal_type', e.target.value)}

                placeholder="e.g., Verifone VX520, Ingenico iCT250"

              />

              <p className="text-xs text-gray-500">For reference only - helps staff know which device to use</p>

            </div>



            <div className="space-y-3 p-4 bg-gray-50 dark:bg-gray-800 rounded-lg">

              <h4 className="font-semibold text-sm">Required Information from Cashier:</h4>

              

              <div className="flex items-center justify-between">

                <div>

                  <Label htmlFor="require-approval">Approval/Authorization Code</Label>

                  <p className="text-xs text-gray-500">Transaction approval code from terminal</p>

                </div>

                <Switch

                  id="require-approval"

                  checked={localGateways.non_integrated?.require_approval_code}

                  onCheckedChange={(checked) => handleNonIntegratedChange('require_approval_code', checked)}

                />

              </div>



              <div className="flex items-center justify-between">

                <div>

                  <Label htmlFor="require-last4">Last 4 Digits of Card</Label>

                  <p className="text-xs text-gray-500">For receipt and audit purposes</p>

                </div>

                <Switch

                  id="require-last4"

                  checked={localGateways.non_integrated?.require_last_4}

                  onCheckedChange={(checked) => handleNonIntegratedChange('require_last_4', checked)}

                />

              </div>



              <div className="flex items-center justify-between">

                <div>

                  <Label htmlFor="allow-notes">Allow Transaction Notes</Label>

                  <p className="text-xs text-gray-500">Optional notes field for cashiers</p>

                </div>

                <Switch

                  id="allow-notes"

                  checked={localGateways.non_integrated?.allow_notes}

                  onCheckedChange={(checked) => handleNonIntegratedChange('allow_notes', checked)}

                />

              </div>

            </div>



            <Alert variant="warning">

              <AlertTriangle className="h-4 w-4" />

              <AlertDescription>

                <strong>Important:</strong> Ensure your staff is trained to accurately enter transaction details. 

                Incorrect information may cause reconciliation issues.

              </AlertDescription>

            </Alert>

          </CardContent>

        )}

      </Card>}



      {/* Optional merchant card setup */}

      {activeGateways.enabled('north') && <Card><CardHeader><CardTitle>North credit / debit payments{!availability.cardsAvailable&&' — Coming soon'}</CardTitle><CardDescription>{availability.cardsAvailable?'Merchant card processing requires North approval and an activated checkout.':'Prepare your optional card application before processing becomes available.'}</CardDescription></CardHeader><CardContent><Button onClick={()=>window.location.href=createPageUrl('OpenTILLPayments')+'?tab=onboarding'}>{availability.cardsAvailable?'Manage card payments':'Prepare card application'}</Button></CardContent></Card>}



      {/* EBT/SNAP Configuration */}

      {availability.ebtAvailable && <Card>

        <CardHeader>

          <div className="flex items-center justify-between">

            <div>

              <CardTitle className="flex items-center gap-2">

                <ShieldCheck className="w-5 h-5 text-green-600" />

                EBT/SNAP Payment Processing{!availability.ebtAvailable&&<span className="text-sm text-amber-800">Coming soon</span>}

              </CardTitle>

              <CardDescription>

                Electronic Benefit Transfer & Supplemental Nutrition Assistance Program

              </CardDescription>

            </div>

            <Switch

              disabled={!availability.ebtAvailable}

              checked={availability.ebtAvailable&&localGateways.ebt.enabled}

              onCheckedChange={(checked) =>

                setLocalGateways(prev => ({

                  ...prev,

                  ebt: { ...prev.ebt, enabled: checked }

                }))

              }

            />

          </div>

        </CardHeader>



        {availability.ebtAvailable && localGateways.ebt.enabled && (

          <CardContent className="space-y-4">

            <div>

              <Label htmlFor="ebt-provider">EBT Provider</Label>

              <Select

                value={localGateways.ebt.provider}

                onValueChange={(value) =>

                  setLocalGateways(prev => ({

                    ...prev,

                    ebt: { ...prev.ebt, provider: value }

                  }))

                }

              >

                <SelectTrigger>

                  <SelectValue placeholder="Select a provider" />

                </SelectTrigger>

                <SelectContent>

                  <SelectItem value="manual">Manual Entry</SelectItem>

                  <SelectItem value="fis">FIS</SelectItem>

                  <SelectItem value="first_data">First Data</SelectItem>

                  <SelectItem value="worldpay">Worldpay</SelectItem>

                  <SelectItem value="clover">Clover</SelectItem>

                </SelectContent>

              </Select>

            </div>



            <div>

              <Label htmlFor="ebt-merchant-id">Merchant ID</Label>

              <Input

                id="ebt-merchant-id"

                placeholder="Enter EBT merchant ID"

                value={localGateways.ebt.merchant_id || ''}

                onChange={(e) =>

                  setLocalGateways(prev => ({

                    ...prev,

                    ebt: { ...prev.ebt, merchant_id: e.target.value }

                  }))

                }

              />

            </div>



            <div>

              <Label htmlFor="ebt-terminal-id">Terminal ID</Label>

              <Input

                id="ebt-terminal-id"

                placeholder="Enter terminal ID"

                value={localGateways.ebt.terminal_id || ''}

                onChange={(e) =>

                  setLocalGateways(prev => ({

                    ...prev,

                    ebt: { ...prev.ebt, terminal_id: e.target.value }

                  }))

                }

              />

            </div>



            <div>

              <Label htmlFor="ebt-store-number">Store Number</Label>

              <Input

                id="ebt-store-number"

                placeholder="Store number for reporting"

                value={localGateways.ebt.store_number || ''}

                onChange={(e) =>

                  setLocalGateways(prev => ({

                    ...prev,

                    ebt: { ...prev.ebt, store_number: e.target.value }

                  }))

                }

              />

            </div>



            <div>

              <Label htmlFor="ebt-max-amount">Maximum Transaction Amount</Label>

              <Input

                id="ebt-max-amount"

                type="number"

                step="0.01"

                placeholder="0 = no limit"

                value={localGateways.ebt.max_transaction_amount || 0}

                onChange={(e) =>

                  setLocalGateways(prev => ({

                    ...prev,

                    ebt: { ...prev.ebt, max_transaction_amount: parseFloat(e.target.value) || 0 }

                  }))

                }

              />

              <p className="text-xs text-gray-500 mt-1">

                Set to 0 for no limit, or specify maximum amount

              </p>

            </div>



            <div className="flex items-center justify-between">

              <Label htmlFor="ebt-require-pin">Require PIN Entry</Label>

              <Switch

                id="ebt-require-pin"

                checked={localGateways.ebt.require_pin}

                onCheckedChange={(checked) =>

                  setLocalGateways(prev => ({

                    ...prev,

                    ebt: { ...prev.ebt, require_pin: checked }

                  }))

                }

              />

            </div>



            <div className="flex items-center justify-between">

              <Label htmlFor="ebt-test-mode">Test Mode</Label>

              <Switch

                id="ebt-test-mode"

                checked={localGateways.ebt.test_mode}

                onCheckedChange={(checked) =>

                  setLocalGateways(prev => ({

                    ...prev,

                    ebt: { ...prev.ebt, test_mode: checked }

                  }))

                }

              />

            </div>



            {/* Manual Entry Mode for EBT */}

            <div className="flex items-center justify-between p-3 bg-gray-50 dark:bg-gray-800 rounded-lg">

              <div>

                <p className="font-medium">Manual Entry Mode</p>

                <p className="text-sm text-gray-600 dark:text-gray-400">

                  Enable if using a standalone EBT terminal (non-integrated)

                </p>

              </div>

              <Switch

                checked={localGateways.ebt.manual_entry_mode}

                onCheckedChange={(checked) =>

                  setLocalGateways(prev => ({ ...prev, ebt: { ...prev.ebt, manual_entry_mode: checked } }))

                }

              />

            </div>



            {localGateways.ebt.manual_entry_mode && (

              <Alert>

                <AlertCircle className="w-4 h-4" />

                <AlertDescription>

                  In manual entry mode, cashiers will process payments on your standalone terminal

                  and then confirm the transaction in the POS system.

                </AlertDescription>

              </Alert>

            )}

          </CardContent>

        )}

      </Card>}



      {(manualAvailable || availability.ebtAvailable) && <div className="flex justify-end">

        <Button onClick={handleSave}>

          <Save className="w-4 h-4 mr-2" />

          Save Gateway Settings

        </Button>

      </div>}

    </div>

  );

}
