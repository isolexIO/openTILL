import WalletAttendance from '@/components/auth/WalletAttendance';
import { useState, useEffect } from 'react';
import { openTILL } from '@/api/openTILLClient';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Users as UsersIcon,
  Plus,
  Search,
  Clock,
  DollarSign,
  TrendingUp,
  Award
} from 'lucide-react';
import PermissionGate from '../components/PermissionGate';
import MobileUserCard from '@/components/mobile/MobileUserCard';
import EmployeeForm from '../components/users/EmployeeForm';
import EmployeeList from '../components/users/EmployeeList';
import PerformanceTab from '../components/users/PerformanceTab';
import TimeTrackingTab from '../components/users/TimeTrackingTab';

export default function EmployeeManagementPage() {
  const [employees, setEmployees] = useState([]);
  const [timeEntries, setTimeEntries] = useState([]);
  const [orders, setOrders] = useState([]);
  const [showForm, setShowForm] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [loading, setLoading] = useState(true);
  const [currentUser, setCurrentUser] = useState(null);

  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    try {
      setLoading(true);
      const user = await openTILL.auth.me();
      setCurrentUser(user);

      const [timeEntriesList, ordersList] = await Promise.all([
        openTILL.entities.TimeEntry.filter({ merchant_id: user.merchant_id }, '-created_date', 100),
        openTILL.entities.Order.filter({ merchant_id: user.merchant_id, status: 'completed' }, '-created_date', 200)
      ]);

      // Staff records are platform Users — client-side User.filter is blocked
      // for non-admin merchants by RLS, so load them through the server-side
      // manageEmployee function (which runs as the service role).
      const session_token = localStorage.getItem('pinSessionToken');
      let employeesList = [];
      try {
        const { data } = await openTILL.functions.invoke('manageEmployee', {
          action: 'list',
          merchant_id: user.merchant_id,
          session_token
        });
        employeesList = data?.users || [];
      } catch (empError) {
        console.warn('Could not load employees via manageEmployee, falling back:', empError);
        employeesList = await openTILL.entities.User.filter({ merchant_id: user.merchant_id });
      }

      setEmployees(employeesList);
      setTimeEntries(timeEntriesList);
      setOrders(ordersList);
    } catch (error) {
      console.error('Error loading employee data:', error);
    } finally {
      setLoading(false);
    }
  };

  const stats = {
    totalEmployees: employees.length,
    activeEmployees: employees.filter(e => e.is_active).length,
    clockedIn: employees.filter(e => e.currently_clocked_in).length,
    totalPayroll: employees.reduce((sum, e) => sum + ((e.hourly_rate || 0) * (e.total_hours_worked || 0)), 0)
  };

  const filteredEmployees = employees.filter(emp =>
    emp.full_name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
    emp.email?.toLowerCase().includes(searchTerm.toLowerCase()) ||
    emp.employee_id?.toLowerCase().includes(searchTerm.toLowerCase())
  );

  return (
    <PermissionGate permission="manage_users">
      <div className="min-w-0 bg-gray-50 px-3 py-5 [overflow-wrap:anywhere] dark:bg-gray-900 sm:p-6" aria-busy={loading}>
        <div className="max-w-7xl mx-auto">
          <div className="mb-4 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h1 className="flex items-center gap-2 text-xl font-bold text-gray-900 dark:text-white sm:text-3xl">
                <UsersIcon className="h-6 w-6 shrink-0 text-blue-600 sm:h-8 sm:w-8" />
                Employee Management
              </h1>
              <p className="mt-1 text-sm text-gray-600 dark:text-gray-400 sm:text-base">
                Manage staff, track performance, and monitor time
              </p>
            </div>
            <Button className="h-auto min-h-12 w-full whitespace-normal sm:w-auto sm:shrink-0" onClick={() => { setEditingEmployee(null); setShowForm(true); }}>
              <Plus className="h-4 w-4" />
              Add Employee
            </Button>
          </div>

          <div className="mb-6 empty:hidden [&_.wallet-adapter-button]:min-h-12 [&_.wallet-adapter-button]:justify-center max-sm:[&_.wallet-adapter-dropdown]:w-full max-sm:[&_.wallet-adapter-button]:w-full max-sm:[&>div>button]:w-full [&>div>button]:min-h-12 sm:[&>div]:flex sm:[&>div]:flex-wrap sm:[&>div]:items-center sm:[&>div]:gap-3 sm:[&>div]:space-y-0">
            <WalletAttendance onChange={loadData} />
          </div>

          {/* Stats */}
          <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-6">
            <Card className="dark:bg-gray-800 dark:border-gray-700">
              <CardContent className="p-3 sm:p-6">
                <div className="flex items-center justify-between gap-1">
                  <div>
                    <p className="text-sm text-gray-500 dark:text-gray-400">Total Staff</p>
                    <p className="text-2xl font-bold dark:text-white">{stats.totalEmployees}</p>
                  </div>
                  <UsersIcon className="h-5 w-5 shrink-0 text-blue-500 sm:h-8 sm:w-8" />
                </div>
              </CardContent>
            </Card>
            <Card className="dark:bg-gray-800 dark:border-gray-700">
              <CardContent className="p-3 sm:p-6">
                <div className="flex items-center justify-between gap-1">
                  <div>
                    <p className="text-sm text-gray-500 dark:text-gray-400">Active</p>
                    <p className="text-2xl font-bold dark:text-white">{stats.activeEmployees}</p>
                  </div>
                  <Award className="h-5 w-5 shrink-0 text-green-500 sm:h-8 sm:w-8" />
                </div>
              </CardContent>
            </Card>
            <Card className="dark:bg-gray-800 dark:border-gray-700">
              <CardContent className="p-3 sm:p-6">
                <div className="flex items-center justify-between gap-1">
                  <div>
                    <p className="text-sm text-gray-500 dark:text-gray-400">Clocked In</p>
                    <p className="text-2xl font-bold dark:text-white">{stats.clockedIn}</p>
                  </div>
                  <Clock className="h-5 w-5 shrink-0 text-orange-500 sm:h-8 sm:w-8" />
                </div>
              </CardContent>
            </Card>
            <Card className="dark:bg-gray-800 dark:border-gray-700">
              <CardContent className="p-3 sm:p-6">
                <div className="flex items-center justify-between gap-1">
                  <div>
                    <p className="text-sm text-gray-500 dark:text-gray-400">Total Payroll</p>
                    <p className="text-2xl font-bold dark:text-white">${stats.totalPayroll.toFixed(0)}</p>
                  </div>
                  <DollarSign className="h-5 w-5 shrink-0 text-purple-500 sm:h-8 sm:w-8" />
                </div>
              </CardContent>
            </Card>
          </div>

          <Tabs defaultValue="employees" className="space-y-6">
            <TabsList className="grid h-auto w-full grid-cols-3 items-stretch dark:bg-gray-800 sm:w-fit">
              <TabsTrigger value="employees" className="min-h-11 min-w-0 whitespace-normal px-1 text-xs dark:data-[state=active]:bg-blue-600 dark:text-gray-300 sm:px-3 sm:text-sm">
                <UsersIcon className="mr-2 hidden h-4 w-4 shrink-0 sm:block" />
                Employees
              </TabsTrigger>
              <TabsTrigger value="performance" className="min-h-11 min-w-0 whitespace-normal px-1 text-xs dark:data-[state=active]:bg-blue-600 dark:text-gray-300 sm:px-3 sm:text-sm">
                <TrendingUp className="mr-2 hidden h-4 w-4 shrink-0 sm:block" />
                Performance
              </TabsTrigger>
              <TabsTrigger value="time" className="min-h-11 min-w-0 whitespace-normal px-1 text-xs dark:data-[state=active]:bg-blue-600 dark:text-gray-300 sm:px-3 sm:text-sm">
                <Clock className="mr-2 hidden h-4 w-4 shrink-0 sm:block" />
                Time Tracking
              </TabsTrigger>
            </TabsList>

            <TabsContent value="employees">
              {/* Mobile card layout */}
              <div className="md:hidden">
                <div className="relative mb-4">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                  <Input
                    placeholder="Search employees..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="pl-10"
                  />
                </div>
                {filteredEmployees.map(emp => (
                  <MobileUserCard
                    key={emp.id}
                    employee={emp}
                    onEdit={(e) => { setEditingEmployee(e); setShowForm(true); }}
                  />
                ))}
              </div>

              {/* Desktop table */}
              <Card className="hidden md:block dark:bg-gray-800 dark:border-gray-700">
                <CardHeader>
                  <div className="flex justify-between items-center">
                    <CardTitle className="dark:text-white">Staff Directory</CardTitle>
                    <div className="relative w-64">
                      <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-gray-400" />
                      <Input
                        placeholder="Search employees..."
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        className="pl-10 dark:bg-gray-700 dark:border-gray-600 dark:text-white"
                      />
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
                  <EmployeeList
                    employees={filteredEmployees}
                    onEdit={(emp) => { setEditingEmployee(emp); setShowForm(true); }}
                    onRefresh={loadData}
                  />
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="performance">
              <PerformanceTab employees={employees} orders={orders} />
            </TabsContent>

            <TabsContent value="time">
              <TimeTrackingTab employees={employees} timeEntries={timeEntries} onRefresh={loadData} />
            </TabsContent>
          </Tabs>

          {showForm && (
            <EmployeeForm
              employee={editingEmployee}
              isOpen={showForm}
              onClose={() => { setShowForm(false); setEditingEmployee(null); }}
              onSave={loadData}
              currentUser={currentUser}
            />
          )}
        </div>
      </div>
    </PermissionGate>
  );
}