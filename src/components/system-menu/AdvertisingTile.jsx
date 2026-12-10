import AdPlacement from '@/components/advertising/AdPlacement';
export default function AdvertisingTile({targetLocation='system_menu'}) {
  return <AdPlacement placement={targetLocation}/>;
}
