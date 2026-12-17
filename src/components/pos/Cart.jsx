import {formatMoney,merchantCurrency} from '../../../shared/currency.js';
import DUCPrice from '@/components/shared/DUCPrice';
import {merchantAcceptsDUC} from '@/lib/ducPricing';
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Trash2,
  Users,
  Percent,
  Plus,
  Minus,
  UtensilsCrossed,
  ShieldCheck,
  AlertTriangle,
} from "lucide-react";
import { useLanguage } from "@/lib/i18n/useLanguage";

export default function Cart({
  cart,
  onUpdateQuantity,
  onRemoveItem,
  discountPercent,
  onDiscountChange,
  totals,
  onCheckout,
  onSendToKitchen,
  selectedCustomer,
  isMobile,
  settings,
  currency,
}) {
  const { t } = useLanguage();
  const catalogCurrency=currency===undefined?merchantCurrency({settings}):currency;
  const money=(value,showCode=false)=>formatMoney(value,catalogCurrency,{showCode});
  const handleOptimisticUpdate = (index, newQuantity) => {
    // Optimistic update: immediately update UI state
    if (newQuantity > 0) {
      onUpdateQuantity(index, newQuantity);
    }
  };

  const handleOptimisticRemove = (index) => {
    // Optimistic update: immediately remove from UI
    onRemoveItem(index);
  };

  const hasEbtEligibleItems = parseFloat(totals.ebtEligibleTotal || 0) > 0;
  const hasAgeRestrictedItems = cart.some(item => item?.age_restricted);
  const isKitchenDisplayEnabled = settings?.kitchen_display?.enabled !== false;

  // Only North supplies separate cart totals. The reader quotes openTILL
  // PAY after card verification, so display the base here, even after rerouting.
  const cashTotal = Number(totals.cashTotal ?? totals.cardTotal ?? 0);
  const northPricing = totals.cardProvider === 'north';
  const surchargeLine = northPricing ? Number(totals.surchargeAmount || 0) : 0;
  const cardTotal = northPricing ? Number(totals.cardTotal ?? cashTotal) : cashTotal;
  const showDualPrices = surchargeLine > 0 && cardTotal > cashTotal;

  return (
    <div className="flex flex-col h-full">
      <div className="p-4 border-b">
        <h2 className="text-xl font-bold">{t('pos.currentOrder')}</h2>
        {selectedCustomer && (
          <div className="flex items-center mt-2">
            <Users className="w-4 h-4 mr-2 text-gray-500" />
            <span className="text-sm font-medium">{selectedCustomer.name}</span>
          </div>
        )}
        
        {/* EBT & Age Verification Indicators */}
        {(hasEbtEligibleItems || hasAgeRestrictedItems) && (
          <div className="flex flex-wrap gap-2 mt-2">
            {hasEbtEligibleItems && (
              <Badge variant="outline" className="bg-green-50 text-green-700 border-green-300">
                <ShieldCheck className="w-3 h-3 mr-1" />
                {t('pos.ebtEligible')}: {money(totals.ebtEligibleTotal)}
              </Badge>
            )}
            {hasAgeRestrictedItems && (
              <Badge variant="outline" className="bg-orange-50 text-orange-700 border-orange-300">
                <AlertTriangle className="w-3 h-3 mr-1" />
                {t('pos.ageVerificationRequired')}
              </Badge>
            )}
          </div>
        )}
      </div>

      <ScrollArea className="flex-1">
        <div className="p-4 space-y-4">
          {cart.length === 0 ? (
            <div className="text-center py-10">
              <p className="text-gray-500">{t('pos.cartEmpty')}</p>
            </div>
          ) : (
            cart.map((item, index) => (
              <div key={index} className="flex items-start justify-between">
                <div className="flex-1">
                  <div className="flex items-center gap-2">
                    <p className="font-semibold">{item.name}</p>
                    {item.pricing_type === 'weight' && item.weight != null && (
                      <Badge variant="secondary" className="text-xs bg-amber-100 text-amber-800">
                        {item.weight} {item.weight_unit || 'lb'}
                      </Badge>
                    )}
                    {item.ebt_eligible && (
                      <Badge variant="secondary" className="text-xs bg-green-100 text-green-800">
                        EBT
                      </Badge>
                    )}
                    {item.age_restricted && (
                      <Badge variant="secondary" className="text-xs bg-orange-100 text-orange-800">
                        {item.minimum_age || 21}+
                      </Badge>
                    )}
                  </div>
                  {item.modifiers && item.modifiers.length > 0 && (
                    <div className="text-xs text-gray-500 pl-2">
                      {item.modifiers.map((mod, modIndex) => (
                        <div key={modIndex}>+ {mod.name} ({money(mod.price_adjustment)})</div>
                      ))}
                    </div>
                  )}
                  <p className="text-sm text-gray-500">
                    {money(item.itemTotal)}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {item.pricing_type === 'weight' ? (
                    <span className="text-xs text-gray-400 italic mr-1">{t('pos.weighed')}</span>
                  ) : (
                    <div className="flex items-center border rounded-md">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 min-h-[44px] md:min-h-[32px]"
                        onClick={() => handleOptimisticUpdate(index, item.quantity - 1)}
                      >
                        <Minus className="w-3 h-3" />
                      </Button>
                      <Input
                        type="number"
                        value={item.quantity}
                        onChange={(e) => handleOptimisticUpdate(index, parseInt(e.target.value) || 1)}
                        className="w-12 h-8 text-center border-none focus-visible:ring-0"
                      />
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 min-h-[44px] md:min-h-[32px]"
                        onClick={() => handleOptimisticUpdate(index, item.quantity + 1)}
                      >
                        <Plus className="w-3 h-3" />
                      </Button>
                    </div>
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 min-h-[44px] md:min-h-[32px] text-red-500"
                    onClick={() => handleOptimisticRemove(index)}
                  >
                    <Trash2 className="w-4 h-4" />
                  </Button>
                </div>
              </div>
            ))
          )}
        </div>
      </ScrollArea>

      {cart.length > 0 && (
        <div className="p-4 border-t bg-gray-50 dark:bg-gray-800/50">
          <div className="space-y-2">
            <div className="flex justify-between text-sm">
              <span>{t('pos.subtotal')}</span>
              <span>{money(totals.subtotal)}</span>
            </div>
            <div className="flex items-center justify-between text-sm">
              <span>{t('pos.discount')}</span>
              <div className="flex items-center gap-2 w-24">
                <Input
                  type="number"
                  value={discountPercent}
                  onChange={(e) => onDiscountChange(Number(e.target.value))}
                  className="w-full h-8 text-right"
                  placeholder="0"
                />
                <Percent className="w-4 h-4 text-gray-500" />
              </div>
            </div>
             {Number(totals.discountAmount) > 0 && (
                <div className="flex justify-between text-sm text-red-500">
                    <span>{t('pos.discountApplied')}</span>
                    <span>{money(-Number(totals.discountAmount))}</span>
                </div>
             )}
            <div className="flex justify-between text-sm">
              <span>{t('pos.tax')}</span>
              <span>{money(totals.taxAmount)}</span>
            </div>
            {showDualPrices && (
              <div className="flex justify-between text-sm">
                <span>{totals.surchargeLabel || 'Card Price Adjustment'}</span>
                <span>{money(surchargeLine)}</span>
              </div>
            )}
          </div>
          
          <div className="mt-4 pt-4 border-t">
            {showDualPrices ? (
                 <div className="space-y-2">
                    <div className="flex justify-between text-lg font-bold text-green-600">
                        <span>{t('pos.cashPrice')}</span>
                        <span>{money(cashTotal,true)}</span>
                    </div>
                     <div className="flex justify-between text-xl font-bold">
                        <span>{t('pos.cardPrice')}</span>
                        <span>{money(cardTotal,true)}</span>
                    </div>
                </div>
            ) : (
                 <div className="flex justify-between text-2xl font-bold">
                 <span>{t('pos.total')}</span>
                    <span>{money(cashTotal,true)}</span>
                </div>
            )}
          </div>

          {catalogCurrency==='USD'&&merchantAcceptsDUC(settings)&&<div className="mt-3 rounded-lg border border-cyan-200 bg-cyan-50 p-3 text-cyan-950"><p className="text-sm font-semibold">Solana Pay estimate</p><DUCPrice usd={cashTotal}/><p className="mt-1 text-xs">Final DUC quote and token/network fees are confirmed at checkout.</p></div>}
          <div className="mt-4 grid grid-cols-1 gap-2">
            {onSendToKitchen && isKitchenDisplayEnabled && (
              <Button
                variant="outline"
                size="lg"
                onClick={onSendToKitchen}
                className="w-full min-h-[44px]"
              >
                <UtensilsCrossed className="w-4 h-4 mr-2" />
                {t('pos.sendToKitchen')}
              </Button>
            )}
            <Button
              size="lg"
              onClick={onCheckout}
              className="w-full min-h-[44px] bg-blue-600 hover:bg-blue-700"
              disabled={cart.length === 0}
            >
              {t('pos.pay')}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
