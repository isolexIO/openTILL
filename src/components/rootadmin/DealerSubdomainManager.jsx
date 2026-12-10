import SNSSubdomainRegistration,{SNSAdminQueue} from '@/components/dealer/SNSSubdomainRegistration';
export default function DealerSubdomainManager({ambassador,onUpdate}){return <div className="space-y-6"><SNSAdminQueue/><SNSSubdomainRegistration ownerType="ambassador" ownerId={ambassador.id} onUpdate={onUpdate}/></div>;}
