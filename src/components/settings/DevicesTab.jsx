import { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import ScaleSettingsCard from './ScaleSettingsCard';
import {STRIPE_INTERNET_READERS} from '../../../shared/stripe-merchant-policy.js';
import {
  Plus,
  Trash2,
  CreditCard,
  Printer,
  QrCode,
  Zap,
  ChevronDown,
  ChevronRight,
} from 'lucide-react';

const DEVICE_CATEGORIES = [
  {
    key: 'card_readers',
    label: 'Card Readers',
    singular: 'Card Reader',
    icon: CreditCard,
    color: 'text-blue-600',
    bg: 'bg-blue-50',
    types: [...Object.entries(STRIPE_INTERNET_READERS).map(([value,label])=>({value,label:label+' (openTILL PAY inventory)'})),{value:'provider_terminal',label:'Other provider terminal (inventory only)'}],
    connections: ['ethernet', 'wifi'],
    defaultPort: 8080,
    description: 'Saved reader inventory; activate supported payments through provider settings',
  },
  {
    key: 'printers',
    label: 'Printers',
    singular: 'Printer',
    icon: Printer,
    color: 'text-purple-600',
    bg: 'bg-purple-50',
    types: [
      { value: 'receipt', label: 'Receipt Printer' },
      { value: 'kitchen', label: 'Kitchen Printer' },
      { value: 'bar', label: 'Bar Printer' },
    ],
    connections: ['usb', 'ethernet', 'wifi'],
    defaultPort: 9100,
    description: 'Print receipts and kitchen tickets',
  },
  {
    key: 'barcode_scanners',
    label: 'Barcode Scanners',
    singular: 'Scanner',
    icon: QrCode,
    color: 'text-green-600',
    bg: 'bg-green-50',
    types: [
      { value: 'usb', label: 'USB Scanner' },
      { value: 'bluetooth', label: 'Bluetooth Scanner' },
      { value: 'camera', label: 'Camera Scanner' },
    ],
    connections: ['usb', 'bluetooth'],
    defaultPort: null,
    description: 'Scan product barcodes for quick checkout',
  },
];

export default function DevicesTab({ hardware: devices, onUpdateHardware: onUpdateDevices, scopeKey, stripeSetupAvailable=false }) {
  const [expandedSection, setExpandedSection] = useState(null);

  const addDevice = (category) => {
    const cat = DEVICE_CATEGORIES.find((c) => c.key === category);
    const defaultType = cat.types[0].value;
    const defaultConn = cat.connections[0];
    const newDevice = {
      id: `${category}_${Date.now()}`,
      name: `New ${cat.singular}`,
      type: defaultType,
      connection_type: defaultConn,
      is_connected: false,
      ip_address: '',
      port: cat.defaultPort,
    };

    onUpdateDevices({
      ...devices,
      [category]: [...(devices[category] || []), newDevice],
    });
  };

  const removeDevice = (category, deviceId) => {
    onUpdateDevices({
      ...devices,
      [category]: devices[category].filter((d) => d.id !== deviceId),
    });
  };

  const updateDevice = (category, deviceId, updates) => {
    onUpdateDevices({
      ...devices,
      [category]: devices[category].map((d) => (d.id === deviceId ? { ...d, ...updates } : d)),
    });
  };

  const showSetupInstructions = (category) => {
    const instructions = {
      printers: 'This screen saves device details; it does not connect to or test the printer. Install the exact model’s OS driver, print a test page, then choose that printer in the openTILL receipt print dialog.',
      barcode_scanners: 'This screen saves device details; it does not test the scanner. Use USB or Bluetooth keyboard/HID mode with an Enter suffix, then scan a known product in POS and confirm the result.',
      card_readers: 'This screen saves device details; it does not activate card processing or test a reader. Complete the supported payment provider’s merchant and terminal setup, then verify the actual device through that payment workflow.',
    };
    alert(instructions[category] || 'No live connection test is available for this saved device. Verify it using the manufacturer’s setup instructions.');
  };

  const totalDevices = DEVICE_CATEGORIES.reduce(
    (sum, cat) => sum + (devices[cat.key]?.length || 0),
    0
  );

  const DeviceCard = ({ device, category, cat }) => {
    const Icon = cat.icon;
    return (
      <Card key={device.id} className="relative">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 flex-1">
              <div className={`p-1.5 rounded-md ${cat.bg}`}>
                <Icon className={`w-4 h-4 ${cat.color}`} />
              </div>
              <Input
                value={device.name}
                onChange={(e) => updateDevice(category, device.id, { name: e.target.value })}
                className="font-semibold border-none p-0 h-auto focus-visible:ring-0 text-sm"
              />
            </div>
            <div className="flex items-center gap-2">
              <Badge variant="secondary" className="text-xs">Saved configuration</Badge>
              <Button variant="ghost" size="icon" onClick={() => removeDevice(category, device.id)}>
                <Trash2 className="w-4 h-4 text-red-500" />
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-3 pt-0">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="text-xs">Type</Label>
              <Select
                value={device.type}
                onValueChange={(value) => updateDevice(category, device.id, { type: value })}
              >
                <SelectTrigger className="h-8 text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {!cat.types.some(type=>type.value===device.type)&&device.type&&<SelectItem value={device.type}>Saved legacy model — {device.type} (inventory only)</SelectItem>}
                  {cat.types.map((t) => (
                    <SelectItem key={t.value} value={t.value}>
                      {t.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs">Connection</Label>
              <Select
                value={device.connection_type}
                onValueChange={(value) => updateDevice(category, device.id, { connection_type: value })}
              >
                <SelectTrigger className="h-8 text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {!cat.connections.includes(device.connection_type)&&device.connection_type&&<SelectItem value={device.connection_type}>{device.connection_type} (saved inventory)</SelectItem>}
                  {cat.connections.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c.charAt(0).toUpperCase() + c.slice(1)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {['ethernet', 'wifi', 'serial'].includes(device.connection_type) && cat.defaultPort && (
              <>
                <div>
                  <Label className="text-xs">IP Address</Label>
                  <Input
                    value={device.ip_address || ''}
                    onChange={(e) => updateDevice(category, device.id, { ip_address: e.target.value })}
                    placeholder="192.168.1.100"
                    className="h-8 text-sm"
                  />
                </div>
                <div>
                  <Label className="text-xs">Port</Label>
                  <Input
                    type="number"
                    value={device.port || ''}
                    onChange={(e) => updateDevice(category, device.id, { port: parseInt(e.target.value) })}
                    placeholder="9100"
                    className="h-8 text-sm"
                  />
                </div>
              </>
            )}
          </div>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => showSetupInstructions(category)}
              className="flex-1"
            >
              Setup instructions
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">Connection is not verified by this saved configuration.</p>
        </CardContent>
      </Card>
    );
  };

  return (
    <div className="space-y-5">
      {stripeSetupAvailable&&<Card className="border-violet-200 dark:border-violet-800"><CardHeader><CardTitle>openTILL PAY card readers</CardTitle><CardDescription>Connect your Stripe account, register a supported internet reader and check its online status. Saved hardware inventory below does not connect payment devices.</CardDescription></CardHeader><CardContent className="flex flex-wrap gap-3"><Button asChild><a href="/Settings?tab=stripe#opentill-pay-readers">Connect account &amp; reader</a></Button><Button variant="outline" asChild><a href="/DeviceShop?category=card_readers&msp=stripe">Shop compatible readers</a></Button></CardContent></Card>}
      {/* Quick Setup Guide */}
      <Card className="border-blue-200 bg-blue-50/50">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <Zap className="w-4 h-4 text-blue-600" />
            Quick Setup Guide
          </CardTitle>
          <CardDescription>
            {totalDevices} saved device configurations. Verify each actual device using its supported setup path.
          </CardDescription>
        </CardHeader>
        <CardContent className="pt-0">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="flex items-start gap-2.5">
              <div className="flex-shrink-0 w-6 h-6 rounded-full bg-blue-600 text-white text-xs font-bold flex items-center justify-center">
                1
              </div>
              <div>
                <p className="text-sm font-medium">Add a Device</p>
                <p className="text-xs text-gray-500">Click "Add" in any category below</p>
              </div>
            </div>
            <div className="flex items-start gap-2.5">
              <div className="flex-shrink-0 w-6 h-6 rounded-full bg-blue-600 text-white text-xs font-bold flex items-center justify-center">
                2
              </div>
              <div>
                <p className="text-sm font-medium">Configure the hardware</p>
                <p className="text-xs text-gray-500">Follow the manufacturer and provider instructions</p>
              </div>
            </div>
            <div className="flex items-start gap-2.5">
              <div className="flex-shrink-0 w-6 h-6 rounded-full bg-blue-600 text-white text-xs font-bold flex items-center justify-center">
                3
              </div>
              <div>
                <p className="text-sm font-medium">Verify at the register</p>
                <p className="text-xs text-gray-500">Check a real scan, weight or printed receipt before selling</p>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <ScaleSettingsCard value={devices.scale} scopeKey={scopeKey} onSave={scale => onUpdateDevices({...devices, scale})}/>

      {/* Device Categories */}
      {DEVICE_CATEGORIES.map((cat, idx) => {
        const Icon = cat.icon;
        const deviceList = devices[cat.key] || [];
        const isExpanded = expandedSection === cat.key || deviceList.length > 0;

        return (
          <div key={cat.key}>
            {idx > 0 && <Separator className="mb-5" />}
            <div>
              <div className="flex items-center justify-between mb-3">
                <button
                  onClick={() =>
                    setExpandedSection(isExpanded ? null : cat.key)
                  }
                  className="flex items-center gap-2 text-left"
                >
                  {isExpanded ? (
                    <ChevronDown className="w-4 h-4 text-gray-400" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-gray-400" />
                  )}
                  <div className={`p-1.5 rounded-md ${cat.bg}`}>
                    <Icon className={`w-5 h-5 ${cat.color}`} />
                  </div>
                  <div>
                    <h3 className="text-base font-semibold">{cat.label}</h3>
                    <p className="text-xs text-gray-500">{cat.description}</p>
                  </div>
                </button>
                <div className="flex items-center gap-3">
                  {deviceList.length > 0 && (
                    <Badge variant="outline" className="text-xs">
                      {deviceList.length} saved
                    </Badge>
                  )}
                  <Button onClick={() => addDevice(cat.key)} size="sm">
                    <Plus className="w-4 h-4 mr-1.5" /> Add {cat.singular}
                  </Button>
                </div>
              </div>
              {isExpanded && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {deviceList.map((device) => (
                    <DeviceCard key={device.id} device={device} category={cat.key} cat={cat} />
                  ))}
                  {deviceList.length === 0 && (
                    <div className="md:col-span-2">
                      <Card>
                        <CardContent className="p-6 text-center text-muted-foreground text-sm">
                          No {cat.label.toLowerCase()} configured. Click "Add {cat.singular}" to get started.
                        </CardContent>
                      </Card>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
