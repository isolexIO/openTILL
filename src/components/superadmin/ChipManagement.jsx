import {CHIP_FEATURES} from '../../../shared/chip-policy.js';
import DUCPrice from '@/components/shared/DUCPrice';
import ChipDeploymentStatus from '@/components/builders/ChipDeploymentStatus';
import { useState, useEffect } from 'react';
import {reviewedRuntimeFields,readChipReviewDraft,saveChipReviewDraft,clearChipReviewDraft} from '@/lib/chipReviewDraft.mjs';
import { openTILL } from '@/api/openTILLClient';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Plus, Edit, Trash2, Eye, Sparkles, Upload, Loader2, XCircle, Clock, AlertTriangle, ExternalLink } from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

const FEATURE_FLAGS = [...CHIP_FEATURES];

export default function ChipManagement() {
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingChip, setEditingChip] = useState(null);
  const [reviewDialogOpen, setReviewDialogOpen] = useState(false);
  const [reviewingSubmission, setReviewingSubmission] = useState(null);
  const [reviewNotes, setReviewNotes] = useState('');
  const [reviewRuntime,setReviewRuntime]=useState({package_id:'',launch_url:'',app_version:'1.0.0',setup_instructions:''});
  const [reviewAppTested,setReviewAppTested]=useState(false);
  const [uploadingPackage,setUploadingPackage]=useState(false);
  const [previewError,setPreviewError]=useState('');
  const queryClient = useQueryClient();
  let runtimeError='';try{reviewedRuntimeFields(reviewRuntime);}catch(error){runtimeError=error.message;}

  const { data: chips = [], isLoading } = useQuery({
    queryKey: ['admin-chips'],
    queryFn: () => openTILL.entities.Chip.list()
  });

  const { data: submissions = [], isLoading: loadingSubmissions } = useQuery({
    queryKey: ['admin-chip-submissions'],
    queryFn: () => openTILL.entities.ChipSubmission.list('-created_date')
  });

  const updateSubmissionMutation = useMutation({
    mutationFn: ({ id, ...body }) => openTILL.reviewChipSubmission(id, body),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['admin-chip-submissions'] }),
        queryClient.invalidateQueries({ queryKey: ['admin-chips'] }),
        queryClient.invalidateQueries({ queryKey: ['marketplace-chips'] }),
        queryClient.invalidateQueries({ queryKey: ['chip'] }),
      ]);
      setReviewDialogOpen(false);
      setReviewingSubmission(null);
      setReviewNotes('');
      setReviewAppTested(false);
      try{if(reviewingSubmission)clearChipReviewDraft(window.sessionStorage,reviewingSubmission.id);}catch{/* Saved review does not depend on browser draft storage. */}
    }
  });

  const handleReview = (submission, action) => {
    try{
      const publishing=['approve','publish'].includes(action);
      if(publishing&&!reviewAppTested)throw Error('Test the exact deployed app and version, then confirm the test before publishing.');
      updateSubmissionMutation.mutate({ id: submission.id, action, review_notes: reviewNotes, ...(publishing?{...reviewedRuntimeFields(reviewRuntime),app_tested:true}:{}) });
    }catch(error){setPreviewError(error.message);}
  };
  const openReview=submission=>{
    updateSubmissionMutation.reset();setPreviewError('');setReviewAppTested(false);
    let saved=null;try{saved=readChipReviewDraft(window.sessionStorage,submission.id);}catch{/* Use the saved submission if browser storage is unavailable. */}
    setReviewRuntime(saved||{package_id:submission.package_id||'',launch_url:submission.package_id?'':submission.launch_url||'',app_version:submission.app_version||'1.0.0',setup_instructions:submission.setup_instructions||''});
    setReviewingSubmission(submission);setReviewNotes(saved?.review_notes??submission.review_notes??'');setReviewDialogOpen(true);
  };
  const discardPreview=()=>{
    if(!reviewingSubmission||uploadingPackage||updateSubmissionMutation.isPending)return;
    clearChipReviewDraft(window.sessionStorage,reviewingSubmission.id);
    setReviewRuntime({package_id:reviewingSubmission.package_id||'',launch_url:reviewingSubmission.package_id?'':reviewingSubmission.launch_url||'',app_version:reviewingSubmission.app_version||'1.0.0',setup_instructions:reviewingSubmission.setup_instructions||''});
    setReviewNotes(reviewingSubmission.review_notes||'');setReviewAppTested(false);setPreviewError('');updateSubmissionMutation.reset();
  };
  const changeRuntime=(field,value)=>{setReviewRuntime(previous=>({...previous,[field]:value}));setReviewAppTested(false);setPreviewError('');};
  const uploadReviewPackage=async event=>{
    const file=event.target.files?.[0];if(!file)return;
    setReviewAppTested(false);setPreviewError('');setUploadingPackage(true);
    try{
      if(file.size>10*1024*1024||!/\.(html|zip)$/i.test(file.name))throw Error('Choose a built .html or .zip package of 10 MB or less.');
      const result=await openTILL.uploadChipPackage(reviewingSubmission.builder_id,file);
      if(!result.success||!result.package_id)throw Error('The Chip package could not be uploaded.');
      setReviewRuntime(previous=>({...previous,package_id:result.package_id,launch_url:''}));
    }catch(error){setPreviewError(error.message||'Unable to upload the Chip package.');}
    finally{setUploadingPackage(false);event.target.value='';}
  };
  const testApp=()=>{
    try{setReviewAppTested(false);setPreviewError('');window.location.assign(saveChipReviewDraft(window.sessionStorage,reviewingSubmission.id,reviewRuntime,reviewNotes));}
    catch(error){setPreviewError(error.message||'Unable to prepare app preview. Check browser storage and try again.');}
  };

  const createMutation = useMutation({
    mutationFn: (data) => openTILL.entities.Chip.create(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin-chips'] });
      setDialogOpen(false);
      setEditingChip(null);
    }
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }) => openTILL.entities.Chip.update(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin-chips'] });
      setDialogOpen(false);
      setEditingChip(null);
    }
  });

  const deleteMutation = useMutation({
    mutationFn: (id) => openTILL.entities.Chip.delete(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin-chips'] });
    }
  });

  const handleDelete = (id) => {
    if (confirm('Are you sure you want to delete this chip?')) {
      deleteMutation.mutate(id);
    }
  };

  const STATUS_COLORS = {
    draft: 'bg-gray-100 text-gray-800',
    submitted: 'bg-blue-100 text-blue-800',
    reviewing: 'bg-yellow-100 text-yellow-800',
    approved: 'bg-green-100 text-green-800',
    rejected: 'bg-red-100 text-red-800',
    published: 'bg-emerald-100 text-emerald-800',
    archived: 'bg-slate-100 text-slate-800',
  };

  const pendingCount = submissions.filter(s => ['submitted', 'reviewing'].includes(s.status)).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold">Chip Management</h2>
          <p className="text-gray-500">Manage chips and review builder submissions</p>
        </div>
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogTrigger asChild>
            <Button onClick={() => setEditingChip(null)}>
              <Plus className="w-4 h-4 mr-2" />
              Create Chip
            </Button>
          </DialogTrigger>
          <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{editingChip ? 'Edit Chip' : 'Create New Chip'}</DialogTitle>
              <DialogDescription>Define the chip details, pricing, and features</DialogDescription>
            </DialogHeader>
            <ChipForm 
              chip={editingChip}
              error={(createMutation.error||updateMutation.error)?.message}
              saving={createMutation.isPending||updateMutation.isPending}
              onSubmit={(data) => {
                if (editingChip) {
                  updateMutation.mutate({ id: editingChip.id, data });
                } else {
                  createMutation.mutate(data);
                }
              }}
              onCancel={() => {
                setDialogOpen(false);
                setEditingChip(null);
              }}
            />
          </DialogContent>
        </Dialog>
      </div>

      {(createMutation.error||updateMutation.error)&&<p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">{(createMutation.error||updateMutation.error).message}</p>}
      <Tabs defaultValue="submissions">
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="submissions" className="relative whitespace-normal">
            Builder Submissions
            {pendingCount > 0 && (
              <span className="ml-2 bg-red-500 text-white text-xs rounded-full px-1.5 py-0.5">{pendingCount}</span>
            )}
          </TabsTrigger>
          <TabsTrigger value="chips" className="whitespace-normal">Platform Chips</TabsTrigger>
        </TabsList>

        {/* Builder Submissions Tab */}
        <TabsContent value="submissions" className="space-y-4 mt-4">
          {loadingSubmissions ? (
            <div className="flex justify-center py-12"><Loader2 className="w-8 h-8 animate-spin text-gray-400" /></div>
          ) : submissions.length === 0 ? (
            <Card><CardContent className="p-12 text-center text-gray-500">No submissions yet</CardContent></Card>
          ) : (
            submissions.map(sub => (
              <Card key={sub.id}>
                <CardContent className="p-5">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-start gap-3 flex-1">
                      {sub.logo_url && <img src={sub.logo_url} alt={sub.name} className="w-12 h-12 rounded-lg shrink-0" />}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 mb-1">
                          <h3 className="font-bold text-gray-900">{sub.name}</h3>
                          <Badge className={STATUS_COLORS[sub.status]}>{sub.status}</Badge>
                          {sub.featured && <Badge className="bg-amber-100 text-amber-800">Featured</Badge>}
                        </div>
                        <p className="text-sm text-gray-600 mb-2">{sub.short_description}</p>
                        <div className="flex flex-wrap gap-3 text-xs text-gray-500">
                          <span>By: <strong>{sub.builder_email}</strong></span>
                          <span>Category: <strong>{sub.category}</strong></span>
                          <span>Pricing: <strong>{sub.pricing_model} {sub.price ? `$${sub.price}` : ''}</strong></span>
                          {sub.repository_url && (
                            <a href={sub.repository_url} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline flex items-center gap-1">
                              <ExternalLink className="w-3 h-3" /> Repo
                            </a>
                          )}
                          {sub.documentation_url && (
                            <a href={sub.documentation_url} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline flex items-center gap-1">
                              <ExternalLink className="w-3 h-3" /> Docs
                            </a>
                          )}
                        </div>
                        {sub.review_notes && (
                          <div className={`mt-2 p-2 rounded text-xs ${sub.status === 'rejected' ? 'bg-red-50 text-red-700' : 'bg-blue-50 text-blue-700'}`}>
                            <strong>Notes:</strong> {sub.review_notes}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="flex gap-2 shrink-0">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => openReview(sub)}
                      >
                        Review
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))
          )}
        </TabsContent>

        {/* Platform Chips Tab */}
        <TabsContent value="chips" className="space-y-4 mt-4">
          {chips.map(chip => (
            <Card key={chip.id}>
              <CardHeader>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-3 flex-1 min-w-0">
                    {chip.image_url && (
                      <img src={chip.image_url} alt={chip.name} className="w-14 h-14 sm:w-16 sm:h-16 rounded-lg shrink-0" />
                    )}
                    <div className="min-w-0">
                      <CardTitle className="truncate">{chip.name}</CardTitle>
                      <CardDescription className="truncate">{chip.short_description}</CardDescription>
                      <div className="flex flex-wrap gap-2 mt-2">
                        <Badge>{chip.billing_type}</Badge>
                        <Badge variant="outline">{chip.category}</Badge>
                        <Badge className={chip.status === 'PUBLISHED' ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-800'}>
                          {chip.status}
                        </Badge>
                        {chip.featured && <Badge className="bg-yellow-100 text-yellow-800">Featured</Badge>}
                      </div>
                    </div>
                  </div>
                  <div className="flex gap-2 shrink-0">
                    <Button variant="outline" size="sm" onClick={() => { setEditingChip(chip); setDialogOpen(true); }}>
                      <Edit className="w-4 h-4" />
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => handleDelete(chip.id)}>
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-3 gap-2 sm:gap-4 text-xs sm:text-sm">
                  <div>
                    <span className="text-gray-500">Price:</span>
                    <div className="font-medium">
                      <DUCPrice chip={chip} suffix={chip.billing_type==='RECURRING' ? '/'+String(chip.interval||'period').toLowerCase() : ''}/>
                    </div>
                  </div>
                  <div>
                    <span className="text-gray-500">Mints:</span>
                    <div className="font-medium">{chip.mints_count || 0} {chip.total_supply ? `/ ${chip.total_supply}` : ''}</div>
                  </div>
                  <div>
                    <span className="text-gray-500">Features:</span>
                    <div className="font-medium">{chip.activation_type === 'builder_extension' ? 'Builder extension' : `${chip.feature_flags?.length || 0} flags`}</div>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </TabsContent>
      </Tabs>

      {/* Review Dialog */}
      <Dialog open={reviewDialogOpen} onOpenChange={(open) => { if (!updateSubmissionMutation.isPending&&!uploadingPackage) setReviewDialogOpen(open); }}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Review: {reviewingSubmission?.name}</DialogTitle>
            <DialogDescription>Test the hosted app with sample data before publishing. Approval enables its reviewed app and explicitly supported services; POS and payment access remain separate.</DialogDescription>
          </DialogHeader>
          {reviewingSubmission && (
            <div className="space-y-4">
              <div className="p-3 bg-gray-50 rounded-lg text-sm space-y-1">
                <p><strong>Builder:</strong> {reviewingSubmission.builder_email}</p>
                <p><strong>Category:</strong> {reviewingSubmission.category}</p>
                <p><strong>Pricing:</strong> {reviewingSubmission.pricing_model} {reviewingSubmission.price ? <DUCPrice usd={reviewingSubmission.price}/> : ''}</p>
                <p className="text-gray-600">{reviewingSubmission.description}</p>
                <div className="flex gap-3 pt-1">
                  {reviewingSubmission.repository_url && (
                    <a href={reviewingSubmission.repository_url} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline text-xs flex items-center gap-1">
                      <ExternalLink className="w-3 h-3" /> Repository
                    </a>
                  )}
                  {reviewingSubmission.documentation_url && (
                    <a href={reviewingSubmission.documentation_url} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline text-xs flex items-center gap-1">
                      <ExternalLink className="w-3 h-3" /> Documentation
                    </a>
                  )}
                  {reviewingSubmission.demo_url && (
                    <a href={reviewingSubmission.demo_url} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline text-xs flex items-center gap-1">
                      <ExternalLink className="w-3 h-3" /> Demo
                    </a>
                  )}
                </div>
              </div>
              <div className="space-y-3 rounded-xl border border-cyan-200 bg-cyan-50 p-4 text-slate-900 dark:border-cyan-800 dark:bg-slate-900 dark:text-white">
                <h3 className="font-semibold">Deployment & app review</h3>
                <p className="text-sm text-slate-600 dark:text-slate-300">openTILL hosts the reviewed app package on devbox. Supported repositories prepare automatically; select the prepared app below or upload a built package. Test App uses separate sample data.</p>
                {reviewingSubmission.repository_url&&<ChipDeploymentStatus submissionId={reviewingSubmission.id} admin disabled={updateSubmissionMutation.isPending||uploadingPackage} onSelectPackage={deployment=>{setReviewRuntime(previous=>({...previous,package_id:deployment.package_id,launch_url:'',app_version:deployment.app_version||previous.app_version}));setReviewAppTested(false);setPreviewError('');}}/>}
                <div><Label htmlFor="chip-review-package">{reviewRuntime.package_id?'Replace built app package':'Upload built app package'}</Label><Input id="chip-review-package" type="file" accept=".html,.zip" disabled={updateSubmissionMutation.isPending||uploadingPackage} onChange={uploadReviewPackage} className="mt-1" /><p className="mt-2 text-xs text-slate-600 dark:text-slate-300">Self-contained HTML or a static ZIP with index.html at its root. Up to 10 MB; never upload credentials or execute repository code through this form.</p></div>
                {uploadingPackage&&<p role="status" className="text-sm">Uploading and preparing the app preview…</p>}
                {reviewRuntime.package_id?<p className="break-all rounded-lg bg-white p-3 text-sm dark:bg-slate-950">Package ready on openTILL: <code>{reviewRuntime.package_id}</code></p>:reviewRuntime.launch_url?<div><Label htmlFor="chip-review-url">Existing external app URL</Label><Input id="chip-review-url" type="url" maxLength={2048} value={reviewRuntime.launch_url} disabled={updateSubmissionMutation.isPending||uploadingPackage} onChange={event=>changeRuntime('launch_url',event.target.value)} className="mt-1" /><p className="mt-1 text-xs">This legacy app can be moved to openTILL by uploading its built package.</p></div>:<p className="text-sm text-amber-800 dark:text-amber-200">Awaiting deployment. Select a prepared app or upload the finished package before testing. Server services require a reviewed platform integration.</p>}
                <div><Label htmlFor="chip-review-version">App version</Label><Input id="chip-review-version" maxLength={64} value={reviewRuntime.app_version} disabled={updateSubmissionMutation.isPending||uploadingPackage} onChange={event=>changeRuntime('app_version',event.target.value)} placeholder="1.0.0" className="mt-1" /></div>
                <div><Label htmlFor="chip-review-setup">Merchant setup instructions</Label><Textarea id="chip-review-setup" rows={4} maxLength={10000} value={reviewRuntime.setup_instructions} disabled={updateSubmissionMutation.isPending||uploadingPackage} onChange={event=>changeRuntime('setup_instructions',event.target.value)} placeholder="Explain how merchants configure and use this app." className="mt-1" /></div>
                {runtimeError&&<p className="text-sm text-amber-800 dark:text-amber-200">{runtimeError}</p>}
                <div className="flex flex-wrap gap-2"><Button type="button" variant="outline" onClick={testApp} disabled={updateSubmissionMutation.isPending||uploadingPackage||Boolean(runtimeError)}><Eye className="mr-2 h-4 w-4" />Test App</Button><Button type="button" variant="ghost" onClick={discardPreview} disabled={updateSubmissionMutation.isPending||uploadingPackage}>Discard preview changes</Button></div>
                <p className="text-xs text-slate-600 dark:text-slate-300">After testing, return to Chip review and reopen this submission. Your proposed package, version and instructions are retained in this browser tab for one hour. Discard preview changes restores the saved submission without changing its published app.</p>
                <label className="flex items-start gap-3 rounded-lg border border-slate-300 bg-white p-3 text-sm dark:border-slate-600 dark:bg-slate-950"><input type="checkbox" checked={reviewAppTested} disabled={updateSubmissionMutation.isPending||uploadingPackage||Boolean(runtimeError)} onChange={event=>setReviewAppTested(event.target.checked)} className="mt-1 h-4 w-4" /><span>I tested this exact deployed package or legacy app URL and version, confirmed it connects to openTILL and verified the setup instructions. Changing any app field requires a new test.</span></label>
              </div>
              <div>
                <label className="text-sm font-medium">Review Notes (shown to builder)</label>
                <Textarea
                  value={reviewNotes}
                  disabled={updateSubmissionMutation.isPending||uploadingPackage}
                  onChange={(e) => setReviewNotes(e.target.value)}
                  placeholder="Add feedback or reason for decision..."
                  className="mt-1"
                  rows={3}
                />
              </div>
              {updateSubmissionMutation.error && (
                <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{updateSubmissionMutation.error.message || 'Unable to save the review. Please try again.'}</p>
              )}
              {previewError&&<p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{previewError}</p>}
              <div className="flex gap-2 flex-wrap">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => handleReview(reviewingSubmission, 'review')}
                  disabled={updateSubmissionMutation.isPending||uploadingPackage}
                >
                  <Clock className="w-3 h-3 mr-1" /> Mark as Reviewing
                </Button>
                <Button
                  size="sm"
                  className="bg-emerald-600 hover:bg-emerald-700"
                  onClick={() => handleReview(reviewingSubmission, 'publish')}
                  disabled={updateSubmissionMutation.isPending||uploadingPackage||!reviewAppTested||Boolean(runtimeError)}
                >
                  <Sparkles className="w-3 h-3 mr-1" /> Approve & Publish
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={() => handleReview(reviewingSubmission, 'reject')}
                  disabled={updateSubmissionMutation.isPending||uploadingPackage}
                >
                  <XCircle className="w-3 h-3 mr-1" /> Reject
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function ChipForm({ chip, onSubmit, onCancel, error, saving }) {
  const [library,setLibrary]=useState(null);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [formData, setFormData] = useState(chip || {
    name: '',
    symbol: '',
    category: 'operations',
    short_description: '',
    long_description: '',
    image_url: '',
    billing_type: 'ONE_TIME',
    price_usd: 0,
    recurring_price_usd: 0,
    interval: 'MONTHLY',
    grace_period_days: 3,
    require_chip_nft: false,
    total_supply: null,
    max_per_wallet: 1,
    featured: false,
    status: 'DRAFT',
    feature_flags: [],
    is_active: true
  });

  const toggleFeatureFlag = (flag) => {
    const flags = formData.feature_flags || [];
    if (flags.includes(flag)) {
      setFormData({ ...formData, feature_flags: flags.filter(f => f !== flag) });
    } else {
      setFormData({ ...formData, feature_flags: [...flags, flag] });
    }
  };

  const handleImageUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadingImage(true);
    try {
      const result = await openTILL.integrations.Core.UploadFile({ file });
      setFormData({ ...formData, image_url: result.file_url });
    } catch (error) {
      console.error('Image upload error:', error);
      alert('Failed to upload image');
    } finally {
      setUploadingImage(false);
    }
  };

  return (
    <form onSubmit={(e) => { e.preventDefault(); onSubmit(formData); }} className="space-y-4">
      <div className="grid grid-cols-2 gap-4">
        <div>
          <Label>Name *</Label>
          <Input value={formData.name} onChange={(e) => setFormData({...formData, name: e.target.value})} required />
        </div>
        <div>
          <Label>Symbol</Label>
          <Input value={formData.symbol} onChange={(e) => setFormData({...formData, symbol: e.target.value})} placeholder="e.g. ANLYTCS" />
        </div>
      </div>

      <div>
        <Label>Short Description *</Label>
        <Input value={formData.short_description} onChange={(e) => setFormData({...formData, short_description: e.target.value})} required />
      </div>

      <div>
        <Label>Long Description</Label>
        <Textarea value={formData.long_description} onChange={(e) => setFormData({...formData, long_description: e.target.value})} rows={4} />
      </div>

      <div>
        <Label>Chip Image</Label>
        <div>
          <Button type="button" variant="outline" onClick={async()=>{
            if(library){setLibrary(null);return;}
            try{const {files}=await openTILL.platformFiles({action:'read'});setLibrary(files.filter(f=>f.mime.startsWith('image/')));}
            catch(error){alert(error.message||'Unable to open the public file library.');}
          }}>{library?'Close library':'Use IPFS image'}</Button>
          {library?.length===0&&<p className="mt-2 text-sm">Publish artwork in IPFS files first.</p>}
          {library?.length>0&&<div className="mt-2 grid max-h-52 grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3">{library.map(f=>
            <button key={f.cid} className="rounded-lg border p-2 text-xs text-slate-900 bg-white" type="button" onClick={()=>{setFormData(prev=>({...prev,image_url:'https://main.opentill.io'+f.url}));setLibrary(null);}}>
              <img src={f.url} loading="lazy" alt="" className="mx-auto h-12 w-12 object-contain"/><span className="break-all">{f.name}</span>
            </button>)}</div>}
        </div>
        <div className="flex items-center gap-4">
          {formData.image_url && (
            <img src={formData.image_url} alt="Preview" className="w-20 h-20 rounded-lg object-cover" />
          )}
          <div className="flex-1">
            <input
              type="file"
              accept="image/*"
              onChange={handleImageUpload}
              disabled={uploadingImage}
              className="hidden"
              id="chip-image-upload"
            />
            <label htmlFor="chip-image-upload">
              <Button type="button" variant="outline" disabled={uploadingImage} asChild>
                <span>
                  {uploadingImage ? (
                    <>
                      <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                      Uploading...
                    </>
                  ) : (
                    <>
                      <Upload className="w-4 h-4 mr-2" />
                      Upload Image
                    </>
                  )}
                </span>
              </Button>
            </label>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div>
          <Label>Category *</Label>
          <Select value={formData.category} onValueChange={(value) => setFormData({...formData, category: value})}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="analytics">Analytics</SelectItem>
              <SelectItem value="payments">Payments</SelectItem>
              <SelectItem value="integrations">Integrations</SelectItem>
              <SelectItem value="marketing">Marketing</SelectItem>
              <SelectItem value="operations">Operations</SelectItem>
              <SelectItem value="security">Security</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label>Chip pricing *</Label>
          <Select value={formData.billing_type} onValueChange={(value) => setFormData({...formData, billing_type: value, ...(['FREE','INCLUDED'].includes(value)?{price_usd:'0',recurring_price_usd:'0',interval:null}:{interval:formData.interval||'MONTHLY'})})}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="FREE">Free — claim with your wallet</SelectItem>
              {formData.activation_type !== 'builder_extension' && <SelectItem value="INCLUDED">Included — core system</SelectItem>}
              <SelectItem value="ONE_TIME">Paid — one time</SelectItem>
              <SelectItem value="RECURRING">Paid — recurring</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {formData.billing_type === 'INCLUDED' ? <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">Included with the core system: $0. Published, active Chips are automatically available to every active merchant, including existing accounts. No purchase, renewal, wallet signature or NFT mint is needed. Unpublishing or deactivating the Chip removes this included access. Provider setup and approval remain required.</p> : formData.billing_type === 'FREE' ? <p className="text-sm">Free: 0 DUC ($0.00 USD). Network fees and NFT account rent still apply.</p> : formData.billing_type === 'ONE_TIME' ? (
        <div>
          <Label>Price (USD) *</Label>
          <Input type="number" min="0" step="0.00000001" value={(formData.price_usd ?? '')} onChange={(e) => setFormData({...formData, price_usd: e.target.value})} required />
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-4">
          <div>
            <Label>Recurring Price (USD) *</Label>
            <Input type="number" min="0" step="0.00000001" value={(formData.recurring_price_usd ?? '')} onChange={(e) => setFormData({...formData, recurring_price_usd: e.target.value})} required />
          </div>
          <div>
            <Label>Interval</Label>
            <Select value={formData.interval} onValueChange={(value) => setFormData({...formData, interval: value})}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="MONTHLY">Monthly</SelectItem>
                <SelectItem value="YEARLY">Yearly</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      )}

      <p className="text-sm text-slate-600 dark:text-slate-300">Paid Chips use USD base prices and a time-limited DUC checkout quote. Free Chips still require wallet approval and SOL for their NFT. Included Chips grant core access without an NFT or payment.</p>
      <div>
        <Label>{formData.activation_type === 'builder_extension' ? 'Builder extension license' : 'Feature Flags'}</Label>
        {formData.activation_type === 'builder_extension' && <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">Merchants can mint this Chip and manage its extension license on Motherboard. Built-in POS permissions remain separate; publishing does not install repository code.</p>}
        <div className="grid grid-cols-2 gap-2 mt-2">
          {FEATURE_FLAGS.map(flag => (
            <label key={flag} className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={(formData.feature_flags || []).includes(flag)}
                disabled={formData.activation_type === 'builder_extension'}
                onChange={() => toggleFeatureFlag(flag)}
                className="rounded"
              />
              <span className="text-sm">{flag.replace(/_/g, ' ')}</span>
            </label>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-3 gap-4">
        <div className="flex items-center justify-between">
          <Label>Featured</Label>
          <Switch checked={formData.featured} onCheckedChange={(checked) => setFormData({...formData, featured: checked})} />
        </div>
        <div className="flex items-center justify-between">
          <Label>Active</Label>
          <Switch checked={formData.is_active} onCheckedChange={(checked) => setFormData({...formData, is_active: checked})} />
        </div>
        <div>
          <Label>Status</Label>
          <Select value={formData.status} onValueChange={(value) => setFormData({...formData, status: value})}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="DRAFT">Draft</SelectItem>
              <SelectItem value="PUBLISHED">Published</SelectItem>
              <SelectItem value="UNPUBLISHED">Unpublished</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="flex justify-end gap-2 pt-4">
        {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
        <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button>
        <Button type="submit" disabled={saving}>
          <Sparkles className="w-4 h-4 mr-2" />
          {chip ? 'Update' : 'Create'} Chip
        </Button>
      </div>
    </form>
  );
}
