import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { AlertCircle, Info, Zap } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';

export default function PricingTab({ settings, onSave, stripeSetupAvailable = false, northAvailable = false }) {
  return (
    <div className="space-y-6">
      {stripeSetupAvailable && (
        <Card className="border-violet-200 dark:border-violet-800">
          <CardHeader>
            <CardTitle>openTILL PAY</CardTitle>
            <CardDescription>
              The merchant owner can review eligibility and set a separate credit card surcharge limit for in-person payments. Other pricing settings have no effect on this limit.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <a href="/Settings?tab=stripe" className="font-semibold text-violet-700 underline underline-offset-4 dark:text-violet-300">Manage openTILL PAY surcharges</a>
          </CardContent>
        </Card>
      )}
      {!northAvailable && !stripeSetupAvailable && <p role="status">No card pricing settings are available for this merchant.</p>}
      {northAvailable && <NorthPricing settings={settings} onSave={onSave} />}
    </div>
  );
}

function NorthPricing({ settings, onSave }) {
  const [pricingSettings, setPricingSettings] = useState({
    enable_dual_pricing: settings?.pricing_and_surcharge?.enable_dual_pricing || false,
    cc_surcharge_percent: settings?.pricing_and_surcharge?.cc_surcharge_percent ?? 0,
    flat_fee_amount: settings?.pricing_and_surcharge?.flat_fee_amount || 0,
    apply_flat_fee_to_all: settings?.pricing_and_surcharge?.apply_flat_fee_to_all || false,
    show_dual_prices: settings?.pricing_and_surcharge?.show_dual_prices ?? true,
    region: settings?.pricing_and_surcharge?.region || 'US',
    pricing_mode: settings?.pricing_and_surcharge?.pricing_mode || 'surcharge',
    sync_with_payments: settings?.pricing_and_surcharge?.sync_with_payments ?? true,
  });

  const [isSaving, setIsSaving] = useState(false);

  function savedRate(key, prefix, suffix) {
    const value = settings?.payment_gateways?.north?.[key];
    return value != null && value !== '' && Number.isFinite(Number(value)) ? prefix + Number(value).toFixed(2) + suffix : 'Not set';
  }
  const maxPercent = pricingSettings.region === 'US' ? 3 : pricingSettings.region === 'CA' ? 2.4 : 10;
  const rate = Number(pricingSettings.cc_surcharge_percent);
  const rateValid = pricingSettings.cc_surcharge_percent !== '' && Number.isFinite(rate) && rate >= 0 && rate <= maxPercent;
  const invalidCustomRate = pricingSettings.enable_dual_pricing && !pricingSettings.sync_with_payments && !rateValid;

  const handleSave = async () => {
    if (invalidCustomRate) return;
    setIsSaving(true);
    try {
      await onSave({
        ...settings,
        pricing_and_surcharge: {
          ...settings?.pricing_and_surcharge,
          ...pricingSettings,
          cc_surcharge_percent: rateValid ? rate : 0
        }
      });
    } catch (error) {
      alert('Could not save pricing settings. ' + error.message);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>North dual pricing</CardTitle>
          <CardDescription>
            These settings affect North pricing and customer displays. Confirm your fee schedule and local requirements before enabling them.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex items-center gap-3">
            <Switch
              checked={pricingSettings.enable_dual_pricing}
              aria-label="Enable North dual pricing"
              onCheckedChange={enabled => setPricingSettings({ ...pricingSettings, enable_dual_pricing: enabled })}
            />
            <Label className="text-lg">
              {pricingSettings.enable_dual_pricing ? 'Enabled' : 'Disabled'}
            </Label>
          </div>
        </CardContent>
      </Card>

      {pricingSettings.enable_dual_pricing && (
        <>
          {/* Region Selection */}
          <Card>
            <CardHeader>
              <CardTitle>Operating region</CardTitle>
              <CardDescription>Selecting a region does not verify that you may apply a surcharge.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <Label>Operating Region</Label>
                <Select
                  value={pricingSettings.region}
                  onValueChange={(value) => setPricingSettings({ ...pricingSettings, region: value })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="US">United States</SelectItem>
                    <SelectItem value="CA">Canada</SelectItem>
                    <SelectItem value="Other">Other Region</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <Alert>
                <Info className="w-4 h-4" />
                <AlertDescription>Your actual acceptance cost, card network, provider and local rules may each impose a lower limit or prohibit surcharges.</AlertDescription>
              </Alert>
            </CardContent>
          </Card>

          {/* Pricing Mode */}
          <Card>
            <CardHeader>
              <CardTitle>Pricing Mode</CardTitle>
              <CardDescription>Choose the pricing program your processor has approved.</CardDescription>
            </CardHeader>
            <CardContent>
              <Select
                value={pricingSettings.pricing_mode}
                onValueChange={(value) => setPricingSettings({ ...pricingSettings, pricing_mode: value })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="surcharge">Credit Card Surcharge (default)</SelectItem>
                  <SelectItem value="cash_discount">Cash Discount</SelectItem>
                </SelectContent>
              </Select>
            </CardContent>
          </Card>

          {/* Surcharge Rate — auto-sync or custom */}
          <Card className="border-2 border-blue-300 bg-blue-50/50 dark:border-blue-900 dark:bg-blue-950/30">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Zap className="w-5 h-5 text-blue-600" />
                Surcharge Rate
              </CardTitle>
              <CardDescription>
                Review the saved North rates or enter a custom display rate. These preferences do not verify the cost of a sale.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between p-3 bg-white dark:bg-gray-800 rounded-lg border">
                <div>
                  <Label className="font-medium">Use the North fee schedule</Label>
                  <p className="text-xs text-gray-500 mt-0.5">
                    These are saved settings. Check them against your North agreement.
                  </p>
                </div>
                <Switch
                  aria-label="Use the North fee schedule"
                  checked={pricingSettings.sync_with_payments}
                  onCheckedChange={(checked) => setPricingSettings({ ...pricingSettings, sync_with_payments: checked })}
                />
              </div>

              {pricingSettings.sync_with_payments ? (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="bg-white dark:bg-gray-800 rounded-lg p-4 border">
                    <p className="text-xs text-gray-500 mb-1">Processing Rate</p>
                    <p className="text-2xl font-bold text-blue-700 dark:text-blue-300">
                      {savedRate('processing_rate_percent', '', '%')}
                    </p>
                  </div>
                  <div className="bg-white dark:bg-gray-800 rounded-lg p-4 border">
                    <p className="text-xs text-gray-500 mb-1">Platform Fee</p>
                    <p className="text-2xl font-bold text-blue-700 dark:text-blue-300">
                      {savedRate('platform_fee_percent', '', '%')}
                    </p>
                  </div>
                  <div className="bg-white dark:bg-gray-800 rounded-lg p-4 border">
                    <p className="text-xs text-gray-500 mb-1">Flat Fee / Transaction</p>
                    <p className="text-2xl font-bold text-blue-700 dark:text-blue-300">
                      {savedRate('processing_flat_fee', '$', '')}
                    </p>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <Label>Custom display rate (%)</Label>
                  <div className="flex items-center gap-3">
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max={maxPercent}
                      aria-label="Custom display rate (%)"
                      aria-invalid={invalidCustomRate}
                      value={pricingSettings.cc_surcharge_percent}
                      onChange={(e) => setPricingSettings({ ...pricingSettings, cc_surcharge_percent: e.target.value })}
                      className="flex h-10 w-28 rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-slate-900"
                    />
                    <span className="text-sm">Enter 0 to {maxPercent}%.</span>
                  </div>
                  <p className="text-sm">
                    Never set this rate above your verified cost of accepting the card. Your business covers any difference.
                  </p>
                </div>
              )}

              <Alert>
                <AlertCircle className="w-4 h-4" />
                <AlertDescription>
                  Apply a credit card surcharge only to verified eligible credit cards. Debit and prepaid cards do not qualify, even when the customer selects credit.
                </AlertDescription>
              </Alert>

              <div className="flex items-center gap-3">
                <Switch
                  aria-label="Show both prices on customer display"
                  checked={pricingSettings.show_dual_prices}
                  onCheckedChange={(checked) => setPricingSettings({ ...pricingSettings, show_dual_prices: checked })}
                />
                <Label>Show both prices on customer display</Label>
              </div>
            </CardContent>
          </Card>

          <Alert>
            <AlertCircle className="w-4 h-4" />
            <AlertDescription>
              Post the required notices, disclose the fee and total before payment, and itemize the fee on the receipt.
            </AlertDescription>
          </Alert>
        </>
      )}

      <div className="flex justify-end">
        <Button onClick={handleSave} disabled={isSaving || invalidCustomRate} size="lg">
          {isSaving ? 'Saving…' : 'Save North pricing'}
        </Button>
      </div>
    </>
  );
}
