import DUCPrice from '@/components/shared/DUCPrice';
import { useState, useEffect } from 'react';
import { openTILL } from '@/api/openTILLClient';
import { createPageUrl } from '@/utils';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Loader2, AlertCircle, CheckCircle } from 'lucide-react';

export default function SubmitChipPage() {
  const [user, setUser] = useState(null);
  const [builder, setBuilder] = useState(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const [packageFile,setPackageFile]=useState(null);
  const [uploadedPackage,setUploadedPackage]=useState(null);
  const [submissionStage,setSubmissionStage]=useState('');
  const [submissionKey] = useState(() => crypto.randomUUID());

  const [formData, setFormData] = useState({
    name: '',
    short_description: '',
    description: '',
    category: 'other',
    repository_url: '',
    documentation_url: '',
    demo_url: '',
    setup_instructions: '',
    app_version: '1.0.0',
    logo_url: '',
    pricing_model: 'free',
    price: 0,
    billing_period: 'monthly',
    keywords: '',
  });

  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    try {
      const currentUser = await openTILL.auth.me();
      if (!currentUser) {
        window.location.href = createPageUrl('EmailLogin');
        return;
      }
      setUser(currentUser);

      const builders = await openTILL.entities.Builder.filter({ user_email: currentUser.email });
      if (!builders || builders.length === 0) {
        window.location.href = createPageUrl('BuilderOnboarding');
        return;
      }
      setBuilder(builders[0]);
    } catch {
      setError('Failed to load builder data. Reload the page to try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    setError('');

    try {
      if (!formData.name.trim() || !formData.short_description.trim() || !formData.description.trim() || !formData.repository_url || !formData.documentation_url || !formData.setup_instructions.trim()) {
        throw new Error('Please fill in all required fields');
      }

      let hosted=uploadedPackage;
      if(packageFile){
        if(packageFile.size>10*1024*1024||!/\.(html|zip)$/i.test(packageFile.name))throw new Error('Choose a built .html or .zip package of 10 MB or less.');
        setSubmissionStage('Uploading your Chip to openTILL…');
        if(!hosted){const upload=await openTILL.uploadChipPackage(builder.id,packageFile);if(!upload.success||!upload.package_id)throw Error('The Chip package could not be uploaded.');hosted=upload;setUploadedPackage(upload);}
      }
      setSubmissionStage('Submitting your Chip for review…');
      const res = await openTILL.functions.invoke('submitChip', {
        builder_id: builder.id,
        submission_key: submissionKey,
        builder_email: user.email,
        name: formData.name,
        short_description: formData.short_description,
        description: formData.description,
        category: formData.category,
        repository_url: formData.repository_url,
        documentation_url: formData.documentation_url,
        demo_url: formData.demo_url,
        ...(hosted?{package_id:hosted.package_id}:{}),
        setup_instructions: formData.setup_instructions,
        app_version: formData.app_version,
        logo_url: formData.logo_url,
        pricing_model: formData.pricing_model,
        price: formData.pricing_model !== 'free' ? parseFloat(formData.price) : 0,
        billing_period: formData.pricing_model === 'one-time' ? 'one-time' : formData.billing_period,
        keywords: formData.keywords.split(',').map((k) => k.trim()).filter(Boolean),
      });

      if (!res.data?.success) {
        throw new Error(res.data?.error || 'Submission failed');
      }

      setSuccess(true);
    } catch (err) {
      setError(err.message || 'An error occurred');
    } finally {
      setSubmitting(false);setSubmissionStage('');
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
      </div>
    );
  }

  if (success) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <Card className="w-full max-w-md">
          <CardContent className="p-8 text-center space-y-6">
            <div className="flex justify-center">
              <div className="w-16 h-16 rounded-full bg-green-50 flex items-center justify-center">
                <CheckCircle className="w-8 h-8 text-green-600" />
              </div>
            </div>
            <div className="space-y-2">
              <h2 className="text-2xl font-black">Submission Received!</h2>
              <p className="text-gray-600">
                Your Chip is in the review queue. openTILL handles hosting. Once deployed, tested and published, merchants can mint, activate and open it. Check your dashboard for its status and review notes.
              </p>
            </div>
            <Button
              onClick={() => (window.location.href = createPageUrl('BuilderDashboard'))}
              className="w-full bg-blue-600 hover:bg-blue-700"
            >
              Back to Dashboard
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-50 to-white py-8">
      <div className="max-w-3xl mx-auto px-4">
        <div className="mb-8">
          <Button
            variant="ghost"
            onClick={() => window.history.back()}
            className="mb-4"
          >
            ← Back
          </Button>
          <h1 className="text-4xl font-black text-gray-900">Submit a New Chip</h1>
          <p className="text-gray-600 mt-2">
            Share your innovation with thousands of merchants
          </p>
        </div>

        <div className="mb-6 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
          <p>Prepare your repository, app package and setup instructions using the <a className="underline font-semibold" href={createPageUrl('BuilderDocs')}>builder guide</a>. Submissions go to the platform team for review before marketplace publication.</p>
        </div>
        <Card>
          <CardContent className="p-8">
            {submissionStage&&<p role="status" className="mb-4 rounded-lg bg-cyan-50 p-3 text-sm text-cyan-900">{submissionStage}</p>}
            {error && (
              <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-lg flex gap-2">
                <AlertCircle className="w-5 h-5 text-red-600 shrink-0" />
                <span className="text-sm text-red-700">{error}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-6">
              {/* Basic Info */}
              <div className="space-y-4">
                <h3 className="font-bold text-gray-900">Chip Information</h3>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Chip Name *
                  </label>
                  <Input
                    required
                    maxLength={120}
                    value={formData.name}
                    onChange={(e) => setFormData((prev) => ({ ...prev, name: e.target.value }))}
                    placeholder="e.g., Advanced Inventory Manager"
                    disabled={submitting}
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Short Description (one-liner) *
                  </label>
                  <Input
                    required
                    value={formData.short_description}
                    onChange={(e) =>
                      setFormData((prev) => ({ ...prev, short_description: e.target.value }))
                    }
                    placeholder="Brief tagline for your chip"
                    disabled={submitting}
                    maxLength="100"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Full Description *
                  </label>
                  <textarea
                    required
                    maxLength={20000}
                    value={formData.description}
                    onChange={(e) =>
                      setFormData((prev) => ({ ...prev, description: e.target.value }))
                    }
                    placeholder="Detailed description of your chip, features, and benefits"
                    disabled={submitting}
                    rows="6"
                    className="w-full border border-gray-300 rounded-lg p-3 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Category</label>
                  <select
                    value={formData.category}
                    onChange={(e) =>
                      setFormData((prev) => ({ ...prev, category: e.target.value }))
                    }
                    disabled={submitting}
                    className="w-full border border-gray-300 rounded-lg p-2 text-sm"
                  >
                    <option value="payment">Payment</option>
                    <option value="inventory">Inventory</option>
                    <option value="reporting">Reporting</option>
                    <option value="integration">Integration</option>
                    <option value="productivity">Productivity</option>
                    <option value="security">Security</option>
                    <option value="customization">Customization</option>
                    <option value="other">Other</option>
                  </select>
                </div>
              </div>

              {/* Links */}
              <div className="space-y-4">
                <h3 className="font-bold text-gray-900">App package & documentation</h3>

                <div className="rounded-xl border border-cyan-200 bg-cyan-50 p-4 text-sm leading-6 text-cyan-950">
                  openTILL hosts your Chip on our server. A supported public GitHub repository prepares automatically, or you can upload a built app package. Merchants can mint and open it after testing and publication. <a href="/chip-sdk/example.html" download className="font-semibold underline">Download the starter app</a> and <a href="/BuilderDocs" className="font-semibold underline">read the builder guide</a>.
                </div>
                <div>
                  <label htmlFor="chip-package" className="mb-1 block text-sm font-medium text-gray-700">Built app package (optional)</label>
                  <Input id="chip-package" type="file" accept=".html,.zip" onChange={e=>{setPackageFile(e.target.files?.[0]||null);setUploadedPackage(null);}} disabled={submitting} />
                  <p className="mt-2 text-xs text-gray-600">A self-contained HTML app or a built static ZIP with index.html at its root. Maximum upload: 10 MB. Include your JavaScript, styles and images; no separate hosting account is needed.</p>
                  <p className="mt-2 text-xs text-gray-600">Without an upload, openTILL checks your public GitHub repository for opentill-chip.json and imports its listed static app files automatically. Follow preparation in My Chips. Repositories needing a build or server service need platform review. A working deployment must be tested before publication. Never include provider credentials in app files.</p>
                  {uploadedPackage&&<p className="mt-2 text-sm text-emerald-800">Package uploaded. Retrying submission will use the same version.</p>}
                </div>
                <div>
                  <label htmlFor="chip-app-version" className="mb-1 block text-sm font-medium text-gray-700">Application version *</label>
                  <Input id="chip-app-version" required maxLength={80} value={formData.app_version} onChange={e=>setFormData(prev=>({...prev,app_version:e.target.value}))} placeholder="1.0.0" disabled={submitting} />
                </div>
                <div>
                  <label htmlFor="chip-setup" className="mb-1 block text-sm font-medium text-gray-700">Merchant setup instructions *</label>
                  <textarea id="chip-setup" required maxLength={10000} rows={5} value={formData.setup_instructions} onChange={e=>setFormData(prev=>({...prev,setup_instructions:e.target.value}))} placeholder="Explain what the merchant should do after opening the app, including any account or service requirements." disabled={submitting} className="w-full rounded-lg border border-gray-300 p-3 text-sm" />
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    GitHub/Repository URL *
                  </label>
                  <Input
                    type="url"
                    required
                    value={formData.repository_url}
                    onChange={(e) =>
                      setFormData((prev) => ({ ...prev, repository_url: e.target.value }))
                    }
                    placeholder="https://github.com/username/chip"
                    disabled={submitting}
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Documentation URL *
                  </label>
                  <Input
                    type="url"
                    required
                    value={formData.documentation_url}
                    onChange={(e) =>
                      setFormData((prev) => ({ ...prev, documentation_url: e.target.value }))
                    }
                    placeholder="https://docs.example.com"
                    disabled={submitting}
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Live Demo URL
                  </label>
                  <Input
                    type="url"
                    value={formData.demo_url}
                    onChange={(e) => setFormData((prev) => ({ ...prev, demo_url: e.target.value }))}
                    placeholder="https://demo.example.com"
                    disabled={submitting}
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Logo URL
                  </label>
                  <Input
                    type="url"
                    value={formData.logo_url}
                    onChange={(e) =>
                      setFormData((prev) => ({ ...prev, logo_url: e.target.value }))
                    }
                    placeholder="https://example.com/logo.png"
                    disabled={submitting}
                  />
                </div>
              </div>

              {/* Pricing */}
              <div className="space-y-4">
                <h3 className="font-bold text-gray-900">Pricing</h3>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Pricing Model
                  </label>
                  <select
                    value={formData.pricing_model}
                    onChange={(e) =>
                      setFormData((prev) => ({ ...prev, pricing_model: e.target.value }))
                    }
                    disabled={submitting}
                    className="w-full border border-gray-300 rounded-lg p-2 text-sm"
                  >
                    <option value="free">Free</option>
                    <option value="one-time">One-time Purchase</option>
                    <option value="subscription">Subscription</option>
                    <option value="freemium">Freemium</option>
                  </select>
                </div>

                {formData.pricing_model !== 'free' && (
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">
                        Price (USD)
                      </label>
                      <Input
                        type="number"
                        value={formData.price}
                        onChange={(e) =>
                          setFormData((prev) => ({ ...prev, price: e.target.value }))
                        }
                        placeholder="9.99"
                        disabled={submitting}
                        step="0.00000001"
                        min="0.00000001"
                        max="1000000"
                        required
                      />
                      <p className="mt-2 text-xs"><DUCPrice usd={formData.price}/></p>
                      <p className="mt-1 text-xs text-gray-600">USD base price; DUC checkout uses the latest available CoinGecko rate.</p>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">
                        Billing Period
                      </label>
                      <select
                        value={formData.billing_period}
                        onChange={(e) =>
                          setFormData((prev) => ({ ...prev, billing_period: e.target.value }))
                        }
                        disabled={submitting}
                        className="w-full border border-gray-300 rounded-lg p-2 text-sm"
                      >
                        <option value="monthly">Monthly</option>
                        <option value="yearly">Yearly</option>
                        {formData.pricing_model !== 'subscription' && <option value="one-time">One-time</option>}
                      </select>
                    </div>
                  </div>
                )}
              </div>

              {/* Tags */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Keywords (comma-separated)
                </label>
                <Input
                  value={formData.keywords}
                  onChange={(e) => setFormData((prev) => ({ ...prev, keywords: e.target.value }))}
                  placeholder="inventory, payment, integration"
                  disabled={submitting}
                />
              </div>

              {/* Submit */}
              <div className="flex gap-3 pt-4">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => window.history.back()}
                  className="flex-1"
                  disabled={submitting}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  className="flex-1 bg-blue-600 hover:bg-blue-700 text-white font-bold"
                  disabled={submitting || !builder}
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                      Submitting...
                    </>
                  ) : (
                    'Submit Chip'
                  )}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
