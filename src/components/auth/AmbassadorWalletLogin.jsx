import WalletLogin from './WalletLogin';
import { authDestination } from '@/lib/authDestination';
import { openTILL } from '@/api/openTILLClient';
export default function AmbassadorWalletLogin({onDone}){
 return <WalletLogin onSuccess={async(user)=>{if(!['ambassador','dealer_admin'].includes(user?.role)){window.location.replace(authDestination(user));return;}try{const {data}=await openTILL.functions.invoke('dealerAuth',{action:'verify'});localStorage.setItem('dealerData',JSON.stringify(data.dealer));localStorage.setItem('dealerToken',localStorage.getItem('opentill_access_token'));if(onDone)onDone(data);else window.location.assign('/DealerDashboard');}catch{window.location.replace(authDestination(user));}}}/>;
}
