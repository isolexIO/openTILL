import { useState } from 'react';
import { openTILL } from '@/api/openTILLClient';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Plus, Edit, Trash2, ExternalLink, Loader2 } from 'lucide-react';
import { DEVICE_CATEGORIES, TERMINAL_MSPS, amazonAffiliateUrl, devicePriceMode, devicePurchaseUrl, externalDeviceUrl, isAmazonDevice } from '../../../shared/terminal-catalog';

export default function AmazonAffiliateManager() {
  const [editingProduct, setEditingProduct] = useState(null);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const queryClient = useQueryClient();
  const [listingType, setListingType] = useState('amazon');
  const [formError, setFormError] = useState('');
  const msp = TERMINAL_MSPS[editingProduct?.provider];
  const quoteRequired = Boolean(msp || editingProduct?.quote_required);
  const externalPricing = !quoteRequired && listingType !== 'priced';
  const invalidateProducts = () => {
    queryClient.invalidateQueries({ queryKey: ['affiliate-products'] });
    queryClient.invalidateQueries({ queryKey: ['affiliateProducts'] });
  };
  const resetErrors = () => { setFormError(''); createMutation.reset(); updateMutation.reset(); };

  const { data: products = [], isLoading } = useQuery({
    queryKey: ['affiliate-products'],
    queryFn: () => openTILL.entities.AffiliateProduct.list('-sort_order'),
  });

  const createMutation = useMutation({
    mutationFn: (data) => openTILL.entities.AffiliateProduct.create(data),
    onSuccess: () => {
      invalidateProducts();
      setIsDialogOpen(false);
      setEditingProduct(null);
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }) => openTILL.entities.AffiliateProduct.update(id, data),
    onSuccess: () => {
      invalidateProducts();
      setIsDialogOpen(false);
      setEditingProduct(null);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id) => openTILL.entities.AffiliateProduct.delete(id),
    onSuccess: () => {
      invalidateProducts();
    },
  });

  const handleSubmit = (e) => {
    e.preventDefault();
    const formData = new FormData(e.target);
    const link = String(formData.get('amazon_link') || '').trim();
    const asin = String(formData.get('amazon_asin') || '').trim().toUpperCase();
    const image = String(formData.get('image_url') || '').trim();
    const amazon = !quoteRequired && listingType === 'amazon';
    setFormError('');
    if (amazon && !amazonAffiliateUrl(link, asin)) {
      setFormError('Use an Amazon product link with tag=opentill-20 or the original amzn.to link from your SiteStripe. Check that the ASIN matches.');
      return;
    }
    if (!amazon && !quoteRequired && isAmazonDevice({amazon_link:link})) {
      setFormError('Choose Amazon affiliate for an Amazon product so its live seller price and attribution are handled correctly.');
      return;
    }
    if (link && !externalDeviceUrl(link)) { setFormError('Enter a valid product URL.'); return; }
    if (image && !/^\/(?!\/)/.test(image) && !externalDeviceUrl(image)?.startsWith('https:')) { setFormError('Use an HTTPS image URL or a site path beginning with /.'); return; }
    const price = quoteRequired || externalPricing ? null : Number(formData.get('price'));
    if (price !== null && (!Number.isFinite(price) || price < 0)) { setFormError('Enter a USD price of zero or more.'); return; }
    const compatibilitySource = String(formData.get('compatibility_source') || '').trim();
    if (compatibilitySource && !externalDeviceUrl(compatibilitySource)) { setFormError('Enter a valid compatibility source URL.'); return; }
    const data = {
      name: formData.get('name'),
      description: formData.get('description'),
      category: formData.get('category'),
      amazon_link: link,
      image_url: image,
      price,
      ...(!quoteRequired ? {
        provider: amazon ? 'amazon' : editingProduct?.provider && editingProduct.provider !== 'amazon' ? editingProduct.provider : 'retail',
        price_mode: externalPricing ? 'external' : 'usd',
        amazon_asin: amazon ? asin || null : null,
        integration_path: String(formData.get('integration_path') || '').trim(),
        integration_note: String(formData.get('integration_note') || '').trim(),
        compatibility_source: compatibilitySource,
      } : {}),
      is_active: formData.get('is_active') === 'on',
      is_featured: formData.get('is_featured') === 'on',
      sort_order: parseInt(formData.get('sort_order') || '0'),
    };

    if (editingProduct) {
      updateMutation.mutate({ id: editingProduct.id, data });
    } else {
      createMutation.mutate(data);
    }
  };

  const handleEdit = (product) => {
    setEditingProduct(product);
    setListingType(isAmazonDevice(product) ? 'amazon' : product.price_mode === 'external' ? 'external' : 'priced');
    resetErrors();
    setIsDialogOpen(true);
  };

  const handleDelete = (id) => {
    if (confirm('Delete this product?')) {
      deleteMutation.mutate(id);
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center p-12">
        <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-gray-900 dark:text-white">Affiliate Links</h2>
          <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
            Manage general hardware for Device Shop and reader listings for individual processors.
          </p>
        </div>
        <Button onClick={() => {
          setEditingProduct(null);
          setListingType('amazon');
          resetErrors();
          setIsDialogOpen(true);
        }}>
          <Plus className="w-4 h-4 mr-2" />
          Add Product
        </Button>
      </div>

      <div className="grid gap-4">
        {products.map((product) => (
          <Card key={product.id} className="dark:bg-gray-800 dark:border-gray-700">
            <CardContent className="p-4">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                {product.image_url && (
                  <img 
                    src={product.image_url} 
                    alt={product.name}
                    className="w-20 h-20 shrink-0 object-contain rounded bg-white p-1"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                    <div className="min-w-0">
                      <h3 className="break-words font-semibold text-gray-900 dark:text-white">{product.name}</h3>
                      <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">{product.description}</p>
                      <div className="flex flex-wrap items-center gap-2 mt-2">
                        <Badge variant="outline">{product.category}</Badge>
                        <span className="text-lg font-bold text-gray-900 dark:text-white">
                          {devicePriceMode(product)==='quote'?'Price by quote':devicePriceMode(product)==='external'?(isAmazonDevice(product)?'Check price on Amazon':'Check seller price'):devicePriceMode(product)==='usd'?'$'+Number(product.price).toFixed(2):'Price not listed'}
                        </span>
                        {product.is_featured && <Badge className="bg-yellow-100 text-yellow-800">Featured</Badge>}
                        {!product.is_active && <Badge variant="secondary">Inactive</Badge>}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={'Open ' + product.name + ' product page'}
                        disabled={!devicePurchaseUrl(product)}
                        onClick={() => { const url = devicePurchaseUrl(product); if (url) window.open(url, '_blank', 'noopener,noreferrer'); }}
                      >
                        <ExternalLink className="w-4 h-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={'Edit ' + product.name}
                        onClick={() => handleEdit(product)}
                      >
                        <Edit className="w-4 h-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={'Delete ' + product.name}
                        onClick={() => handleDelete(product.id)}
                        className="text-red-600 hover:text-red-700"
                      >
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto dark:bg-gray-800">
          <DialogHeader>
            <DialogTitle className="dark:text-white">
              {editingProduct ? 'Edit Product' : 'Add Product'}
            </DialogTitle>
          </DialogHeader>

          <form key={editingProduct?.id || 'new'} onSubmit={handleSubmit} className="space-y-4">
            {(formError || createMutation.error || updateMutation.error) && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">{formError || createMutation.error?.message || updateMutation.error?.message || 'Unable to save product.'}</p>}
            <div>
              <Label>Product Name</Label>
              <Input
                name="name"
                defaultValue={editingProduct?.name}
                required
              />
            </div>

            <div>
              <Label>Description</Label>
              <Textarea
                name="description"
                defaultValue={editingProduct?.description}
                rows={3}
              />
            </div>

            {!quoteRequired && <div>
              <Label>Listing type</Label>
              <Select value={listingType} onValueChange={setListingType}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="amazon">Amazon affiliate — price on Amazon</SelectItem>
                  <SelectItem value="external">Other seller — price on seller site</SelectItem>
                  <SelectItem value="priced">USD price with live DUC equivalent</SelectItem>
                </SelectContent>
              </Select>
            </div>}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <Label>Category</Label>
                <Select name="category" defaultValue={editingProduct?.category || 'terminals'}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(DEVICE_CATEGORIES).map(([id, label]) => <SelectItem key={id} value={id}>{label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label>{quoteRequired?'Pricing by quote':externalPricing?'Price on seller site':'Price (USD)'}</Label>
                {quoteRequired || externalPricing ? <p className="rounded-md border border-gray-200 px-3 py-2 text-sm text-gray-600 dark:border-gray-600 dark:text-gray-300">{quoteRequired?'Request a current quote':listingType==='amazon'?'Check price on Amazon':'Check seller price'}</p> : <Input
                  name="price"
                  type="number"
                  step="0.01"
                  min="0"
                  defaultValue={editingProduct?.price ?? ''}
                  required
                />}
              </div>
            </div>

            <div>
              <Label>{quoteRequired?'MSP product reference (optional)':'Affiliate Link'}</Label>
              <Input
                name="amazon_link"
                type="url"
                defaultValue={editingProduct?.amazon_link}
                placeholder={listingType==='amazon'?'https://www.amazon.com/dp/ASIN?tag=opentill-20':'https://...'}
                required={!quoteRequired}
              />
            </div>

            {!quoteRequired && listingType === 'amazon' && <div>
              <Label>Amazon ASIN (optional for SiteStripe short links)</Label>
              <Input name="amazon_asin" defaultValue={editingProduct?.amazon_asin || ''} maxLength={10} pattern="[A-Za-z0-9]{10}" placeholder="10-character ASIN" />
              <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">Use your original SiteStripe link or a product URL with tag=opentill-20. Prices and purchases stay on Amazon.</p>
            </div>}
            <div>
              <Label>Image URL or site path</Label>
              <Input
                name="image_url"
                type="text"
                defaultValue={editingProduct?.image_url}
                placeholder="https://... or /devices/..."
              />
            </div>

            {!quoteRequired && <>
              <div><Label>Connection / setup</Label><Input name="integration_path" defaultValue={editingProduct?.integration_path || ''} placeholder="For example: USB keyboard scanner" /></div>
              <div><Label>Compatibility &amp; requirements</Label><Textarea name="integration_note" defaultValue={editingProduct?.integration_note || ''} rows={3} placeholder="Exact model, operating system, driver and setup requirements" /></div>
              <div><Label>Compatibility source URL</Label><Input name="compatibility_source" type="url" defaultValue={editingProduct?.compatibility_source || ''} placeholder="https://manufacturer.example/product" /></div>
            </>}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label>Sort Order</Label>
                <Input
                  name="sort_order"
                  type="number"
                  defaultValue={editingProduct?.sort_order || 0}
                />
              </div>
            </div>

            <div className="flex items-center gap-4">
              <div className="flex items-center space-x-2">
                <Switch
                  name="is_active"
                  defaultChecked={editingProduct?.is_active ?? true}
                />
                <Label>Active</Label>
              </div>

              <div className="flex items-center space-x-2">
                <Switch
                  name="is_featured"
                  defaultChecked={editingProduct?.is_featured}
                />
                <Label>Featured</Label>
              </div>
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setIsDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={createMutation.isPending || updateMutation.isPending}>
                {(createMutation.isPending || updateMutation.isPending) ? (
                  <>
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    Saving...
                  </>
                ) : (
                  'Save Product'
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
