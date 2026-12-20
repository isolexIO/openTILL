import QuickGuide from '@/components/support/QuickGuide';
import DUCPlatformPayoutPanel from '@/components/payment/DUCPlatformPayoutPanel';
import React, { useState, useEffect } from 'react';
import { openTILL } from '@/api/openTILLClient';
import { createPageUrl } from '@/utils';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { DollarSign, Package, Plus, TrendingUp, Users, AlertCircle, Loader2, BookOpen, Globe, Wallet, Megaphone, Sparkles } from 'lucide-react';
import SubmissionManager from '@/components/builders/SubmissionManager.jsx';
import AnalyticsDashboard from '@/components/builders/AnalyticsDashboard.jsx';
import ProfileSettings from '@/components/builders/ProfileSettings.jsx';
import ChipSubmissionDocs from '@/components/builders/ChipSubmissionDocs.jsx';
import BuilderMarketingTools from '@/components/builders/BuilderMarketingTools.jsx';
import SNSSubdomainRegistration from '@/components/dealer/SNSSubdomainRegistration.jsx';
import ICOLink from '@/components/vault/ICOLink';
import ChipBuilderWizard from '@/components/builders/ChipBuilderWizard.jsx';

export default function BuilderDashboardPage() {
  const [user, setUser] = useState(null);
  const [builder, setBuilder] = useState(null);
  const [submissions, setSubmissions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activeTab, setActiveTab] = useState('submissions');

  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    setLoading(true);
    try {
      const currentUser = await openTILL.auth.me();
      if (!currentUser) {
        window.location.href = createPageUrl('EmailLogin');
        return;
      }
      setUser(currentUser);

      // Load builder profile
      const builders = await openTILL.entities.Builder.filter({ user_email: currentUser.email });
      if (builders && builders.length > 0) {
        setBuilder(builders[0]);

        // Load submissions
        const subs = await openTILL.entities.ChipSubmission.filter(
          { builder_id: builders[0].id },
          '-created_date'
        );
        setSubmissions(subs || []);
      } else {
        window.location.href = createPageUrl('BuilderOnboarding');
      }
    } catch (err) {
      console.error('Load error:', err);
      setError('Failed to load dashboard');
    } finally {
      setLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="text-center">
          <Loader2 className="w-12 h-12 animate-spin mx-auto text-blue-600 mb-4" />
          <p className="text-gray-600">Loading your dashboard...</p>
        </div>
      </div>
    );
  }

  if (!builder) {
    return (
      <div className="min-h-screen bg-slate-50 p-4">
        <Card className="max-w-md mx-auto mt-12">
          <CardContent className="p-8 text-center space-y-4">
            <AlertCircle className="w-8 h-8 text-yellow-600 mx-auto" />
            <p className="text-gray-600">Builder profile not found</p>
            <Button
              onClick={() => (window.location.href = createPageUrl('BuilderOnboarding'))}
              className="w-full"
            >
              Complete Setup
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const stats = [
    {
      label: 'Total Earnings',
      value: `$${builder.total_earnings?.toFixed(2) || '0.00'}`,
      icon: DollarSign,
      color: 'bg-green-50 text-green-600',
    },
    {
      label: 'Chips Published',
      value: builder.total_chips || 0,
      icon: Package,
      color: 'bg-blue-50 text-blue-600',
    },
    {
      label: 'Total Sales',
      value: builder.total_sales || 0,
      icon: TrendingUp,
      color: 'bg-purple-50 text-purple-600',
    },
    {
      label: 'Total Installs',
      value: builder.total_installs || 0,
      icon: Users,
      color: 'bg-orange-50 text-orange-600',
    },
  ];

  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-50 to-white">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {/* Header */}
        <div className="flex flex-col gap-4 sm:flex-row sm:justify-between sm:items-start mb-8">
          <div>
            <h1 className="text-2xl sm:text-4xl font-black text-gray-900">Builder Dashboard <QuickGuide area="builder" topic={activeTab} /></h1>
            <p className="text-gray-600 mt-2">
              Welcome back, <span className="font-bold">{builder.company_name}</span>
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Button onClick={() => setActiveTab('build')} className="bg-indigo-700 hover:bg-indigo-800 text-white px-4 sm:px-6 h-10 sm:h-12 font-bold"><Sparkles className="w-4 h-4 mr-2"/>Build with SI</Button>
            <Button asChild variant="outline" className="px-4 sm:px-6 h-10 sm:h-12 font-bold"><a href={createPageUrl(`BuilderProfile?id=${encodeURIComponent(builder.id)}`)}><Globe className="w-4 h-4 mr-2" />Public profile</a></Button>
            <Button asChild variant="outline" className="px-4 sm:px-6 h-10 sm:h-12 font-bold"><a href="/Advertise"><Megaphone className="w-4 h-4 mr-2"/>Advertise with DUC</a></Button>
            <Button
              onClick={() => (window.location.href = createPageUrl('SMPFWallet'))}
              variant="outline"
              className="px-4 sm:px-6 h-10 sm:h-12 font-bold"
            >
              <Wallet className="w-4 h-4 mr-2" />
              SMPF Wallet
            </Button>
            <Button
              onClick={() => (window.location.href = createPageUrl('SubmitChip'))}
              className="bg-blue-600 hover:bg-blue-700 text-white px-4 sm:px-6 h-10 sm:h-12 font-bold"
            >
              <Plus className="w-4 h-4 mr-2" />
              Submit New Chip
            </Button>
          </div>
        </div>

        {error && (
          <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-lg flex gap-2">
            <AlertCircle className="w-5 h-5 text-red-600 shrink-0" />
            <span className="text-sm text-red-700">{error}</span>
          </div>
        )}

        {/* Stats Grid */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
          {stats.map((stat, idx) => {
            const Icon = stat.icon;
            return (
              <Card key={idx}>
                <CardContent className="p-4 sm:p-6">
                  <div className={`w-10 h-10 sm:w-12 sm:h-12 rounded-lg ${stat.color} flex items-center justify-center mb-4`}>
                    <Icon className="w-5 h-5 sm:w-6 sm:h-6" />
                  </div>
                  <p className="text-sm font-medium text-gray-600">{stat.label}</p>
                  <p className="text-xl sm:text-2xl font-black text-gray-900 mt-1 break-words">{stat.value}</p>
                </CardContent>
              </Card>
            );
          })}
        </div>

        <ICOLink className="mb-8" />

        <DUCPlatformPayoutPanel />

        {/* Tabs */}
        <Card>
          <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
            <TabsList className="w-full flex-wrap h-auto justify-start gap-1 border-b bg-transparent rounded-none px-4 sm:px-6 pt-4 sm:pt-6 pb-0">
              <TabsTrigger value="build" className="rounded-t-lg"><Sparkles className="w-4 h-4 mr-1"/>Build with SI</TabsTrigger>
              <TabsTrigger value="submissions" className="rounded-t-lg">
                My Chips ({submissions.length})
              </TabsTrigger>
              <TabsTrigger value="analytics" className="rounded-t-lg">
                Analytics
              </TabsTrigger>
              <TabsTrigger value="marketing" className="rounded-t-lg">
                <Megaphone className="w-4 h-4 mr-1" /> Marketing
              </TabsTrigger>
              <TabsTrigger value="settings" className="rounded-t-lg">
                Settings
              </TabsTrigger>
              <TabsTrigger value="domain" className="rounded-t-lg">
                <Globe className="w-4 h-4 mr-1" /> Domain
              </TabsTrigger>
              <TabsTrigger value="docs" className="rounded-t-lg">
                <BookOpen className="w-4 h-4 mr-1" /> How to Submit
              </TabsTrigger>
            </TabsList>

            <TabsContent value="build">
              <ChipBuilderWizard builder={builder} onSubmitted={() => openTILL.entities.ChipSubmission.filter({builder_id:builder.id}, '-created_date').then(rows => setSubmissions(rows || [])).catch(() => setError('Your Chip was submitted. Refresh My Chips to see its current review status.'))}/>
            </TabsContent>

            <TabsContent value="submissions">
              <SubmissionManager submissions={submissions} builder={builder} onRefresh={loadData} />
            </TabsContent>

            <TabsContent value="analytics">
              <AnalyticsDashboard submissions={submissions} builder={builder} />
            </TabsContent>

            <TabsContent value="marketing">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Megaphone className="w-5 h-5 text-blue-600" />
                    Chip Marketing Tools
                    <Badge className="bg-purple-100 text-purple-800">AI-Powered</Badge>
                  </CardTitle>
                  <p className="text-sm text-gray-500">Generate accurate, ready-to-post promotional copy for your Chips across email, social, SMS, and marketplace listings.</p>
                </CardHeader>
                <BuilderMarketingTools submissions={submissions} builder={builder} />
              </Card>
            </TabsContent>

            <TabsContent value="settings">
              <ProfileSettings builder={builder} user={user} onUpdated={loadData} />
            </TabsContent>

            <TabsContent value="domain">
              <div className="p-4 sm:p-6">
                <SNSSubdomainRegistration ownerType="builder" ownerId={builder.id} onUpdate={loadData} />
              </div>
            </TabsContent>

            <TabsContent value="docs">
              <ChipSubmissionDocs />
            </TabsContent>
          </Tabs>
        </Card>
      </div>
    </div>
  );
}
