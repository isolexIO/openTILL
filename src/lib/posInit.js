import { posopenTILL as openTILL } from "@/lib/posClient";
import { createPageUrl } from "@/utils";
import {merchantCurrency} from '../../shared/currency.js';
import {stripeMerchantRequest} from './stripeMerchantClient.js';
import {selectMerchantStation} from './merchantStation.js';

// initPOSSession — extracted from POS.jsx. Loads the merchant settings and
// resolves the station for the POS terminal.
//
// The platform login identifies the merchant. The staff PIN unlocks a
// registered station only after that login has been verified.

const defaultBarcodeScannerSettings = {
  enabled: false,
  type: "keyboard",
  prefix: "",
  playBeep: true,
  autoSearch: false,
  minLength: 4,
  scanTimeout: 150,
};

export async function initPOSSession({ setSettings, setStationId, setStationName, setInitError }) {
  try {
    console.log('POS: Loading settings and merchant...');

    let pinUser = null;
    let sessionUser = null;
    try {
      sessionUser = await openTILL.auth.me();
    } catch (e) {
      console.warn('POS: No authenticated session.');
    }

    // Station links carry both merchant_id and station_id so the POS can
    // restore the exact merchant context after a login redirect.
    const up = new URLSearchParams(window.location.search);
    const urlStationId = up.get('station_id') || '';
    const urlMerchantId = up.get('merchant_id') || '';
    const isAdminMerchantSession = Boolean(sessionUser?.is_impersonating);
    const sessionMerchantId = String(sessionUser?.merchant_id || '');
    if (isAdminMerchantSession && !sessionMerchantId) throw new Error('Merchant session has no authorized merchant');

    if (!sessionUser?.id) {
      const params = new URLSearchParams();
      if (urlStationId) params.set('station_id', urlStationId);
      if (urlMerchantId) params.set('merchant_id', urlMerchantId);
      const next = createPageUrl('POS') + (params.toString() ? '?' + params.toString() : '');
      openTILL.auth.redirectToLogin(next);
      return;
    }
    // Neither a stale device cache nor the station URL can select a merchant.
    pinUser = sessionUser;
    const effectiveMerchantId = sessionMerchantId;
    if (!effectiveMerchantId && !sessionUser.demo_session) {
      setInitError('Sign in with your merchant account to open Point of Sale.');
      return;
    }
    if (effectiveMerchantId) localStorage.setItem('deviceMerchantId', effectiveMerchantId);

    // Proceed based on whether we are in demo mode or a real merchant
    if (pinUser && effectiveMerchantId && effectiveMerchantId !== 'demo') {
      console.log('POS: Loading merchant with ID:', effectiveMerchantId);

      try {
        const merchants = await openTILL.entities.Merchant.filter({id: effectiveMerchantId});
        if (!Array.isArray(merchants) || merchants.length !== 1 || merchants[0]?.id !== effectiveMerchantId) {
          setInitError('Could not verify the business linked to your signed-in account.');
          return;
        }

        if (merchants && merchants.length > 0) {
          const merchant = merchants[0];
          console.log('POS: Merchant loaded:', merchant.business_name);

          const liveTerminal = !isAdminMerchantSession && !sessionUser?.demo_session && merchant.is_demo !== true;
          if (liveTerminal) {
            if (!sessionUser?.id || sessionMerchantId !== merchant.id || (urlMerchantId && urlMerchantId !== merchant.id)) {
              setInitError('This station link does not match the signed-in business. Open Point of Sale from your System Menu.');
              return;
            }
            let stations;
            try {
              stations = await openTILL.entities.Station.filter({merchant_id: merchant.id});
            } catch {
              setInitError('Could not check this business’s POS stations. Please retry.');
              return;
            }
            const selected = selectMerchantStation(stations, merchant.id, urlStationId, sessionUser.pos_settings?.station_id);
            if (!selected) return {stationSetup: merchant, owner: sessionUser.role === 'merchant_owner'};
            // Resume if the owner left first-run setup between creating a
            // station and enrolling a cashier. Never unlock on a status check.
            if (sessionUser.role === 'merchant_owner' && !urlStationId) {
              try {
                const status = await stripeMerchantRequest('pos/pin/status', {merchant_id: merchant.id});
                if (status.success && !status.employees.some(person => person.has_pin && person.can_authorize_stripe)) {
                  return {stationSetup: merchant, owner: true};
                }
              } catch { /* The cashier lock remains mandatory if setup status is unavailable. */ }
            }
            pinUser = {...sessionUser, pos_settings: {...sessionUser.pos_settings,
              station_id: selected.id, station_name: selected.name || 'Point of Sale'}};
          }

          let effectiveStationId = liveTerminal ? pinUser.pos_settings.station_id : urlStationId || pinUser.pos_settings?.station_id;
          let effectiveStationName = pinUser.pos_settings?.station_name;
          let updatedPinUser = { ...pinUser };
          if (urlStationId && !liveTerminal) {
            try {
              const st = await openTILL.entities.Station.filter({ merchant_id: effectiveMerchantId, station_id: urlStationId });
              effectiveStationName = st?.length ? st[0].name : urlStationId;
            } catch { effectiveStationName = urlStationId; }
          }

          if (!effectiveStationId) {
            effectiveStationId = `STATION-${Date.now()}`;
            effectiveStationName = 'Main Station';
            updatedPinUser.pos_settings = {
              ...(updatedPinUser.pos_settings || {}),
              station_id: effectiveStationId,
              station_name: effectiveStationName
            };
            try {
              if (sessionUser && sessionUser.id && !isAdminMerchantSession) {
                await openTILL.auth.updateMe({ pos_settings: updatedPinUser.pos_settings });
              }
              if (!isAdminMerchantSession) localStorage.setItem('pinLoggedInUser', JSON.stringify(updatedPinUser));
              pinUser = updatedPinUser;
            } catch (updateError) {
              console.warn('POS: Could not update user with station info:', updateError);
            }
          } else {
            if (!effectiveStationName) {
              effectiveStationName = 'Main Station';
              updatedPinUser.pos_settings = {
                ...(updatedPinUser.pos_settings || {}),
                station_name: effectiveStationName
              };
              try {
                if (sessionUser && sessionUser.id) {
                  await openTILL.auth.updateMe({ pos_settings: updatedPinUser.pos_settings });
                }
                if (!isAdminMerchantSession) localStorage.setItem('pinLoggedInUser', JSON.stringify(updatedPinUser));
                pinUser = updatedPinUser;
              } catch (updateError) {
                console.warn('POS: Could not update user with station name:', updateError);
              }
            }
          }

          // Merge merchant settings with user pos_settings
          let currentSettings = {
            ...(merchant.settings || {}),
            ...(pinUser.pos_settings || {}),
            merchant_id: effectiveMerchantId,
            currency: merchantCurrency(merchant),
            demo_session: sessionUser?.demo_session === true || (!sessionUser?.is_impersonating && merchant.is_demo === true),
            ...(sessionUser?.demo_session === true ? {
              kitchen_display: { ...(merchant.settings?.kitchen_display || {}), enabled: true },
              online_ordering: { ...(merchant.settings?.online_ordering || {}), enabled: true }
            } : {})
          };

          currentSettings.hardware = {
            ...currentSettings.hardware,
            barcodeScanner: {
              ...defaultBarcodeScannerSettings,
              ...(currentSettings.hardware?.barcodeScanner || {}),
            }
          };

          if (!currentSettings.blockchain) {
            currentSettings.blockchain = {
              enabled: false,
              network: 'mainnet',
              solana_wallet_address: '',
              btc_address: '',
              eth_address: ''
            };
          }

          if (!currentSettings.age_verification) {
            currentSettings.age_verification = { enabled: true };
          }

          if (!currentSettings.kitchen_display) {
            currentSettings.kitchen_display = { enabled: currentSettings.demo_session === true };
          }

          setSettings(currentSettings);
          setStationId(effectiveStationId);
          setStationName(effectiveStationName);
          console.log('POS: Settings configured successfully for real merchant.');
        } else {
          throw new Error('Merchant not found after all attempts');
        }
      } catch (merchantError) {
        console.error('POS: Error loading merchant data:', merchantError);
        setInitError('Could not load your business. Check your connection and retry.');
        return;
      }
    } else {
      // Demo mode
      console.log('POS: Running in demo mode');
      setSettings({
        merchant_id: 'demo',
        hardware: { barcodeScanner: defaultBarcodeScannerSettings },
        blockchain: { enabled: false },
        age_verification: { enabled: true },
        kitchen_display: { enabled: true }
      });
      setStationId('DEMO-STATION');
      setStationName('Demo Station');
      console.log('POS: Settings configured for demo mode.');
    }
  } catch (error) {
    console.error("POS: Fatal error in initPOSSession:", error);
    setInitError('Failed to load POS settings: ' + error.message);
  }
}
