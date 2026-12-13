import { useState, useEffect } from 'react';
import { openTILL } from '@/api/openTILLClient';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

const controlClass = 'min-h-11 min-w-0 dark:bg-gray-700 dark:border-gray-600 dark:text-white';

const PERMISSIONS = [
  { value: 'process_orders', label: 'Process Orders' },
  { value: 'manage_products', label: 'Manage Products' },
  { value: 'manage_customers', label: 'Manage Customers' },
  { value: 'view_reports', label: 'View Reports' },
  { value: 'manage_settings', label: 'Manage Settings' },
  { value: 'manage_users', label: 'Manage Users' },
  { value: 'manage_inventory', label: 'Manage Inventory' },
  { value: 'issue_refunds', label: 'Issue Refunds' },
  { value: 'manage_discounts', label: 'Manage Discounts' },
  { value: 'close_register', label: 'Close Register' }
];

export default function EmployeeForm({ employee, isOpen, onClose, onSave, currentUser }) {
  const [formData, setFormData] = useState({
    full_name: '',
    email: '',
    phone: '',
    role: 'cashier',
    employee_id: '',
    pin: '',
    hourly_rate: 0,
    commission_rate: 0,
    hire_date: '',
    permissions: ['process_orders'],
    emergency_contact: {
      name: '',
      phone: '',
      relationship: ''
    },
    performance_notes: ''
  });
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (employee) {
      setFormData({
        full_name: employee.full_name || '',
        email: employee.email || '',
        phone: employee.phone || '',
        role: employee.role || 'cashier',
        employee_id: employee.employee_id || '',
        pin: employee.pin || '',
        hourly_rate: employee.hourly_rate || 0,
        commission_rate: employee.commission_rate || 0,
        hire_date: employee.hire_date || '',
        permissions: employee.permissions || ['process_orders'],
        emergency_contact: employee.emergency_contact || { name: '', phone: '', relationship: '' },
        performance_notes: employee.performance_notes || ''
      });
    }
  }, [employee]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);

    const session_token = localStorage.getItem('pinSessionToken');
    try {
      if (employee) {
        const { data } = await openTILL.functions.invoke('manageEmployee', {
          action: 'update',
          merchant_id: currentUser.merchant_id,
          session_token,
          id: employee.id,
          data: { ...formData, pin: undefined }
        });
        if (!data?.success) throw new Error(data?.error || 'Failed to update employee');
      } else {
        const { data } = await openTILL.functions.invoke('manageEmployee', {
          action: 'create',
          merchant_id: currentUser.merchant_id,
          session_token,
          data: { ...formData, pin: undefined }
        });
        if (!data?.success) throw new Error(data?.error || 'Failed to create employee');
        alert('Employee created. Wallet activation QR invitation sent by email.');
      }

      onSave();
      onClose();
    } catch (error) {
      console.error('Error saving employee:', error);
      alert(error.message || 'Failed to save employee');
    } finally {
      setLoading(false);
    }
  };

  const togglePermission = (permission) => {
    const current = formData.permissions || [];
    if (current.includes(permission)) {
      setFormData({ ...formData, permissions: current.filter(p => p !== permission) });
    } else {
      setFormData({ ...formData, permissions: [...current, permission] });
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="w-[calc(100%-1.5rem)] max-w-2xl max-h-[90vh] supports-[height:100dvh]:max-h-[90dvh] grid-cols-1 overflow-y-auto overscroll-contain rounded-xl p-4 [overflow-wrap:anywhere] dark:bg-gray-800 dark:border-gray-700 sm:p-6">
        <DialogHeader className="pr-8 text-left">
          <DialogTitle className="dark:text-white">
            {employee ? 'Edit Employee' : 'Add New Employee'}
          </DialogTitle>
          <DialogDescription className="sr-only">Employee details, permissions and emergency contact.</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="min-w-0 space-y-6">
          <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 [&>div]:flex [&>div]:min-w-0 [&>div]:flex-col [&>div]:justify-end [&>div]:gap-2">
            <div>
              <Label htmlFor="employee-name" className="dark:text-gray-200">Full Name *</Label>
              <Input
                id="employee-name"
                value={formData.full_name}
                onChange={(e) => setFormData({ ...formData, full_name: e.target.value })}
                required
                className={controlClass}
              />
            </div>
            <div>
              <Label htmlFor="employee-email" className="dark:text-gray-200">Email *</Label>
              <Input
                id="employee-email"
                type="email"
                value={formData.email}
                onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                required
                className={controlClass}
              />
            </div>
            <div>
              <Label htmlFor="employee-phone" className="dark:text-gray-200">Phone</Label>
              <Input
                id="employee-phone"
                type="tel"
                value={formData.phone}
                onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                className={controlClass}
              />
            </div>
            <div>
              <Label htmlFor="employee-id" className="dark:text-gray-200">Employee ID</Label>
              <Input
                id="employee-id"
                value={formData.employee_id}
                onChange={(e) => setFormData({ ...formData, employee_id: e.target.value })}
                className={controlClass}
              />
            </div>
            <div>
              <Label htmlFor="employee-role" className="dark:text-gray-200">Role</Label>
              <Select value={formData.role} onValueChange={(value) => setFormData({ ...formData, role: value })}>
                <SelectTrigger id="employee-role" className={controlClass}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="dark:bg-gray-800 dark:border-gray-700">
                  <SelectItem value="cashier" className="dark:text-white">Employee</SelectItem>
                  <SelectItem value="manager" className="dark:text-white">Manager</SelectItem>
                  <SelectItem value="merchant_admin" className="dark:text-white">Admin</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <span className="text-sm font-medium dark:text-gray-200">Wallet access</span>
              <p className="flex min-h-11 items-center rounded-md border bg-slate-50 px-3 py-2 text-sm text-slate-700 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200">
                QR invitation sent by email
              </p>
            </div>
            <div>
              <Label htmlFor="employee-hourly-rate" className="dark:text-gray-200">Hourly Rate ($)</Label>
              <Input
                id="employee-hourly-rate"
                type="number"
                step="0.01"
                value={formData.hourly_rate}
                onChange={(e) => setFormData({ ...formData, hourly_rate: parseFloat(e.target.value) || 0 })}
                className={controlClass}
              />
            </div>
            <div>
              <Label htmlFor="employee-commission" className="dark:text-gray-200">Commission Rate (%)</Label>
              <Input
                id="employee-commission"
                type="number"
                step="0.01"
                value={formData.commission_rate}
                onChange={(e) => setFormData({ ...formData, commission_rate: parseFloat(e.target.value) || 0 })}
                className={controlClass}
              />
            </div>
            <div>
              <Label htmlFor="employee-hire-date" className="dark:text-gray-200">Hire Date</Label>
              <Input
                id="employee-hire-date"
                type="date"
                value={formData.hire_date}
                onChange={(e) => setFormData({ ...formData, hire_date: e.target.value })}
                className={controlClass}
              />
            </div>
          </div>

          <fieldset className="min-w-0">
            <legend className="mb-2 text-sm font-medium dark:text-gray-200">Permissions</legend>
            <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
              {PERMISSIONS.map(perm => (
                <div key={perm.value} className="flex min-w-0 items-center gap-3">
                  <Checkbox
                    id={`employee-permission-${perm.value}`}
                    checked={formData.permissions?.includes(perm.value)}
                    onCheckedChange={() => togglePermission(perm.value)}
                  />
                  <label htmlFor={`employee-permission-${perm.value}`} className="flex min-h-11 flex-1 cursor-pointer items-center text-sm dark:text-gray-300">{perm.label}</label>
                </div>
              ))}
            </div>
          </fieldset>

          <fieldset className="min-w-0">
            <legend className="mb-2 text-sm font-medium dark:text-gray-200">Emergency Contact</legend>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Input
                aria-label="Emergency contact name"
                placeholder="Name"
                value={formData.emergency_contact.name}
                onChange={(e) => setFormData({
                  ...formData,
                  emergency_contact: { ...formData.emergency_contact, name: e.target.value }
                })}
                className={controlClass}
              />
              <Input
                aria-label="Emergency contact phone"
                placeholder="Phone"
                value={formData.emergency_contact.phone}
                onChange={(e) => setFormData({
                  ...formData,
                  emergency_contact: { ...formData.emergency_contact, phone: e.target.value }
                })}
                className={controlClass}
              />
              <Input
                aria-label="Emergency contact relationship"
                placeholder="Relationship"
                value={formData.emergency_contact.relationship}
                onChange={(e) => setFormData({
                  ...formData,
                  emergency_contact: { ...formData.emergency_contact, relationship: e.target.value }
                })}
                className={controlClass}
              />
            </div>
          </fieldset>

          <div>
            <Label htmlFor="employee-notes" className="mb-2 block dark:text-gray-200">Performance Notes</Label>
            <Textarea
              id="employee-notes"
              value={formData.performance_notes}
              onChange={(e) => setFormData({ ...formData, performance_notes: e.target.value })}
              className={controlClass}
              rows={3}
            />
          </div>

          <div className="flex flex-col gap-3 border-t pt-4 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" onClick={onClose} className="h-auto min-h-11 whitespace-normal dark:border-gray-600 dark:text-white">
              Cancel
            </Button>
            <Button type="submit" disabled={loading} className="h-auto min-h-11 whitespace-normal">
              {loading ? 'Saving...' : (employee ? 'Update' : 'Create')} Employee
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}