import {useQuery,useMutation,useQueryClient} from '@tanstack/react-query';
import {openTILL} from '@/api/openTILLClient';
import {Button} from '@/components/ui/button';
import {Loader2,RefreshCw} from 'lucide-react';

const labels={queued:'Waiting to prepare',deploying:'Preparing app',ready:'Prepared for review',action_required:'Deployment needs attention',failed:'Preparation failed',not_requested:'Repository preparation available'};

export default function ChipDeploymentStatus({submissionId,admin=false,disabled=false,onSelectPackage}){
  const queryClient=useQueryClient(),queryKey=['chip-deployment',admin,submissionId];
  const query=useQuery({queryKey,queryFn:()=>openTILL.chipDeployment(submissionId,{admin}),enabled:Boolean(submissionId),retry:false,refetchInterval:query=>['queued','deploying'].includes(query.state.data?.deployment?.status)?4000:false});
  const prepare=useMutation({mutationFn:()=>openTILL.chipDeployment(submissionId,{admin,prepare:true}),onSuccess:result=>{queryClient.setQueryData(queryKey,result);queryClient.invalidateQueries({queryKey:['admin-chip-submissions']});}});
  const deployment=query.data?.deployment,busy=prepare.isPending||['queued','deploying'].includes(deployment?.status),error=prepare.error||query.error;
  return <section className="my-3 space-y-2 rounded-lg border border-slate-300 bg-white p-3 text-sm text-slate-900 dark:border-slate-600 dark:bg-slate-950 dark:text-white" aria-label="Chip repository deployment">
    <p className="flex items-center gap-2 font-semibold">{busy&&<Loader2 className="h-4 w-4 animate-spin"/>}{query.isLoading?'Checking deployment…':labels[deployment?.status]||'Repository deployment'}</p>
    {deployment?.message&&<p className="text-slate-600 dark:text-slate-300">{deployment.message}</p>}
    {deployment?.source_commit&&/^[a-f0-9]{40}$/i.test(deployment.source_commit)&&<p className="text-xs text-slate-600 dark:text-slate-300">Source commit: <code>{deployment.source_commit.slice(0,12)}</code>{deployment.app_version?' · Version '+deployment.app_version:''}</p>}
    {error&&<p role="alert" className="text-red-700 dark:text-red-300">{error.message||'Unable to check deployment.'}</p>}
    <div className="flex flex-wrap gap-2">
      <Button type="button" size="sm" variant="outline" disabled={disabled||busy||query.isLoading} onClick={()=>prepare.mutate()}><RefreshCw className="mr-2 h-3 w-3"/>{deployment?.status==='ready'?'Prepare latest version':'Prepare repository'}</Button>
      {admin&&deployment?.status==='ready'&&deployment.package_id&&onSelectPackage&&<Button type="button" size="sm" disabled={disabled||busy} onClick={()=>onSelectPackage(deployment)}>Use prepared app</Button>}
      {error&&<Button type="button" size="sm" variant="ghost" disabled={query.isFetching} onClick={()=>query.refetch()}>Refresh status</Button>}
    </div>
    <p className="text-xs text-slate-600 dark:text-slate-300">A public GitHub repository with an openTILL static app manifest can prepare automatically. Every prepared version still needs testing and publication review. Your published version stays available until a replacement is approved.</p>
  </section>;
}
