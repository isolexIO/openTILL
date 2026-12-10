import {useEffect} from 'react';
import {applyBrowserFavicon} from '@/lib/browserFavicon';
export function useAmbassadorFavicon(value){useEffect(()=>applyBrowserFavicon(value),[value]);}
