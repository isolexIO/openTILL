import {ChipGrid} from '@/components/marketplace/ChipMarketCard';
import React, { useState } from 'react';
import { openTILL } from '@/api/openTILLClient';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Search, Sparkles } from 'lucide-react';
import { useLanguage } from '@/lib/i18n/useLanguage';

export default function Marketplace() {
  const { t } = useLanguage();
  const [searchTerm, setSearchTerm] = useState(()=>new URLSearchParams(window.location.search).get('search')||'');
  const [selectedCategory, setSelectedCategory] = useState(new URLSearchParams(window.location.search).get('filter') === 'included' ? 'included' : 'all');

  const { data: chips = [], isLoading, error } = useQuery({
    queryKey: ['marketplace-chips'],
    queryFn: async () => (await openTILL.publicCatalog('chips')).items
  });

  const filteredChips = chips.filter(chip => {
    const matchesSearch = String(chip.name||'').toLowerCase().includes(searchTerm.toLowerCase()) ||
                         chip.short_description?.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesCategory = selectedCategory === 'all' || (selectedCategory === 'included' ? chip.billing_type === 'INCLUDED' : chip.category === selectedCategory);
    
    return matchesSearch && matchesCategory;
  });

  const featuredChips = filteredChips.filter(c => c.featured).slice(0, 6);
  const popularChips = [...filteredChips].sort((a, b) => (b.mints_count || 0) - (a.mints_count || 0));

  const categories = [
    { value: 'all', label: t('marketplace.catAll') },
    { value: 'included', label: 'Included with core' },
    { value: 'analytics', label: t('marketplace.catAnalytics') },
    { value: 'payments', label: t('marketplace.catPayments') },
    { value: 'integrations', label: t('marketplace.catIntegrations') },
    { value: 'marketing', label: t('marketplace.catMarketing') },
    { value: 'operations', label: t('marketplace.catOperations') },
    { value: 'security', label: t('marketplace.catSecurity') }
  ];



  if (isLoading) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50 dark:from-gray-900 dark:to-gray-800 flex items-center justify-center">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-cyan-600"></div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50 dark:from-gray-900 dark:to-gray-800">
      <div className="max-w-7xl mx-auto py-12 px-4 space-y-8">
        {error&&<p role="alert" className="text-red-700">Unable to load Chips. Please refresh to retry.</p>}
        {/* Header */}
        <div className="text-center space-y-4">
          <div className="inline-flex items-center gap-2 px-4 py-2 bg-cyan-100 dark:bg-cyan-900/30 text-cyan-800 dark:text-cyan-300 rounded-full text-sm font-bold">
            <Sparkles className="w-4 h-4" />
            {t('marketplace.badge')}
          </div>
          <h1 className="text-3xl sm:text-5xl font-black tracking-tight text-slate-900 dark:text-white">
            {t('marketplace.title')}
          </h1>
          <p className="text-base sm:text-xl text-slate-600 dark:text-slate-300 max-w-2xl mx-auto">
            {t('marketplace.subtitle')}
          </p>
        </div>

        {/* Search and Filters */}
        <div className="flex flex-col md:flex-row gap-4 items-center justify-between">
          <div className="relative w-full shrink-0 md:w-64">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400" />
            <Input
              placeholder={t('marketplace.searchPh')}
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-10 h-12"
            />
          </div>
          <div className="flex min-w-0 flex-wrap gap-2 pb-2 w-full md:w-auto">
            {categories.map(cat => (
              <Button
                key={cat.value} aria-pressed={selectedCategory === cat.value}
                variant={selectedCategory === cat.value ? 'default' : 'outline'}
                onClick={() => setSelectedCategory(cat.value)}
                className="whitespace-nowrap"
              >
                {cat.label}
              </Button>
            ))}
          </div>
        </div>

        {/* Tabs */}
        <Tabs defaultValue="all" className="space-y-6">
          <TabsList className="grid w-full grid-cols-3">
            <TabsTrigger value="featured">{t('marketplace.tabFeatured')}</TabsTrigger>
            <TabsTrigger value="popular">{t('marketplace.tabPopular')}</TabsTrigger>
            <TabsTrigger value="all">{t('marketplace.tabAll')}</TabsTrigger>
          </TabsList>

          <TabsContent value="featured" className="space-y-4">
            <ChipGrid chips={featuredChips} />
          </TabsContent>

          <TabsContent value="popular" className="space-y-4">
            <ChipGrid chips={popularChips} />
          </TabsContent>

          <TabsContent value="all" className="space-y-4">
            <ChipGrid chips={filteredChips} />
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}

