import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/lib/AuthContext';
import { merchantDevices } from '@/lib/deviceMonitor';
import { openTILL } from '@/api/openTILLClient';
import StationManager from '@/components/devices/StationManager';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import {
  Monitor,
  MonitorPlay,
  Smartphone,
  Tablet,
  Globe,
  Utensils,
  Wifi,
  WifiOff,
  RefreshCw,
  Search
} from 'lucide-react';

export default function DeviceMonitorPage() {
  const [searchTerm, setSearchTerm] = useState('');
  const {user, isAuthenticated, isLoadingAuth} = useAuth();
  const merchantId = isAuthenticated && user?.status === 'active' ? user.merchant_id : null;
  const {data: sessions = [], isFetching: loading, isError, refetch} = useQuery({
    queryKey: ['merchant-device-monitor', user?.id, merchantId],
    enabled: !!merchantId,
    queryFn: async () => merchantDevices(
      await openTILL.entities.DeviceSession.filter({merchant_id: merchantId}, '-last_heartbeat', 200),
      merchantId,
    ),
    refetchInterval: 15000,
    retry: 1,
  });
  if (isLoadingAuth) return <p role="status" className="p-6">Checking your business…</p>;
  if (!merchantId) return <p role="alert" className="p-6">Sign in to your business to review connected devices.</p>;
  const query = searchTerm.trim().toLowerCase();
  const filteredSessions = sessions.filter(session =>
    [session.name, session.location, session.type].some(value => String(value || '').toLowerCase().includes(query))
  );
  const online = sessions.filter(session => session.status === 'online').length;

  const getDeviceIcon = (type) => {
    switch (type) {
      case 'kitchen_display':
      case 'kds':
        return <Utensils className="w-5 h-5 text-amber-500" />;
      case 'customer_display':
      case 'display':
        return <MonitorPlay className="w-5 h-5 text-blue-500" />;
      case 'mobile':
        return <Smartphone className="w-5 h-5 text-purple-500" />;
      case 'tablet':
        return <Tablet className="w-5 h-5 text-indigo-500" />;
      case 'web':
        return <Globe className="w-5 h-5 text-emerald-500" />;
      default:
        return <Monitor className="w-5 h-5 text-slate-500" />;
    }
  };

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto">
      {/* Station Link Generator & Pair Component */}
      <StationManager merchantId={merchantId} />

      {/* Header & Controls */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 pt-4 border-t">
        <div>
          <h2 className="text-xl font-bold tracking-tight">Device Monitor</h2>
          <p className="text-sm text-slate-500">
            The 200 most recent sessions. Online devices reported in the last 90 seconds.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={()=>refetch()} disabled={loading}>
            <RefreshCw className={`w-4 h-4 mr-2 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>
      </div>

      {isError ? <p role="alert" className="rounded-lg border p-4">Couldn’t load device sessions. Choose Refresh to try again.</p> : <>
      {/* Metrics Section */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-slate-500 font-medium">Recent sessions</p>
              <p className="text-2xl font-bold">{sessions.length}</p>
            </div>
            <div className="p-2 bg-slate-100 rounded-lg">
              <Monitor className="w-5 h-5 text-slate-600" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-slate-500 font-medium">Online Sessions</p>
              <p className="text-2xl font-bold text-emerald-600">
                {online}
              </p>
            </div>
            <div className="p-2 bg-emerald-50 rounded-lg">
              <Wifi className="w-5 h-5 text-emerald-600" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-slate-500 font-medium">Offline / Disconnected</p>
              <p className="text-2xl font-bold text-slate-600">
                {sessions.length - online}
              </p>
            </div>
            <div className="p-2 bg-slate-100 rounded-lg">
              <WifiOff className="w-5 h-5 text-slate-500" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Filters */}
      <div className="flex gap-4">
        <div className="relative flex-1">
          <Search className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
          <Input
            placeholder="Search by device or station"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-9"
          />
        </div>
      </div>

      {/* Session Grid */}
      {loading && sessions.length === 0 ? (
        <div className="py-12 text-center text-slate-500">
          <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-slate-400" />
          <p>Loading device sessions…</p>
        </div>
      ) : filteredSessions.length === 0 ? (
        <Card className="p-12 text-center">
          <Monitor className="w-12 h-12 text-slate-300 mx-auto mb-3" />
          <h3 className="text-lg font-medium text-slate-900">No matching sessions</h3>
          <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
            Open the POS on a registered station or clear your search.
          </p>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredSessions.map((session) => (
            <Card key={session.id}>
              <CardHeader className="pb-3">
                <div className="flex justify-between items-start">
                  <div className="flex items-center space-x-3">
                    <div className="p-2 bg-slate-100 rounded-md">
                      {getDeviceIcon(session.type)}
                    </div>
                    <div>
                      <CardTitle className="text-base font-semibold">
                        {session.name || `Station ${session.id?.slice(-4)}`}
                      </CardTitle>
                      <CardDescription className="text-xs">
                        {session.location || 'Station not set'}
                      </CardDescription>
                    </div>
                  </div>
                  <Badge
                    variant={session.status === 'online' ? 'default' : 'secondary'}
                    className={
                      session.status === 'online'
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-slate-100 text-slate-600'
                    }
                  >
                    {session.status === 'online' ? 'Online' : 'Offline'}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="text-xs space-y-2 text-slate-600">
                <div className="flex justify-between border-t pt-2">
                  <span className="text-slate-400">Merchant ID:</span>
                  <span className="font-mono">{merchantId}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Last Ping:</span>
                  <span>
                    {session.updatedAt ? new Date(session.updatedAt).toLocaleTimeString() : 'Unknown'}
                  </span>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
      </>}
    </div>
  );
}