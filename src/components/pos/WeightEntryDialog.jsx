import { useState, useEffect } from 'react';
import {formatMoney} from '../../../shared/currency.js';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Scale } from 'lucide-react';
import ScaleReadPanel from './ScaleReadPanel';
import useSerialScale from '@/hooks/useSerialScale';
import { SCALE_DEFAULTS, SCALE_MAX_AGE_MS, validateSaleWeight, weightedProduct, weightForProduct } from '@/lib/serialScale';

export default function WeightEntryDialog({ product, open, onClose, onConfirm, scaleSettings, scopeKey, currency='USD' }) {
  const [weight, setWeight] = useState('');
  const [selectedReading, setSelectedReading] = useState(null);
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now());
  const config = { ...SCALE_DEFAULTS, ...scaleSettings };
  const scale = useSerialScale(config, `${scopeKey || ''}:${open ? product?.id || '' : ''}`);

  useEffect(() => {
    setWeight(''); setSelectedReading(null); setError(''); scale.clearReading();
  }, [open, product?.id, scopeKey]);
  useEffect(() => {
    if (!selectedReading) return;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [selectedReading]);
  useEffect(() => {
    if (!open && scale.busy) void scale.disconnect();
  }, [open]);

  if (!product) return null;

  const unit = product.weight_unit || 'lb';
  let numericWeight = 0, total = '0.00';
  try { numericWeight = validateSaleWeight(weight); total = weightedProduct(product, numericWeight)._calculated_price.toFixed(2); }
  catch { numericWeight = 0; }
  const expired = selectedReading && (!scale.connected || now < selectedReading.observedAt || now - selectedReading.observedAt > SCALE_MAX_AGE_MS);

  const useWeight = reading => {
    try { setWeight(String(weightForProduct(reading, unit))); setSelectedReading(reading); setNow(Date.now()); setError(''); }
    catch (failure) { setError(failure.message); }
  };

  const handleConfirm = () => {
    try {
      const value = selectedReading ? weightForProduct(selectedReading, unit) : validateSaleWeight(weight);
      if (selectedReading && !scale.connected) throw new Error('Scale disconnected. Read a new weight or enter it manually.');
      weightedProduct(product, value);
      onConfirm(value);
      onClose();
    } catch (failure) { setError(failure.message); }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Scale className="w-5 h-5 text-green-600" />
            {product.name}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="text-sm text-gray-500">
            Price: <span className="font-semibold text-gray-900">
              {formatMoney(product.price || 0,currency)} / {unit}
            </span>
          </div>
          {config.enabled === true && <ScaleReadPanel scale={scale} targetUnit={unit} onUse={useWeight} onReadStart={() => {setSelectedReading(null); setWeight(''); setError('');}}/>}
          <div className="space-y-2">
            <Label htmlFor="weight">{selectedReading ? 'Selected scale weight' : 'Enter weight manually'} ({unit})</Label>
            <Input
              id="weight"
              type="number"
              step="any"
              min="0"
              autoFocus
              value={weight}
              onChange={(e) => { setWeight(e.target.value); setSelectedReading(null); setError(''); }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && numericWeight > 0 && !expired && !scale.busy) handleConfirm();
              }}
              placeholder="0.00"
              className="text-2xl font-bold text-center h-14"
            />
          </div>
          {expired && <p role="alert" className="text-sm text-red-700">Scale reading expired or disconnected. Read and select it again, or enter weight manually.</p>}
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          <div className="flex items-center justify-between p-4 bg-green-50 rounded-lg border border-green-200">
            <span className="text-sm font-medium text-green-800">Total</span>
            <span className="text-2xl font-bold text-green-700">{formatMoney(total,currency,{showCode:true})}</span>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={handleConfirm} disabled={numericWeight <= 0 || Boolean(expired) || scale.busy} className="bg-green-600 hover:bg-green-700">
            Add to Cart
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
