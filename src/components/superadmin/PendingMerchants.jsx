import React, { useState } from 'react';
import { openTILL } from '@/api/openTILLClient';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Clock, Mail, Phone, MapPin, CheckCircle, XCircle, UserPlus, Loader2, AlertCircle } from 'lucide-react';

export default function PendingMerchants() {
  const [selectedMerchant, setSelectedMerchant] = useState(null);
  const [inviting, setInviting] = useState(false);
  const [activationError, setActivationError] = useState('');
  const queryClient = useQueryClient();

  const { data: merchants = [], isLoading } = useQuery({
    queryKey: ['pending-merchants'],
    queryFn: async () => {
      // Get all inactive merchants (pending activation)
      const allMerchants = (await openTILL.entities.Merchant.list()).filter(m => ['inactive', 'pending'].includes(m.status));
      return allMerchants;
    },
  });

  // Subscribe to real-time merchant creation notifications
  React.useEffect(() => {
    const unsubscribe = openTILL.entities.Merchant.subscribe((event) => {
      if (event.type === 'create' && event.data?.status === 'inactive') {
        // Auto-refresh pending merchants list
        queryClient.invalidateQueries({ queryKey: ['pending-merchants'] });
      }
    });
    
    return () => {
      if (typeof unsubscribe === 'function') {
        unsubscribe();
      } else if (typeof unsubscribe?.unsubscribe === 'function') {
        unsubscribe.unsubscribe();
      }
    };
  }, [queryClient]);

  const handleActivate = async () => {
    if (!selectedMerchant) {
      setActivationError('Choose a merchant first');
      return;
    }

    setInviting(true);
    setActivationError('');
    
    try {
      // Approve onboarding; the owner activates access with a wallet invitation.
      await openTILL.functions.invoke('activateMerchant', {
        merchant_id: selectedMerchant.id,
        action: 'activate',
      });

      // Step 2: Create admin user via backend function
      const response = await openTILL.functions.invoke('createMerchantAccount', {
        merchant_id: selectedMerchant.id,
        owner_email: selectedMerchant.owner_email,
        owner_name: selectedMerchant.owner_name,
        dealer_id: selectedMerchant.dealer_id || null,
        activate: true
      });

      if (!response.data?.success) {
        throw new Error(response.data?.error || 'Failed to create merchant account');
      }

      // Step 3: Set up demo data if requested
      if (selectedMerchant.settings?.demo_data_requested) {
        try {
          await openTILL.functions.invoke('setupDemoMenu', {
            merchant_id: selectedMerchant.id
          });
        } catch (demoError) {
          console.warn('Demo setup failed:', demoError);
        }
      }

      alert(`Wallet invitation sent to ${selectedMerchant.owner_email}. The owner must connect a Solana wallet and sign the activation message to activate the account.`);
      
      queryClient.invalidateQueries({ queryKey: ['pending-merchants'] });
      setSelectedMerchant(null);
      setActivationError('');
    } catch (error) {
      console.error('Failed to activate merchant:', error);
      setActivationError(error.message || 'Failed to activate merchant account');
    } finally {
      setInviting(false);
    }
  };

  const handleReject = async (merchant) => {
    if (!confirm(`Reject registration for ${merchant.business_name}?`)) {
      return;
    }

    try {
      await openTILL.functions.invoke('activateMerchant', {
        merchant_id: merchant.id,
        action: 'reject'
      });
      
      // Send rejection email
      try {
        await openTILL.functions.invoke('sendEmail', {
          to: merchant.owner_email,
          subject: 'openTILL POS - Registration Update',
          body: `
Hello ${merchant.owner_name},

Thank you for your interest in openTILL POS.

Unfortunately, we are unable to approve your merchant registration at this time.

If you have any questions, please contact our support team.

Best regards,
openTILL POS Team
          `
        });
      } catch (emailError) {
        console.warn('Rejection email failed:', emailError);
      }
      
      queryClient.invalidateQueries({ queryKey: ['pending-merchants'] });
    } catch (error) {
      console.error('Failed to reject merchant:', error);
      alert('Failed to reject registration');
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center p-12">
        <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-2xl font-bold text-gray-900 dark:text-white">Pending Merchant Registrations</h2>
        <Badge variant="outline" className="text-lg px-3 py-1">
          {merchants.length} Pending
        </Badge>
      </div>

      {merchants.length === 0 ? (
        <Card className="dark:bg-gray-800 dark:border-gray-700">
          <CardContent className="p-12 text-center">
            <CheckCircle className="w-16 h-16 text-green-500 mx-auto mb-4" />
            <p className="text-gray-600 dark:text-gray-400">No pending merchant registrations</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4">
          {merchants.map((merchant) => (
            <Card key={merchant.id} className="dark:bg-gray-800 dark:border-gray-700">
              <CardHeader>
                <div className="flex items-start justify-between">
                  <div>
                    <CardTitle className="dark:text-white">{merchant.business_name}</CardTitle>
                    <div className="flex items-center gap-2 mt-2 text-sm text-gray-600 dark:text-gray-400">
                      <Clock className="w-4 h-4" />
                      Registered {new Date(merchant.created_date).toLocaleDateString()}
                    </div>
                  </div>
                  <Badge className="bg-yellow-100 text-yellow-800">Pending Activation</Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="flex items-center gap-2 text-sm">
                    <UserPlus className="w-4 h-4 text-gray-500" />
                    <span className="text-gray-700 dark:text-gray-300">{merchant.owner_name}</span>
                  </div>
                  <div className="flex items-center gap-2 text-sm">
                    <Mail className="w-4 h-4 text-gray-500" />
                    <span className="text-gray-700 dark:text-gray-300">{merchant.owner_email}</span>
                  </div>
                  {merchant.phone && (
                    <div className="flex items-center gap-2 text-sm">
                      <Phone className="w-4 h-4 text-gray-500" />
                      <span className="text-gray-700 dark:text-gray-300">{merchant.phone}</span>
                    </div>
                  )}
                  {merchant.address && (
                    <div className="flex items-center gap-2 text-sm">
                      <MapPin className="w-4 h-4 text-gray-500" />
                      <span className="text-gray-700 dark:text-gray-300">{merchant.address}</span>
                    </div>
                  )}
                </div>
                {merchant.settings?.demo_data_requested && (
                  <Badge variant="outline" className="bg-blue-50 text-blue-700">Demo Data Requested</Badge>
                )}
                <div className="flex justify-end gap-2 pt-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => handleReject(merchant)}
                    className="text-red-600 hover:text-red-700"
                  >
                    <XCircle className="w-4 h-4 mr-1" />
                    Reject
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => {
                      setSelectedMerchant(merchant);
                      setActivationError('');
                    }}
                    className="bg-green-600 hover:bg-green-700"
                  >
                    <CheckCircle className="w-4 h-4 mr-1" />
                    Activate Account
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={!!selectedMerchant} onOpenChange={() => {
        setSelectedMerchant(null);
            setActivationError('');
      }}>
        <DialogContent className="dark:bg-gray-800">
          <DialogHeader>
            <DialogTitle className="dark:text-white">Activate Merchant Account</DialogTitle>
            <DialogDescription>
              Approve the merchant and send a wallet activation invitation to the owner.
            </DialogDescription>
          </DialogHeader>
          
          {selectedMerchant && (
            <div className="space-y-4 py-4">
              {activationError && (
                <Alert className="bg-red-50 border-red-200 dark:bg-red-900/20 dark:border-red-800">
                  <AlertCircle className="h-4 w-4 text-red-600 dark:text-red-400" />
                  <AlertDescription className="text-red-800 dark:text-red-300">{activationError}</AlertDescription>
                </Alert>
              )}

              <div>
                <p className="text-sm text-gray-600 dark:text-gray-400 mb-2">
                  Activating: <strong className="text-gray-900 dark:text-white">{selectedMerchant.business_name}</strong>
                </p>
                <p className="text-sm text-gray-600 dark:text-gray-400 mb-2">
                  Admin account will be created for: <strong className="text-gray-900 dark:text-white">{selectedMerchant.owner_email}</strong>
                </p>
                {selectedMerchant.settings?.demo_data_requested && (
                  <Badge className="bg-blue-100 text-blue-800">Demo data will be set up</Badge>
                )}
              </div>

              <Alert className="bg-green-50 border-green-200 dark:bg-green-900/20 dark:border-green-800">
                <CheckCircle className="h-4 w-4 text-green-600 dark:text-green-400" />
                <AlertDescription className="text-green-800 dark:text-green-300">
                  This creates merchant owner access and sends a one-time wallet activation link. The account remains pending until wallet ownership is verified.
                </AlertDescription>
              </Alert>
            </div>
          )}

          <DialogFooter>
            <Button 
              variant="outline" 
              onClick={() => {
                setSelectedMerchant(null);
                                    setActivationError('');
              }}
              disabled={inviting}
            >
              Cancel
            </Button>
            <Button onClick={handleActivate} disabled={inviting}>
              {inviting ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Activating...
                </>
              ) : (
                <>
                  <CheckCircle className="w-4 h-4 mr-2" />
                  Send Wallet Invitation
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}