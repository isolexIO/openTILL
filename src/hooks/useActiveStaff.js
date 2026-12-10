import { useState, useEffect, useCallback, useRef } from 'react';
import {openTILL} from '@/api/openTILLClient';

const STORAGE_PREFIX = 'posActiveStaff';

function storageKey(stationId, merchantId) {
  return `${STORAGE_PREFIX}_${merchantId || 'demo'}_${stationId || 'default'}`;
}
function proofExpires(proof){try{return Number(JSON.parse(atob(proof.split('.')[1].replace(/-/g,'+').replace(/_/g,'/'))).exp)*1000;}catch{return 0;}}

/**
 * Manages the "active staff" operating a POS station.
 *
 * The station session (merchant login) is persistent — this hook only tracks
 * which cashier is currently clocked in at the terminal. Locking clears the
 * active staff (showing the PIN lock screen) WITHOUT tearing down the station
 * session, enabling fast staff switches.
 */
export function useActiveStaff(stationId, merchantId) {
  const [activeStaff, setActiveStaff] = useState(null);
  const [isLocked, setIsLocked] = useState(true);
  const [staffProof,setStaffProof]=useState(null);
  const proofRef=useRef(null);
  const proofKey=storageKey(stationId,merchantId)+':stripeProof';
  const clearProof=useCallback(()=>{
    const prior=proofRef.current;proofRef.current=null;setStaffProof(null);
    try{sessionStorage.removeItem(proofKey);}catch{}
    if(prior)void openTILL.functions.invoke('revokeStripeStaffProof',{staff_proof:prior}).catch(()=>{});
  },[proofKey]);

  // Restore active staff when the station context becomes available / changes
  useEffect(() => {
    proofRef.current=null;setStaffProof(null);
    const leave=()=>{
      const prior=proofRef.current;proofRef.current=null;
      try{sessionStorage.removeItem(proofKey);}catch{}
      if(prior)void openTILL.functions.invoke('revokeStripeStaffProof',{staff_proof:prior}).catch(()=>{});
    };
    if (!stationId) {setActiveStaff(null);setIsLocked(true);return leave;}
    try {
      const raw = localStorage.getItem(storageKey(stationId, merchantId));
      if (raw) {
        const staff = JSON.parse(raw);
        const proof=sessionStorage.getItem(proofKey);
        if (staff && staff.id && typeof proof==='string' && proof.length<4096 && proofExpires(proof)>Date.now()) {
          setActiveStaff(staff);
          setIsLocked(false);
          proofRef.current=proof;setStaffProof(proof);
          return leave;
        }
      }
    } catch (e) {
      // ignore malformed snapshot
    }
    setActiveStaff(null);
    setIsLocked(true);
    return leave;
  }, [stationId, merchantId,proofKey]);

  const setStaff = useCallback((staff,proof=null) => {
    if(!staff)clearProof();
    // The server-issued proof is separate from the display-only local cashier.
    const next=staff&&typeof proof==='string'?proof:null;
    proofRef.current=next;setStaffProof(next);
    try{if(next)sessionStorage.setItem(proofKey,next);else sessionStorage.removeItem(proofKey);}catch{}
    setActiveStaff(staff || null);
    setIsLocked(!staff);
    if (!stationId) return;
    try {
      if (staff) {
        localStorage.setItem(storageKey(stationId, merchantId), JSON.stringify(staff));
      } else {
        localStorage.removeItem(storageKey(stationId, merchantId));
      }
    } catch (e) {
      // ignore storage errors
    }
  }, [stationId, merchantId,proofKey,clearProof]);

  const lock = useCallback(() => {
    clearProof();
    setActiveStaff(null);
    setIsLocked(true);
    if (!stationId) return;
    try {
      localStorage.removeItem(storageKey(stationId, merchantId));
    } catch (e) {
      // ignore storage errors
    }
  }, [stationId, merchantId,clearProof]);

  useEffect(()=>{
    if(!staffProof)return;
    const expires=proofExpires(staffProof);
    // This timer is only a lock-screen convenience. The server verifies the
    // signature, nonce, expiry and current staff permissions on every charge.
    if(!Number.isFinite(expires)||expires<=Date.now()){lock();return;}
    const timer=setTimeout(lock,Math.min(expires-Date.now(),15*60*1000));
    return()=>clearTimeout(timer);
  },[staffProof,lock]);

  return { activeStaff, isLocked, lock, setStaff,staffProof };
}
